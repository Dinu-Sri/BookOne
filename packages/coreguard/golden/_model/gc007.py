"""GC-007 Lanka Polymer Products (Pvt) Ltd - manufacturer: raw materials -> WIP -> finished goods."""
from common import *  # noqa: F401,F403
from model import Layer

MFG = "manufacturing (production orders, WIP, overhead absorption)"
CH = chart("1100", "1300", "2100", "2200", "2300", "3000", "4000", "5000",
           custom=[A("5110", "Raw materials", "asset"), A("5120", "Work in progress", "asset"), A("5130", "Finished goods", "asset"),
                   A("5160", "Production overhead control", "asset"), A("5180", "Direct wages control", "asset"),
                   A("5190", "Abnormal production loss", "expense")])
PARTIES = [
    ("CUS-001", "customer", "Hardware World Distributors (Pvt) Ltd", "999700101", "Kurunegala", "Distributor, 30 days"),
    ("CUS-002", "customer", "Southern Homeware Agencies", "999700102", "Galle", "Distributor, 30 days"),
    ("SUP-001", "supplier", "Lanka Petrochem Traders (Pvt) Ltd", "999700201", "Colombo 14", "Polypropylene resin"),
    ("SUP-002", "supplier", "ColourTech Masterbatch (Pvt) Ltd", "999700202", "Biyagama", "Colour masterbatch"),
    ("SUP-003", "supplier", "MouldCare Engineering (Pvt) Ltd", "999700203", "Ja-Ela", "Machine maintenance (factory overhead)"),
    ("SUP-004", "supplier", "Factory consumables (various, not VAT-registered)", "", "", "Small factory consumables paid from bank"),
]
PRODUCTS = [("RM-PP", "Polypropylene resin", "kg", "Standard-rated", "Raw material, account 5110"),
            ("RM-MB", "Colour masterbatch", "kg", "Standard-rated", "Raw material, account 5110"),
            ("FG-BKT", "Plastic bucket 10 L", "each", "Standard-rated", "Finished good, account 5130"),
            ("PO-xxxx", "Work in progress per production order", "order", "-", "Account 5120; one layer per order")]
LOCS = [("STORE", "Raw material store"), ("FACTORY", "Production floor (WIP)"), ("FGS", "Finished goods store")]


