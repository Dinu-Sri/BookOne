"""High-level event helpers for golden companies GC-003 onwards (integer cents, independent of BookOne)."""
from __future__ import annotations

import datetime as dt

from model import Company, Doc, c, d, vat_on_net, vat_in_gross

OPEN = "Opening balance (not a cash flow)"
C_REC = "Receipts from customers"
C_SUP = "Payments to suppliers"
C_EXP = "Payments for operating expenses"
C_EMP = "Payments to and on behalf of employees"
C_TAX = "Taxes and levies paid"
C_TRF = "Transfers between own cash accounts"
C_PPE = "Purchase of property, plant and equipment"
C_CAP = "Capital introduced"
C_LOAN = "Proceeds from borrowings"
C_DRAW = "Owner drawings"

BOX = {"std": "Standard-rated supplies", "zero": "Zero-rated supplies (exports)", "exempt": "Exempt supplies"}


def pct(amount_c: int, bp: int) -> int:
    """amount x bp/10000, rounded half-up to the cent."""
    sign = -1 if amount_c < 0 else 1
    return sign * ((abs(amount_c) * bp + 5000) // 10000)


class Biz:
    def __init__(self, code, chart):
        self.co = Company(code, chart)
        self.code = code
        self.seq = {}

    # ── generic ──
    def ev(self, eid, date, etype, summary, rules, inputs, outcome="posted", performed=None, computed=None, module=None):
        e = dict(id=eid, performedOn=d(performed) if performed else d(date), date=d(date), type=etype, summary=summary,
                 rules=rules, inputs=inputs, outcome=outcome)
        if computed:
            e["computed"] = computed
        self.co.events.append(e)
        if module:
            self.co.modules[eid] = module

    def jr(self, eid, date, lines, memo):
        return self.co.post(eid, d(date), lines, memo)

    def journal(self, eid, date, lines, memo, summary, rules, etype="journal", inputs=None, module=None, performed=None):
        """lines: (acct, party, 'D'/'C', amount[, cf])"""
        self.jr(eid, date, lines, memo)
        self.ev(eid, date, etype, summary, rules, inputs or dict(lines=[dict(account=l[0], party=l[1], side=l[2], amount=l[3]) for l in lines],
                                                                  operationKey=f"{self.code}-{eid}"), module=module, performed=performed)

    def reject(self, eid, date, etype, summary, inputs, reason, rules, module=None, performed=None):
        self.ev(eid, date, etype, summary, rules, inputs, outcome="rejected", module=module, performed=performed)
        self.co.events[-1]["rejectReason"] = reason

    def opening(self, eid, date, lines, summary, rules=("SL-09",)):
        jl = []
        for acct, side, amt, *party in lines:
            cf = OPEN if self.co.chart[acct][5] else None
            jl.append((acct, party[0] if party else None, side, amt) + ((cf,) if cf else ()))
        self.journal(eid, date, jl, "Opening balances", summary, list(rules), etype="opening_balances")

    # ── sales ──
    def sale(self, eid, date, doc, party, lines, summary, rules, payment=None, sc=None, terms=30, location=None,
             cogs_acct="5000", module=None, kind="invoice", extra_inputs=None, vat_box=None):
        """lines: dict(desc, qty, price, cat='std', acct, product=None, location=None, sc=False, inv_acct='5100')
        sc: dict(bp, acct) -> service charge on lines with sc=True, standard-rated.
        payment: list of (acct, amount, cf) or None (credit)."""
        co = self.co
        dte = d(date)
        nets = []
        for ln in lines:
            net = ln["qty"] * ln["price"]
            nets.append(net)
            co.doc_lines.append(dict(doc=doc, event=eid, desc=ln["desc"], qty=ln["qty"], price=ln["price"], net=net, cat=ln.get("cat", "std")))
        sc_amt = 0
        if sc:
            base = sum(n for n, ln in zip(nets, lines) if ln.get("sc"))
            sc_amt = pct(base, sc["bp"])
            co.doc_lines.append(dict(doc=doc, event=eid, desc=f"Service charge {sc['bp'] / 100:g} %", qty=1, price=sc_amt, net=sc_amt, cat="std"))
        std = sum(n for n, ln in zip(nets, lines) if ln.get("cat", "std") == "std") + sc_amt
        vat = vat_on_net(std)
        total = sum(nets) + sc_amt + vat
        jl = []
        if payment is None:
            jl.append(("1300", party, "D", total))
            co.add_doc(Doc(doc, "invoice", "AR", party, dte, sum(nets) + sc_amt, vat, total, eid))
        else:
            assert sum(p[1] for p in payment) == total, (eid, sum(p[1] for p in payment), total)
            for acct, amt, cf in payment:
                jl.append((acct, None if co.chart[acct][5] else (party if acct in ("1300",) else None), "D", amt) + ((cf,) if co.chart[acct][5] else ()))
        rev = {}
        for n, ln in zip(nets, lines):
            rev[ln["acct"]] = rev.get(ln["acct"], 0) + n
        for acct, amt in rev.items():
            if amt:
                jl.append((acct, None, "C", amt))
        if sc_amt:
            jl.append((sc["acct"], None, "C", sc_amt))
        if vat:
            jl.append(("2200", None, "C", vat))
        co.post(eid, dte, jl, f"{doc} {party}")
        cogs = 0
        issues = []
        for ln in lines:
            if ln.get("product"):
                val, used = co.issue(eid, dte, ln["product"], ln.get("location", location), ln["qty"], "sale", doc)
                for m in co.stock_moves[-len(used):]:
                    m["account"] = ln.get("inv_acct", "5100")
                cogs += val
                issues += [(ln["product"], *u) for u in used]
                if val:
                    co.post(eid, dte, [(ln.get("cogs_acct", cogs_acct), None, "D", val), (ln.get("inv_acct", "5100"), None, "C", val)],
                            f"{doc} cost of {ln['product']} (FIFO)")
        co.issues[doc] = issues
        for cat in ("std", "zero", "exempt"):
            net_c = sum(n for n, ln in zip(nets, lines) if ln.get("cat", "std") == cat) + (sc_amt if cat == "std" else 0)
            if net_c or (cat == "std" and vat):
                co.vat(eid, dte, "output", doc, party, net_c, vat if cat == "std" else 0, (vat_box or BOX)[cat] if isinstance(vat_box or BOX, dict) else BOX[cat])
        inputs = dict(document=doc, party=party, kind=kind, termsDays=terms if payment is None else 0,
                      lines=[dict(description=ln["desc"], product=ln.get("product"), location=ln.get("location", location), qty=str(ln["qty"]),
                                  unitPrice=ln["price"], vatCategory=ln.get("cat", "std"), revenueAccount=ln["acct"],
                                  serviceCharge=bool(ln.get("sc"))) for ln in lines],
                      serviceCharge=dict(rateBp=sc["bp"], account=sc["acct"]) if sc else None,
                      payment=[dict(account=a, amount=m) for a, m, _ in payment] if payment else None,
                      operationKey=f"{self.code}-{eid}-{doc}")
        if extra_inputs:
            inputs.update(extra_inputs)
        self.ev(eid, date, "sales_invoice" if payment is None else "pos_sale", summary, rules, inputs,
                computed=dict(net=sum(nets), serviceCharge=sc_amt, vat=vat, total=total, cogs=cogs), module=module)
        return dict(net=sum(nets), sc=sc_amt, vat=vat, total=total, cogs=cogs)

    def credit_note(self, eid, date, doc, party, invoice, lines, summary, rules, restore_location=None, cogs_acct="5000",
                    refund=None, module=None):
        """Return against an invoice. lines like sale(); stock lines restored at issue cost. refund: (acct, cf) pays back now."""
        co = self.co
        dte = d(date)
        nets = [ln["qty"] * ln["price"] for ln in lines]
        for ln, n in zip(lines, nets):
            co.doc_lines.append(dict(doc=doc, event=eid, desc=ln["desc"], qty=ln["qty"], price=ln["price"], net=n, cat=ln.get("cat", "std")))
        std = sum(n for n, ln in zip(nets, lines) if ln.get("cat", "std") == "std")
        vat = vat_on_net(std)
        total = sum(nets) + vat
        jl = []
        rev = {}
        for n, ln in zip(nets, lines):
            rev[ln["acct"]] = rev.get(ln["acct"], 0) + n
        for a, amt in rev.items():
            jl.append((a, None, "D", amt))
        if vat:
            jl.append(("2200", None, "D", vat))
        if refund:
            jl.append((refund[0], None, "C", total, refund[1]))
        else:
            jl.append(("1300", party, "C", total))
            co.add_doc(Doc(doc, "credit_note", "AR", party, dte, sum(nets), vat, total, eid, linked=invoice))
        co.post(eid, dte, jl, f"{doc} against {invoice}")
        for ln in lines:
            if ln.get("product"):
                val = co.restore(eid, dte, invoice, ln["product"], ln.get("location", restore_location), ln["qty"], doc)
                for m in co.stock_moves:
                    if m["event"] == eid and m["product"] == ln["product"]:
                        m["account"] = ln.get("inv_acct", "5100")
                co.post(eid, dte, [(ln.get("inv_acct", "5100"), None, "D", val), (cogs_acct, None, "C", val)], f"{doc} stock back at issue cost")
        for cat in ("std", "zero", "exempt"):
            net_c = sum(n for n, ln in zip(nets, lines) if ln.get("cat", "std") == cat)
            if net_c:
                co.vat(eid, dte, "output", doc, party, -net_c, -(vat if cat == "std" else 0), "Credit notes issued")
        self.ev(eid, date, "sales_return", summary, rules,
                dict(document=doc, party=party, invoice=invoice, refundFrom=refund[0] if refund else None,
                     lines=[dict(description=ln["desc"], product=ln.get("product"), qty=str(ln["qty"]), unitPrice=ln["price"],
                                 vatCategory=ln.get("cat", "std")) for ln in lines], operationKey=f"{self.code}-{eid}-{doc}"),
                computed=dict(net=sum(nets), vat=vat, total=total), module=module)
        return dict(net=sum(nets), vat=vat, total=total)

    # ── purchases ──
    def purchase(self, eid, date, doc, party, lines, summary, rules, payment=None, claim="full", terms=30, ref="",
                 location=None, module=None, kind=None, blocked_box="Input tax not claimable (added to cost)"):
        """lines: dict(desc, qty, price, cat='std', acct=None | product+location(+inv_acct)).
        claim: 'full' | 'none' | (num, den) share claimable.  payment: (acct, cf) or None (credit)."""
        co = self.co
        dte = d(date)
        nets = [ln["qty"] * ln["price"] for ln in lines]
        for ln, n in zip(lines, nets):
            co.doc_lines.append(dict(doc=doc, event=eid, desc=ln["desc"], qty=ln["qty"], price=ln["price"], net=n, cat=ln.get("cat", "std")))
        std = sum(n for n, ln in zip(nets, lines) if ln.get("cat", "std") == "std")
        vat = vat_on_net(std)
        total = sum(nets) + vat
        if claim == "full":
            claimable = vat
        elif claim == "none":
            claimable = 0
        else:
            claimable = (vat * claim[0] * 2 + claim[1]) // (2 * claim[1])
        blocked = vat - claimable
        # spread blocked VAT over the standard-rated lines by net (remainder to the last)
        add = [0] * len(lines)
        if blocked:
            std_idx = [i for i, ln in enumerate(lines) if ln.get("cat", "std") == "std"]
            run = 0
            for j, i in enumerate(std_idx):
                if j == len(std_idx) - 1:
                    add[i] = blocked - run
                else:
                    add[i] = (blocked * nets[i] * 2 + std) // (2 * std); run += add[i]
        jl = []
        for ln, n, a in zip(lines, nets, add):
            if ln.get("product"):
                cost = n + a
                assert cost % ln["qty"] == 0, (eid, ln, cost)
                lid = co.receive(eid, dte, ln["product"], ln.get("location", location), ln["qty"], cost // ln["qty"], doc)
                co.stock_moves[-1]["account"] = ln.get("inv_acct", "5100")
                jl.append((ln.get("inv_acct", "5100"), None, "D", cost))
            else:
                jl.append((ln["acct"], None, "D", n + a))
        if claimable:
            jl.append(("2300", None, "D", claimable))
        if payment is None:
            jl.append(("2100", party, "C", total))
            co.add_doc(Doc(doc, "bill", "AP", party, dte, sum(nets), vat, total, eid, ref=ref))
        else:
            jl.append((payment[0], None, "C", total, payment[1]))
        merged = {}
        for l in jl:
            k = (l[0], l[1], l[2]) + tuple(l[4:])
            merged[k] = merged.get(k, 0) + l[3]
        co.post(eid, dte, [(k[0], k[1], k[2], v) + k[3:] for k, v in merged.items() if v], f"{doc} {ref}".strip())
        if std or vat:
            if claimable:
                co.vat(eid, dte, "input", doc, party, std if not blocked else (std * claimable * 2 + vat) // (2 * vat), claimable, "Input tax on purchases")
            if blocked:
                co.vat(eid, dte, "input_blocked", doc, party, std - ((std * claimable * 2 + vat) // (2 * vat) if claimable else 0), blocked, blocked_box)
        non_std = sum(n for n, ln in zip(nets, lines) if ln.get("cat", "std") != "std")
        if non_std:
            co.vat(eid, dte, "input_none", doc, party, non_std, 0, "Purchases with no VAT (exempt or non-registered supplier)")
        self.ev(eid, date, kind or ("purchase_bill" if payment is None else "cash_purchase"), summary, rules,
                dict(document=doc, supplierInvoice=ref or None, party=party, termsDays=terms if payment is None else 0,
                     paidFrom=payment[0] if payment else None, inputVatClaim=claim if isinstance(claim, str) else f"{claim[0]}/{claim[1]}",
                     lines=[dict(description=ln["desc"], product=ln.get("product"), location=ln.get("location", location), qty=str(ln["qty"]),
                                 unitPrice=ln["price"], vatCategory=ln.get("cat", "std"), account=ln.get("acct")) for ln in lines],
                     operationKey=f"{self.code}-{eid}-{doc}"),
                computed=dict(net=sum(nets), vat=vat, claimableVat=claimable, blockedVat=blocked, total=total), module=module)
        return dict(net=sum(nets), vat=vat, claimable=claimable, blocked=blocked, total=total)

    # ── money ──
    def receipt(self, eid, date, doc, party, acct, amount, allocations, summary, rules, cf=C_REC, extra=None, module=None,
                payer=None, third_party=None, other_lines=None):
        """other_lines: extra journal lines (e.g. FX gain) so that cash = AR credited + others."""
        co = self.co
        dte = d(date)
        ar = amount - sum(x[3] if x[2] == "C" else -x[3] for x in (other_lines or []))
        jl = [(acct, None, "D", amount, cf), ("1300", party, "C", ar)] + list(other_lines or [])
        co.post(eid, dte, jl, f"{doc} from {payer or party}")
        co.add_doc(Doc(doc, "receipt", "AR", party, dte, total=ar, event=eid, payer=payer, third_party=third_party))
        for inv, amt in allocations:
            co.allocate(eid, dte, doc, inv, amt, f"{self.code}-{eid}-{doc}-{inv}")
        inputs = dict(document=doc, party=party, payer=payer, account=acct, amount=amount,
                      allocations=[dict(document=i, amount=a) for i, a in allocations], operationKey=f"{self.code}-{eid}-{doc}")
        if extra:
            inputs.update(extra)
        self.ev(eid, date, "customer_receipt", summary, rules, inputs, module=module)

    def pay(self, eid, date, doc, party, acct, amount, allocations, summary, rules, cf=C_SUP, other_lines=None, module=None, extra=None):
        co = self.co
        dte = d(date)
        ap = amount + sum(x[3] if x[2] == "C" else -x[3] for x in (other_lines or []))
        jl = [("2100", party, "D", ap), (acct, None, "C", amount, cf)] + list(other_lines or [])
        co.post(eid, dte, jl, f"{doc} to {party}")
        co.add_doc(Doc(doc, "payment", "AP", party, dte, total=ap, event=eid))
        for bill, amt in allocations:
            co.allocate(eid, dte, doc, bill, amt, f"{self.code}-{eid}-{doc}-{bill}")
        inputs = dict(document=doc, party=party, account=acct, amount=amount,
                      allocations=[dict(document=b, amount=a) for b, a in allocations], operationKey=f"{self.code}-{eid}-{doc}")
        if extra:
            inputs.update(extra)
        self.ev(eid, date, "supplier_payment", summary, rules, inputs, module=module)

    def advance(self, eid, date, ref, party, acct, gross, summary, rules, taxable=True, adv_acct="2410", kind="customer_advance",
                cf=C_REC, module=None):
        co = self.co
        dte = d(date)
        v = vat_in_gross(gross) if taxable else 0
        net = gross - v
        jl = [(acct, None, "D", gross, cf), (adv_acct, party, "C", net)] + ([("2200", None, "C", v)] if v else [])
        co.post(eid, dte, jl, f"{ref} advance from {party}" + (" (VAT at receipt)" if v else ""))
        co.add_doc(Doc(ref, "advance", "AR", party, dte, net, v, gross, eid))
        if v:
            co.vat(eid, dte, "output", ref, party, net, v, "Advance received (time of supply)")
        co.adv_moves.append(dict(ref=ref, kind=kind, account=adv_acct, party=party, event=eid, date=dte, gross=gross, vat=v, net=net))
        self.ev(eid, date, kind, summary, rules, dict(document=ref, party=party, account=acct, amount=gross, vatInclusive=taxable,
                                                       operationKey=f"{self.code}-{eid}-{ref}"), computed=dict(net=net, vat=v), module=module)
        return dict(gross=gross, vat=v, net=net)

    def apply_advance(self, eid, date, ref, invoice, gross, summary, rules, adv_acct="2410", module=None):
        co = self.co
        dte = d(date)
        adv = co.docs[ref]
        v = (adv.vat * gross * 2 + adv.total) // (2 * adv.total) if adv.vat else 0
        net = gross - v
        party = adv.party
        jl = [(adv_acct, party, "D", net)] + ([("2200", None, "D", v)] if v else []) + [("1300", party, "C", gross)]
        co.post(eid, dte, jl, f"Apply {ref} to {invoice}")
        co.allocate(eid, dte, ref, invoice, gross, f"{self.code}-{eid}-APPLY")
        if v:
            co.vat(eid, dte, "output", f"{ref}/{invoice}", party, -net, -v, "Less: VAT already declared on advances")
        co.adv_moves.append(dict(ref=ref, kind="customer_advance", account=adv_acct, party=party, event=eid, date=dte, gross=-gross, vat=-v, net=-net))
        self.ev(eid, date, "apply_advance", summary, rules, dict(advance=ref, invoice=invoice, amount=gross, operationKey=f"{self.code}-{eid}-APPLY"),
                module=module)

    def transfer(self, eid, date, frm, to, amount, summary, rules=()):
        self.journal(eid, date, [(to, None, "D", amount, C_TRF), (frm, None, "C", amount, C_TRF)], "Move money", summary, list(rules),
                     etype="move_money", inputs=dict(fromAccount=frm, toAccount=to, amount=amount, operationKey=f"{self.code}-{eid}"))

    def close(self, eid, period, performed, through):
        self.co.locked_through = d(through)
        self.ev(eid, through, "close_period", f"Close {period}", ["D5"], dict(period=period, operationKey=f"{self.code}-{eid}"),
                outcome="closed", performed=performed)


def adv_move(co, ref, kind, account, party, eid, date, gross, vat=0):
    co.adv_moves.append(dict(ref=ref, kind=kind, account=account, party=party, event=eid, date=d(date), gross=gross, vat=vat, net=gross - vat))
