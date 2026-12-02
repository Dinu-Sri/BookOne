"""Generic reports and JSON export for any golden company (spec-driven)."""
from __future__ import annotations

import datetime as dt
import json
import os
from collections import defaultdict

import model as M

PREPARED_ON = "2026-11-28"


# ───────────────────────── statements ─────────────────────────
def mov(co, accts, start, end):
    return sum(co.balance(a, end, start=start) for a in accts)


def bal(co, accts, at):
    return sum(co.balance(a, at) for a in accts)


def profit_or_loss(co, start, end, pl):
    out = {}
    gp_done = False
    total = 0
    has_cos = any(k == "cos" for _, _, k in pl)
    for i, (name, accts, kind) in enumerate(pl):
        v = -mov(co, accts, start, end)
        out[name] = v
        total += v
        nxt = pl[i + 1][2] if i + 1 < len(pl) else None
        if has_cos and kind == "cos" and nxt != "cos" and not gp_done:
            out["Gross profit"] = total
            gp_done = True
    out["Profit before tax"] = total
    out["Income tax expense (not modelled in v1)"] = 0
    out["Profit for the period"] = total
    return out


def financial_position(co, at, spec):
    sofp, pl, fy = spec["sofp"], spec["pl"], spec["fy_start"]
    res = {}
    ta = 0
    for name, accts, sec in sofp:
        if sec in ("nca", "ca", "cash"):
            v = bal(co, accts, at); res[name] = v; ta += v
    res["Total assets"] = ta
    eq = 0
    for name, accts, sec in sofp:
        if sec == "eq_open":
            v = -bal(co, accts, at); res[name] = v; eq += v
    profit = profit_or_loss(co, fy, at, pl)["Profit for the period"]
    res["Profit for the year to date"] = profit; eq += profit
    for name, accts, sec in sofp:
        if sec == "drawings":
            v = -bal(co, accts, at); res[name] = v; eq += v
    res["Total equity"] = eq
    tl = 0
    for name, accts, sec in sofp:
        if sec in ("ncl", "cl", "cl_other"):
            v = -bal(co, accts, at); res[name] = v; tl += v
    res["Total liabilities"] = tl
    res["Total equity and liabilities"] = eq + tl
    assert res["Total assets"] == res["Total equity and liabilities"], (co.code, at, res)
    return res


def cash_accounts(co):
    return [a for a, row in co.chart.items() if row[5]]


def cash_flow(co, start, end, spec):
    cash = cash_accounts(co)
    flows = defaultdict(int)
    for l in co.lines:
        if l.account in cash and start <= l.date <= end and not l.cf.startswith("Opening"):
            flows[l.cf] += l.debit - l.credit
    out = {}
    tot = {}
    for sect, label in (("operating", "Net cash from operating activities"), ("investing", "Net cash from investing activities"),
                        ("financing", "Net cash from financing activities")):
        s = 0
        for k in spec["cf"][sect]:
            out[k] = flows.get(k, 0); s += out[k]
        out[label] = s; tot[sect] = s
    assert flows.get("Transfers between own cash accounts", 0) == 0
    known = set(sum(spec["cf"].values(), [])) | {"Transfers between own cash accounts"}
    assert all(k in known for k in flows), (co.code, set(flows) - known)
    net = sum(tot.values())
    out["Net change in cash and cash equivalents"] = net
    opening = sum(co.balance(a, start - dt.timedelta(days=1)) for a in cash) + \
        sum(l.debit - l.credit for l in co.lines if l.account in cash and l.cf.startswith("Opening") and start <= l.date <= end)
    out["Cash and cash equivalents at the start"] = opening
    out["Cash and cash equivalents at the end"] = opening + net
    assert opening + net == sum(co.balance(a, end) for a in cash)
    # indirect check
    pbt = profit_or_loss(co, start, end, spec["pl"])["Profit before tax"]
    prev = start - dt.timedelta(days=1)
    ind = pbt + mov(co, spec.get("noncash", []), start, end)
    for name, accts, sec in spec["sofp"]:
        if sec in ("ca", "cl"):
            # opening entries dated on `start` count as opening position
            open_b = sum(co.balance(a, prev) for a in accts) + sum(
                l.debit - l.credit for l in co.lines if l.account in accts and l.event in spec["opening_events"] and l.date >= start and l.date <= end)
            ind -= (bal(co, accts, end) - open_b)
    assert ind == tot["operating"], (co.code, start, ind, tot["operating"])
    return out