def build():
    b = Biz("GC007", CH)
    co = b.co

    def wip_add(eid, date, po, value, kind, doc):
        layer = next((l for l in co.layers if l.product == po and l.location == "FACTORY" and l.qty > 0), None)
        if layer is None:
            lid = co.receive(eid, d(date), po, "FACTORY", 1, value, doc)
            co.stock_moves[-1].update(account="5120", kind=kind)
        else:
            layer.unit_cost += value
            co.stock_moves.append(dict(event=eid, date=d(date), product=po, location="FACTORY", layer=layer.layer_id, qty=0,
                                       unit_cost=layer.unit_cost, value=value, kind=kind, doc=doc, account="5120", value_fixed=True))

    def issue_rm(eid, date, po, items, summary, rules):
        total = 0
        used_all = []
        for p, q in items:
            val, used = co.issue(eid, d(date), p, "STORE", q, "issue_to_production", po)
            for m in co.stock_moves[-len(used):]:
                m["account"] = "5110"
            total += val; used_all.append((p, q, val))
        wip_add(eid, date, po, total, "materials_to_wip", po)
        b.jr(eid, date, [("5120", None, "D", total), ("5110", None, "C", total)], f"{po} materials issued")
        b.ev(eid, date, "production_issue", summary, rules, dict(productionOrder=po, lines=[dict(product=p, qty=str(q)) for p, q in items],
                                                               operationKey=f"GC007-{eid}-{po}"),
             computed=dict(lines=[dict(product=p, qty=q, value=v) for p, q, v in used_all], total=total), module=MFG)
        return total

    def labour_oh(eid, date, po, wages, absorb_bp, summary):
        oh = pct(wages, absorb_bp)
        wip_add(eid, date, po, wages, "labour_to_wip", po)
        wip_add(eid, date, po, oh, "overhead_absorbed", po)
        b.jr(eid, date, [("5120", None, "D", wages + oh), ("5180", None, "C", wages), ("5160", None, "C", oh)], f"{po} labour + overhead absorbed")
        b.ev(eid, date, "production_conversion_cost", summary, ["MF-02", "MF-03"], dict(productionOrder=po, directWages=wages, overheadRateBp=absorb_bp,
                                                                                         operationKey=f"GC007-{eid}-{po}"),
             computed=dict(overheadAbsorbed=oh), module=MFG)
        return oh

    def complete(eid, date, po, good, abnormal, expected, summary):
        layer = next(l for l in co.layers if l.product == po and l.location == "FACTORY" and l.qty > 0)
        total = layer.unit_cost
        assert total % expected == 0, (po, total, expected)
        unit = total // expected
        co.issue(eid, d(date), po, "FACTORY", 1, "production_completed", po)
        co.stock_moves[-1]["account"] = "5120"
        co.receive(eid, d(date), "FG-BKT", "FGS", good, unit, po)
        co.stock_moves[-1]["account"] = "5130"
        jl = [("5130", None, "D", good * unit)] + ([("5190", None, "D", abnormal * unit)] if abnormal else []) + [("5120", None, "C", total)]
        b.jr(eid, date, jl, f"{po} completed")
        b.ev(eid, date, "production_completion", summary, ["MF-04"], dict(productionOrder=po, goodUnits=str(good), abnormalLossUnits=str(abnormal),
                                                                         expectedUnits=str(expected), operationKey=f"GC007-{eid}-{po}"),
             computed=dict(totalCost=total, unitCost=unit, toFinishedGoods=good * unit, abnormalLoss=abnormal * unit), module=MFG)

    b.opening("E01", "2026-04-01", [("1100", "D", c("3,000,000")), ("3000", "C", c("3,000,000"))], "Opening balances: bank 3,000,000; equity")
    b.purchase("E02", "2026-04-01", "BILL-0001", "SUP-001", [dict(desc="Polypropylene resin", product="RM-PP", qty=2000, price=c(450), location="STORE", inv_acct="5110")],
               "Resin 2,000 kg at 450.00 on credit + VAT", ["SL-05", "MF-01"], ref="LPT/880")
    b.purchase("E03", "2026-04-01", "BILL-0002", "SUP-002", [dict(desc="Colour masterbatch", product="RM-MB", qty=100, price=c(1200), location="STORE", inv_acct="5110")],
               "Masterbatch 100 kg at 1,200.00 on credit + VAT", ["SL-05", "MF-01"], ref="CTM/311")
    issue_rm("E04", "2026-04-02", "PO-0001", [("RM-PP", 1020), ("RM-MB", 20)],
             "Production order PO-0001 for 1,000 buckets: issue 1,020 kg resin (2 % normal loss allowed) and 20 kg masterbatch at FIFO cost", ["MF-01"])
    b.journal("E05", "2026-04-28", [("5180", None, "D", c("90,000")), ("1100", None, "C", c("90,000"), C_EMP)], "April production wages",
              "Pay April production wages 90,000.00 (into the direct wages control account)", ["MF-02"], etype="payroll_payment")
    labour_oh("E06", "2026-04-28", "PO-0001", c("90,000"), 5000, "Charge PO-0001 with direct wages 90,000.00 and absorb overhead at 50 % of direct wages (45,000.00)")
    complete("E07", "2026-04-28", "PO-0001", 1000, 0, 1000,
             "PO-0001 complete: 1,000 good buckets (the 20 kg resin lost is the normal 2 % loss and stays in the cost): 618,000.00 / 1,000 = 618.00 each")
    b.purchase("E08a", "2026-04-29", "BILL-0003", "SUP-003", [dict(desc="Mould and machine maintenance, April", qty=1, price=c("40,000"), acct="5160")],
               "Actual factory overhead: maintenance bill + VAT", ["MF-03"], ref="MCE/0426")
    b.purchase("E08b", "2026-04-29", "CPUR-0001", "SUP-004", [dict(desc="Factory consumables, April", qty=1, price=c("10,000"), cat="outside", acct="5160")],
               "Actual factory overhead: consumables from non-registered sellers, paid from bank", ["MF-03"], payment=("1100", C_SUP))
    b.sale("E09", "2026-04-29", "INV-0001", "CUS-001", [dict(desc="Plastic bucket 10 L", product="FG-BKT", qty=800, price=c(900), acct="4000", location="FGS",
                                                             inv_acct="5130")], "Sell 800 buckets to CUS-001 on credit", ["SL-01"])
    b.journal("E10", "2026-04-30", [("5000", None, "D", c("5,000")), ("5160", None, "C", c("5,000"))], "April under-absorbed overhead",
              "April overhead: actual 50,000.00 - absorbed 45,000.00 = 5,000.00 under-absorbed, charged to cost of sales", ["MF-03"],
              etype="overhead_variance", module=MFG)
    b.close("E11", "2026-04", "2026-05-05", "2026-04-30")
    b.reject("E11x", "2026-05-06", "production_completion", "Complete PO-0001 a second time (another 1,000 buckets)",
             dict(productionOrder="PO-0001", goodUnits="1000", operationKey="GC007-E11x"),
             "PO-0001 is already completed and has no work in progress left. Nothing is posted.", ["MF-04"], module=MFG)
    b.purchase("E12", "2026-05-10", "BILL-0004", "SUP-001", [dict(desc="Polypropylene resin", product="RM-PP", qty=1500, price=c(480), location="STORE", inv_acct="5110")],
               "Resin 1,500 kg at 480.00 on credit + VAT (price up)", ["SL-05", "MF-01"], ref="LPT/912")
    issue_rm("E13", "2026-05-12", "PO-0002", [("RM-PP", 1530), ("RM-MB", 30)],
             "PO-0002 for 1,500 buckets: issue 1,530 kg resin (FIFO: 980 kg at 450 + 550 kg at 480) and 30 kg masterbatch", ["MF-01"])
    b.receipt("E17", "2026-05-25", "RCPT-0001", "CUS-001", "1100", c("849,600"), [("INV-0001", c("849,600"))], "CUS-001 pays INV-0001", ["BR-1"])
    b.journal("E14a", "2026-05-28", [("5180", None, "D", c("135,000")), ("1100", None, "C", c("135,000"), C_EMP)], "May production wages",
              "Pay May production wages 135,000.00", ["MF-02"], etype="payroll_payment")
    labour_oh("E14b", "2026-05-28", "PO-0002", c("135,000"), 5000, "Charge PO-0002 with wages 135,000.00 and absorbed overhead 67,500.00")
    complete("E14c", "2026-05-28", "PO-0002", 1470, 30, 1500,
             "PO-0002 complete: expected 1,500 (after 2 % normal loss) but only 1,470 good. 30 buckets are an abnormal loss, valued at the same cost per "
             "expected unit (943,500 / 1,500 = 629.00) and expensed")
    b.purchase("E15a", "2026-05-29", "BILL-0005", "SUP-003", [dict(desc="Mould and machine maintenance, May", qty=1, price=c("45,000"), acct="5160")],
               "Actual overhead May: maintenance + VAT", ["MF-03"], ref="MCE/0526")
    b.purchase("E15b", "2026-05-29", "CPUR-0002", "SUP-004", [dict(desc="Factory consumables, May", qty=1, price=c("15,000"), cat="outside", acct="5160")],
               "Actual overhead May: consumables paid from bank", ["MF-03"], payment=("1100", C_SUP))
    b.sale("E16", "2026-05-30", "INV-0002", "CUS-002", [dict(desc="Plastic bucket 10 L", product="FG-BKT", qty=1000, price=c(900), acct="4000", location="FGS",
                                                             inv_acct="5130")], "Sell 1,000 buckets to CUS-002 (FIFO: 200 at 618.00 + 800 at 629.00)", ["SL-01"])
    b.journal("E15c", "2026-05-31", [("5160", None, "D", c("7,500")), ("5000", None, "C", c("7,500"))], "May over-absorbed overhead",
              "May overhead: absorbed 67,500.00 - actual 60,000.00 = 7,500.00 over-absorbed, credited to cost of sales", ["MF-03"],
              etype="overhead_variance", module=MFG)
    b.pay("E18", "2026-06-05", "PAY-0001", "SUP-001", "1100", c("1,062,000"), [("BILL-0001", c("1,062,000"))], "Pay SUP-001 for BILL-0001", ["BR-1"])
    b.sale("E19", "2026-06-10", "INV-0003", "CUS-001", [dict(desc="Plastic bucket 10 L", product="FG-BKT", qty=500, price=c(900), acct="4000", location="FGS",
                                                             inv_acct="5130")], "Sell 500 buckets to CUS-001", ["SL-01"])
    issue_rm("E20a", "2026-06-25", "PO-0003", [("RM-PP", 510), ("RM-MB", 10)], "PO-0003 for 500 buckets started: issue 510 kg resin and 10 kg masterbatch", ["MF-01"])
    b.journal("E20b", "2026-06-28", [("5180", None, "D", c("20,000")), ("1100", None, "C", c("20,000"), C_EMP)], "June production wages",
              "Pay June production wages 20,000.00", ["MF-02"], etype="payroll_payment")
    labour_oh("E20c", "2026-06-28", "PO-0003", c("20,000"), 5000, "Charge PO-0003 with wages 20,000.00 and absorbed overhead 10,000.00; order still open on 30 June (WIP)")
    b.purchase("E21a", "2026-06-29", "CPUR-0003", "SUP-004", [dict(desc="Factory consumables, June", qty=1, price=c("20,000"), cat="outside", acct="5160")],
               "Actual overhead June paid from bank", ["MF-03"], payment=("1100", C_SUP))
    b.journal("E21b", "2026-06-30", [("5000", None, "D", c("10,000")), ("5160", None, "C", c("10,000"))], "June under-absorbed overhead",
              "June overhead: actual 20,000.00 - absorbed 10,000.00 = 10,000.00 under-absorbed, charged to cost of sales", ["MF-03"],
              etype="overhead_variance", module=MFG)
    return co