def trial_balance(co, at):
    out = {}
    for code in co.chart:
        b = co.balance(code, at)
        out[code] = dict(debit=max(b, 0), credit=max(-b, 0))
    return out


def aging(co, ledger, at, acct):
    buckets = [("0-30", 0, 30), ("31-60", 31, 60), ("61-90", 61, 90), ("91+", 91, 10 ** 6)]
    parties = defaultdict(lambda: {b[0]: 0 for b in buckets})
    items = []
    for doc in co.docs.values():
        if doc.ledger != ledger or doc.date > at or doc.kind == "advance":
            continue
        sign = 1 if doc.kind in ("invoice", "bill", "refund", "debit_charge") else -1
        amt = sign * (doc.total - sum(a.amount for a in co.allocs if a.from_doc == doc.doc_no and a.date <= at)
                      - sum(a.amount for a in co.allocs if a.to_doc == doc.doc_no and a.date <= at))
        if amt == 0:
            continue
        age = (at - doc.date).days
        b = next(n for n, lo, hi in buckets if lo <= age <= hi)
        parties[doc.party][b] += amt
        items.append(dict(document=doc.doc_no, party=doc.party, date=doc.date.isoformat(), ageDays=age, bucket=b, open=amt))
    out = {p: dict(bk, total=sum(bk.values())) for p, bk in sorted(parties.items())}
    sign = 1 if ledger == "AR" else -1
    gl = defaultdict(int)
    for l in co.lines:
        if l.account == acct and l.date <= at:
            gl[l.party] += sign * (l.debit - l.credit)
    for p in set(gl) | set(out):
        assert gl.get(p, 0) == out.get(p, {}).get("total", 0), (co.code, ledger, at, p, gl.get(p), out.get(p))
    return out, items


def stock(co, at, inv_accts):
    layers = defaultdict(lambda: [0, 0])
    for m in co.stock_moves:
        if m["date"] <= at:
            k = (m.get("account", "5100"), m["product"], m["location"], m["layer"])
            layers[k][0] += m["qty"]; layers[k][1] += m["value"]
    out = []
    for (acct, p, loc, lid), (q, v) in sorted(layers.items()):
        assert q >= 0, (co.code, p, loc, lid, q, v)
        if q == 0:
            assert v == 0, (co.code, at, p, loc, lid, v)
            continue
        out.append(dict(account=acct, product=p, location=loc, layer=lid, qty=q, value=v,
                        unitCost=v // q if v % q == 0 else round(v / q, 4)))
    for a in inv_accts:
        tot = sum(x["value"] for x in out if x["account"] == a)
        assert tot == co.balance(a, at), (co.code, at, a, tot, co.balance(a, at))
    return out


def vat_summary(co, start, end):
    recs = [r for r in co.vat_records if start <= r["date"] <= end]
    boxes = defaultdict(lambda: [0, 0])
    for r in recs:
        boxes[(r["kind"], r["box"])][0] += r["net"]; boxes[(r["kind"], r["box"])][1] += r["vat"]
    out_tax = sum(r["vat"] for r in recs if r["kind"] == "output")
    in_tax = sum(r["vat"] for r in recs if r["kind"] == "input")
    if "2200" in co.chart:
        assert out_tax == -co.balance("2200", end, start=start), (co.code, start, out_tax, -co.balance("2200", end, start=start))
    if "2300" in co.chart:
        assert in_tax == co.balance("2300", end, start=start), (co.code, start, in_tax, co.balance("2300", end, start=start))
    return dict(lines=[dict(kind=k, box=b, net=v[0], vat=v[1]) for (k, b), v in sorted(boxes.items())],
                outputTax=out_tax, inputTax=in_tax, netPayable=out_tax - in_tax)


def open_advances(co, at):
    agg = defaultdict(lambda: dict(gross=0, vat=0, net=0))
    meta = {}
    for m in co.adv_moves:
        if m["date"] <= at:
            k = m["ref"]
            agg[k]["gross"] += m["gross"]; agg[k]["vat"] += m["vat"]; agg[k]["net"] += m["net"]
            meta[k] = m
    out = []
    for k, v in sorted(agg.items()):
        if v["gross"] or v["net"]:
            out.append(dict(ref=k, kind=meta[k]["kind"], account=meta[k]["account"], party=meta[k]["party"], **v))
    accts = {m["account"]: m["kind"] for m in co.adv_moves}
    for a, kind in accts.items():
        sign = 1 if co.chart[a][3] == "debit" else -1
        gl = sign * co.balance(a, at)
        assert gl == sum(x["net"] for x in out if x["account"] == a), (co.code, at, a, gl)
    return out


# ───────────────────────── JSON ─────────────────────────
def iso(x):
    if isinstance(x, dt.date):
        return x.isoformat()
    raise TypeError(type(x))


def check_stock_timeline(co):
    """By posting date, stock of each product at each location must never go below zero."""
    run = defaultdict(int)
    for i, m in sorted(enumerate(co.stock_moves), key=lambda x: (x[1]["date"], 0 if x[1]["qty"] > 0 else 1, x[0])):
        k = (m["product"], m["location"])
        run[k] += m["qty"]
        assert run[k] >= 0, (co.code, "negative stock by date", k, m["date"], m["event"])


def export(spec, folder):
    co = spec["co"]
    check_stock_timeline(co)
    ev = co.events
    assert all(ev[i]["performedOn"] >= ev[i - 1]["performedOn"] for i in range(1, len(ev))), (co.code, "events not in processing order")
    assert len({e["id"] for e in ev}) == len(ev), (co.code, "duplicate event ids")
    os.makedirs(folder, exist_ok=True)
    draft = dict(status="draft", statusText="DRAFT - pending chartered accountant validation",
                 preparedBy="Independent integer-cent model (prepared with Claude, an AI) from the Assumptions sheet; NOT generated by running BookOne",
                 preparedOn=PREPARED_ON, reviewedBy=None, membershipNo=None, reviewedOn=None, verdict=None,
                 pendingConfirmations=[q[0] for q in spec.get("questions", [])])
    company = dict(code=spec["code"], name=spec["name"], profile={k: v for k, v in spec["profile"]},
                   vatRegistered=spec.get("vat_registered", True), currency="LKR",
                   financialYear=dict(start="2026-04-01", end="2027-03-31"),
                   datasetPeriod=dict(start=spec["month_starts"][0].isoformat(), end=spec["snapshots"][-1].isoformat()),
                   rates={r[0]: r[2] for r in spec.get("rates", [])},
                   parties=[dict(id=p[0], kind=p[1], name=p[2], tin=p[3] or None, address=p[4] or None, note=p[5]) for p in spec.get("parties", [])],
                   products=[dict(sku=p[0], name=p[1], unit=p[2], vat=p[3], note=p[4]) for p in spec.get("products", [])],
                   locations=[dict(code=a, name=b) for a, b in spec.get("locations", [])],
                   accounts=[dict(code=a[0], name=a[1], type=a[2], normalSide=a[3], custom=a[0] in spec.get("custom_accounts", ()))
                             for a in spec["chart"]])
    scen = dict(schema="bookone.coreguard.golden.scenario/1", version=1, company=company, answerKeyStatus="draft",
                amountsIn="cents", quantitiesAs="strings", events=[])
    for ev in co.events:
        e = dict(id=ev["id"], performedOn=ev["performedOn"].isoformat(), date=ev["date"].isoformat(), type=ev["type"],
                 summary=ev["summary"], rules=ev["rules"], inputs=ev["inputs"],
                 expect=dict(outcome=ev["outcome"], **({"rejectReason": ev["rejectReason"]} if "rejectReason" in ev else {})))
        if ev["id"] in co.modules:
            e["requiresModule"] = co.modules[ev["id"]]
        scen["events"].append(e)
    jb = defaultdict(list)
    for l in co.lines:
        jb[l.event].append(dict(entry=l.entry, date=l.date.isoformat(), account=l.account, party=l.party, debit=l.debit,
                                credit=l.credit, memo=l.memo, cashFlowClass=l.cf))
    sb = defaultdict(list)
    for m in co.stock_moves:
        sb[m["event"]].append(dict(account=m.get("account", "5100"), product=m["product"], location=m["location"], layer=m["layer"],
                                   kind=m["kind"], qty=m["qty"], unitCost=m["unit_cost"], value=m["value"], document=m["doc"]))
    exp = dict(schema="bookone.coreguard.golden.expected/1", version=1, company=spec["code"], scenario="scenario.v1.json",
               answerKey=draft, currency="LKR", amountsIn="cents",
               signConventions=dict(trialBalance="debit/credit columns", profitOrLoss="income positive, expenses negative",
                                    cashFlow="inflows positive, outflows negative", aging="AR: owed to us positive; AP: owed by us positive"),
               events=[], snapshots={}, periods={}, knownGaps=spec.get("gaps", []),
               caQuestions=[dict(id=a, rule=b, question=q, events=e) for a, b, q, e in spec.get("questions", [])],
               workings=[dict(label=w[0], expected=w[2]) for w in spec.get("workings", []) if w[2] is not None])
    for ev in co.events:
        x = dict(id=ev["id"], outcome=ev["outcome"])
        if "rejectReason" in ev:
            x.update(rejectReason=ev["rejectReason"], journal=[], stock=[])
        else:
            x.update(journal=jb.get(ev["id"], []), stock=sb.get(ev["id"], []))
            if "computed" in ev:
                x["computed"] = ev["computed"]
        if ev["id"] in co.modules:
            x["requiresModule"] = co.modules[ev["id"]]
        exp["events"].append(x)
    for at, ms in zip(spec["snapshots"], spec["month_starts"]):
        snap = dict(trialBalance=trial_balance(co, at),
                    profitOrLossMonth=profit_or_loss(co, ms, at, spec["pl"]),
                    profitOrLossYearToDate=profit_or_loss(co, spec["fy_start"], at, spec["pl"]),
                    financialPosition=financial_position(co, at, spec),
                    cashFlowMonth=cash_flow(co, ms, at, spec))
        if any(d.ledger == "AR" for d in co.docs.values()):
            snap["arAging"], snap["arOpenItems"] = aging(co, "AR", at, "1300")
        if any(d.ledger == "AP" for d in co.docs.values()):
            snap["apAging"], snap["apOpenItems"] = aging(co, "AP", at, "2100")
        if co.stock_moves:
            snap["stock"] = stock(co, at, spec.get("inventory_accounts", ["5100"]))
        if co.vat_records:
            snap["vatMonth"] = vat_summary(co, ms, at)
        if co.adv_moves:
            snap["openAdvancesAndDeposits"] = open_advances(co, at)
        exp["snapshots"][at.isoformat()] = snap
    qs, qe = spec["month_starts"][0], spec["snapshots"][-1]
    per = dict(profitOrLoss=profit_or_loss(co, qs, qe, spec["pl"]), cashFlow=cash_flow(co, qs, qe, spec))
    if co.vat_records:
        per["vat"] = vat_summary(co, qs, qe)
    exp["periods"][f"{qs.isoformat()}..{qe.isoformat()}"] = per
    with open(os.path.join(folder, "scenario.v1.json"), "w") as f:
        json.dump(scen, f, indent=2, default=iso)
    with open(os.path.join(folder, "expected.v1.json"), "w") as f:
        json.dump(exp, f, indent=2, default=iso)
    return scen, exp