def spec():
    co = build()
    return base_spec(
        code="GC-007", name="Lanka Polymer Products (Pvt) Ltd", folder="gc-007-manufacturing", co=co, chart=CH,
        blurb="VAT-registered manufacturer of plastic buckets: raw materials issued to production orders, direct wages and absorbed overhead in WIP, "
              "normal and abnormal production loss, under/over-absorbed overhead, finished goods sold FIFO.",
        rates=[VAT_RATE, ("OH", "Overhead absorption rate (% of direct wages)", 0.50, "0.00%", "Budgeted rate set by management (fictional)"),
               ("NL", "Normal loss of resin", 0.02, "0.00%", "Normal process loss allowed in the standard (fictional)")],
        inventory_accounts=["5110", "5120", "5130"],
        pl=[("Revenue", ["4000"], "rev"), ("Cost of sales (incl. under/over-absorbed overhead)", ["5000"], "cos"),
            ("Abnormal production loss", ["5190"], "opex")],
        sofp=[("Inventories", ["5110", "5120", "5130", "5160", "5180"], "ca"), ("Trade and other receivables", ["1300"], "ca"),
              ("VAT recoverable (input VAT)", ["2300"], "ca"), ("Cash and cash equivalents", ["1100"], "cash"),
              ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100"], "cl"), ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=[C_REC, C_SUP, C_EMP], investing=[], financing=[]),
        profile=[("Name", "Lanka Polymer Products (Pvt) Ltd (fictional)"), ("Business", "Injection-moulded plastic buckets, Biyagama"),
                 ("VAT status", "VAT-registered"), ("Costing", "Actual material cost (FIFO) + actual direct wages + overhead absorbed at 50 % of direct wages"),
                 ("Control accounts", "5160 overhead control and 5180 wages control are cleared to nil at each month end"),
                 ("Period covered", "1 April - 30 June 2026")],
        rules=[SL_COMMON["SL-01"], SL_COMMON["SL-05"],
               ("MF-01", "Raw materials", "Raw materials at cost, FIFO; issued to a production order at FIFO cost.", "LKAS 2 / s.13", ""),
               ("MF-02", "Direct wages", "Production wages are paid through a wages control account and charged to the order they were spent on.",
                "LKAS 2 para 12", ""),
               ("MF-03", "Overhead", "Overhead is absorbed at a budgeted 50 % of direct wages. At month end the difference to actual overhead goes to "
                "cost of sales (under-absorbed: expense; over-absorbed: credit).", "LKAS 2 paras 12-13", "CA-Q1"),
               ("MF-04", "Output and losses", "Normal loss (2 % of resin) stays in the cost of good units. Units lost beyond that are an abnormal loss, "
                "valued at cost per expected unit and expensed. A completed order can't be completed again.", "LKAS 2 para 16(a)", "CA-Q2"),
               ("MF-05", "Work in progress", "An open production order at month end is inventory (WIP) at cost to date.", "LKAS 2", "")],
        out_of_scope=OUT_COMMON + ["Depreciation of moulds and machines (no fixed assets in v1).", "EPF / ETF on production wages."],
        questions=[("CA-Q1", "MF-03", "Over-absorbed overhead in May credited in full to cost of sales (not to inventory). Acceptable under LKAS 2 para 13?", "E15c"),
                   ("CA-Q2", "MF-04", "Abnormal loss valued at total cost / expected good units (629.00) and expensed. Correct method?", "E14c"),
                   ("CA-Q3", "MF-03", "Production overhead absorbed on direct wages. Would you prefer a machine-hour basis?", "E06, E14b, E20c")],
        parties=PARTIES, products=PRODUCTS, locations=LOCS,
        gaps=[dict(events=["E04", "E06", "E07", "E10", "E11x", "E13", "E14b", "E14c", "E15c", "E20a", "E20c", "E21b"],
                   gap="BookOne has no manufacturing module (production orders, WIP, overhead absorption).", waiver="build under Rule Zero")],
        workings=[("PO-0001 cost = 1,020 x 450 + 20 x 1,200 + 90,000 x 1.5", "1020*450+20*1200+90000*(1+{r:OH})", 61800000, "{j:E07:5130}", ""),
                  ("PO-0002 resin cost (FIFO) = 980 x 450 + 550 x 480", "980*450+550*480", 70500000, None, ""),
                  ("PO-0002 cost per expected unit = (705,000 + 30 x 1,200 + 135,000 x 1.5) / 1,500", "(705000+30*1200+135000*(1+{r:OH}))/1500", 62900, None, ""),
                  ("PO-0002 abnormal loss = 30 x 629.00", "30*629", 1887000, "{j:E14c:5190}", ""),
                  ("April under-absorbed = (40,000 + 10,000) - 45,000", "40000+10000-90000*{r:OH}", 500000, "{j:E10:5000}", ""),
                  ("WIP at 30 June = 510 x 480 + 10 x 1,200 + 20,000 x 1.5", "510*480+10*1200+20000*(1+{r:OH})", 28680000, "{bal:5120:2}", "")],
    )
