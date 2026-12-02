"""GC-009 Spice Route Restaurant (Pvt) Ltd - dine-in, takeaway, delivery apps, service charge, stock counts."""
from common import *  # noqa: F401,F403

REST = "restaurant (service charge, delivery-platform settlement, stock-count costing)"
CH = chart("1000", "1100", "1200", "2100", "2200", "2300", "3000", "4000", "5000", "5100", "6100", "6600",
           custom=[A("1230", "Delivery platform receivable", "asset"), A("2160", "Service charge payable to staff", "liability"),
                   A("6020", "Delivery platform commission", "expense"), A("6810", "Food wastage", "expense"), A("6820", "Cash shortages", "expense")])
SC = dict(bp=1000, acct="2160")
PARTIES = [
    ("DINE", "customer", "Dine-in customers (POS day totals)", "", "", "10 % service charge"),
    ("TAKE", "customer", "Takeaway customers", "", "", "No service charge"),
    ("PICK", "customer", "PickEats (Pvt) Ltd (delivery platform)", "999900103", "Colombo 5", "Collects from customers, pays us weekly less 25 % commission + VAT"),
    ("SUP-001", "supplier", "Pettah Rice Mills (Pvt) Ltd", "999900201", "Colombo 11", "Locally milled rice (exempt goods)"),
    ("SUP-002", "supplier", "Dambulla Vegetable Collectors", "", "Dambulla", "NOT VAT-registered; fresh vegetables"),
    ("SUP-003", "supplier", "Ceylon Food Wholesale (Pvt) Ltd", "999900203", "Peliyagoda", "Cooking oil and soft drinks (standard-rated)"),
    ("SUP-004", "supplier", "Marine Drive Properties (Pvt) Ltd", "999900204", "Colombo 3", "Landlord, VAT-registered"),
]
PRODUCTS = [("RICE", "Samba rice", "kg", "Exempt (locally milled rice)", ""), ("VEG", "Fresh vegetables (mixed)", "kg", "Exempt (unprocessed)", ""),
            ("OIL", "Cooking oil", "litre", "Standard-rated", ""), ("BEV", "Soft drinks", "bottle", "Standard-rated", "")]


def build():
    b = Biz("GC009", CH)
    co = b.co

    def count(eid, date, counted, summary):
        total = 0
        rows = []
        for p, cnt in counted.items():
            used = co.on_hand(p, "KIT") - cnt
            assert used >= 0
            v, _ = co.issue(eid, d(date), p, "KIT", used, "consumed_per_count", f"CNT-{date}")
            total += v; rows.append(dict(product=p, counted=str(cnt), consumed=str(used), cost=v))
        b.jr(eid, date, [("5000", None, "D", total), ("5100", None, "C", total)], f"Food and beverage cost per stock count {date}")
        b.ev(eid, date, "stock_count", summary, ["RS-04", "SL-07"], dict(location="KIT", counted={p: str(q) for p, q in counted.items()},
                                                                        operationKey=f"GC009-{eid}"), computed=dict(lines=rows, cost=total), module=REST)
        return total

    def buy(eid, date, doc, party, items, summary, pay=None, ref=""):
        lines = [dict(desc=n, product=p, qty=q, price=pr, cat=cat, location="KIT") for p, n, q, pr, cat in items]
        return b.purchase(eid, date, doc, party, lines, summary, ["SL-05", "RS-04"], payment=pay, ref=ref)

    b.opening("E01", "2026-04-01", [("1000", "D", c("20,000")), ("1100", "D", c("800,000")), ("3000", "C", c("820,000"))],
              "Opening balances: cash float 20,000; bank 800,000; equity")
    buy("E02a", "2026-04-01", "CPUR-0001", "SUP-001", [("RICE", "Samba rice", 100, c(250), "exempt")], "Rice 100 kg, paid from bank: exempt, no VAT", ("1100", C_SUP))
    buy("E02b", "2026-04-01", "CPUR-0002", "SUP-002", [("VEG", "Fresh vegetables", 80, c(300), "exempt")], "Vegetables 80 kg from a non-registered collector, bank",
        ("1100", C_SUP))
    buy("E02c", "2026-04-01", "BILL-0001", "SUP-003", [("OIL", "Cooking oil", 40, c(900), "std"), ("BEV", "Soft drinks", 200, c(120), "std")],
        "Cooking oil and soft drinks on credit + VAT", ref="CFW/5501")
    b.purchase("E03", "2026-04-01", "CPUR-0003", "SUP-004", [dict(desc="Restaurant rent, 2026-04", qty=1, price=c("150,000"), acct="6100")],
               "Rent for the month paid from bank + VAT (input VAT claimable)", ["SL-05"], payment=("1100", C_EXP))
    v, _ = co.issue("E07", d("2026-04-28"), "VEG", "KIT", 10, "wastage", "WST-0001")
    b.journal("E07", "2026-04-28", [("6810", None, "D", v), ("5100", None, "C", v)], "WST-0001 spoiled vegetables",
              "10 kg vegetables spoiled (cold-room fault), written off at cost", ["SL-08"], etype="wastage")
    b.sale("E04a", "2026-04-30", "Z-2604-DINE", "DINE", [dict(desc="Dine-in food, April", qty=1, price=c("180,000"), acct="4000", sc=True),
                                                         dict(desc="Dine-in soft drinks, April (100 bottles x 200)", qty=100, price=c(200), acct="4000", sc=True)],
           "April dine-in day totals (POS Z-reports): 200,000 + 10 % service charge + VAT; card 180,000.00, cash 79,600.00", ["RS-01", "RS-02", "SL-02"],
           payment=[("1200", c("180,000"), None), ("1000", c("79,600"), C_REC)], sc=SC, module=REST)
    b.sale("E04b", "2026-04-30", "Z-2604-TAKE", "TAKE", [dict(desc="Takeaway food, April", qty=1, price=c("40,000"), acct="4000")],
           "April takeaway totals: no service charge; VAT; cash", ["RS-01"], payment=[("1000", c("47,200"), C_REC)])
    b.sale("E05", "2026-04-30", "PE-2604", "PICK", [dict(desc="Delivery-platform orders, April (menu prices)", qty=1, price=c("30,000"), acct="4000")],
           "April orders through PickEats at menu price + VAT; the platform owes us", ["RS-03"], payment=[("1230", c("35,400"), None)], module=REST)
    comm = pct(c("30,000"), 2500); cvat = vat_on_net(comm)
    co.doc_lines.append(dict(doc="PE-COM-2604", event="E06", desc="PickEats commission 25 % of 30,000", qty=1, price=comm, net=comm, cat="std"))
    b.jr("E06", "2026-04-30", [("1100", None, "D", c("35,400") - comm - cvat, C_REC), ("6020", None, "D", comm), ("2300", None, "D", cvat),
                               ("1230", None, "C", c("35,400"))], "PickEats settlement April")
    co.vat("E06", d("2026-04-30"), "input", "PE-COM-2604", "PICK", comm, cvat, "Input tax on purchases")
    b.ev("E06", "2026-04-30", "platform_settlement", "PickEats pays April: 35,400.00 less commission 7,500.00 + VAT 1,350.00 (their tax invoice)", ["RS-03", "SL-05"],
         dict(document="PE-COM-2604", party="PICK", gross=c("35,400"), commissionBp=2500, operationKey="GC009-E06"), module=REST)
    b.journal("E08", "2026-04-30", [("6820", None, "D", c("500")), ("1000", None, "C", c("500"), C_EXP)], "Cash short at till",
              "End-of-month cash count is 500.00 short of the POS cash total", ["RS-05"], etype="cash_count")
    count("E09", "2026-04-30", {"RICE": 70, "VEG": 15, "OIL": 30, "BEV": 95},
          "April stock count: rice 70 kg, vegetables 15 kg, oil 30 L, drinks 95. Cost of food and beverages = opening + purchases - wastage - closing (FIFO)")
    mdr = pct(c("180,000"), 200)
    b.journal("E10", "2026-04-30", [("1100", None, "D", c("180,000") - mdr, C_REC), ("6600", None, "D", mdr), ("1200", None, "C", c("180,000"))],
              "Card settlement April", "April card takings settled net of 2 % fee", ["SL-11"], etype="bank_reconciliation")
    b.purchase("E17", "2026-05-01", "CPUR-0006", "SUP-004", [dict(desc="Restaurant rent, 2026-05", qty=1, price=c("150,000"), acct="6100")],
               "Rent for the month paid from bank + VAT (input VAT claimable)", ["SL-05"], payment=("1100", C_EXP))
    buy("E13a", "2026-05-02", "CPUR-0004", "SUP-001", [("RICE", "Samba rice", 50, c(260), "exempt")], "Rice 50 kg at 260, bank", ("1100", C_SUP))
    buy("E13b", "2026-05-02", "CPUR-0005", "SUP-002", [("VEG", "Fresh vegetables", 100, c(280), "exempt")], "Vegetables 100 kg at 280, bank", ("1100", C_SUP))
    buy("E13c", "2026-05-02", "BILL-0002", "SUP-003", [("OIL", "Cooking oil", 20, c(920), "std"), ("BEV", "Soft drinks", 200, c(120), "std")],
        "Oil 20 L at 920 and drinks 200 at 120 on credit + VAT", ref="CFW/5630")
    b.journal("E11", "2026-05-05", [("2160", None, "D", c("20,000")), ("1100", None, "C", c("20,000"), C_EMP)], "April service charge to staff",
              "Pay April's service charge 20,000.00 to staff", ["RS-02"], etype="service_charge_distribution", module=REST)
    b.close("E12", "2026-04", "2026-05-06", "2026-04-30")
    b.pay("E19", "2026-05-25", "PAY-0001", "SUP-003", "1100", c("70,800"), [("BILL-0001", c("70,800"))], "Pay SUP-003 for BILL-0001", ["BR-1"])
    b.sale("E14a", "2026-05-31", "Z-2605-DINE", "DINE", [dict(desc="Dine-in food, May", qty=1, price=c("210,000"), acct="4000", sc=True),
                                                         dict(desc="Dine-in soft drinks, May (150 bottles x 200)", qty=150, price=c(200), acct="4000", sc=True)],
           "May dine-in totals: 240,000 + service charge + VAT; card 250,000.00, cash 61,520.00", ["RS-01", "RS-02"],
           payment=[("1200", c("250,000"), None), ("1000", c("61,520"), C_REC)], sc=SC, module=REST)
    b.sale("E14b", "2026-05-31", "Z-2605-TAKE", "TAKE", [dict(desc="Takeaway food, May", qty=1, price=c("50,000"), acct="4000")],
           "May takeaway totals, cash", ["RS-01"], payment=[("1000", c("59,000"), C_REC)])
    b.sale("E15a", "2026-05-31", "PE-2605", "PICK", [dict(desc="Delivery-platform orders, May", qty=1, price=c("40,000"), acct="4000")],
           "May PickEats orders at menu price + VAT", ["RS-03"], payment=[("1230", c("47,200"), None)], module=REST)
    comm2 = pct(c("40,000"), 2500); cvat2 = vat_on_net(comm2)
    co.doc_lines.append(dict(doc="PE-COM-2605", event="E15b", desc="PickEats commission 25 % of 40,000", qty=1, price=comm2, net=comm2, cat="std"))
    b.jr("E15b", "2026-05-31", [("1100", None, "D", c("47,200") - comm2 - cvat2, C_REC), ("6020", None, "D", comm2), ("2300", None, "D", cvat2),
                                ("1230", None, "C", c("47,200"))], "PickEats settlement May")
    co.vat("E15b", d("2026-05-31"), "input", "PE-COM-2605", "PICK", comm2, cvat2, "Input tax on purchases")
    b.ev("E15b", "2026-05-31", "platform_settlement", "PickEats pays May: 47,200.00 less commission 10,000.00 + VAT 1,800.00", ["RS-03"],
         dict(document="PE-COM-2605", party="PICK", gross=c("47,200"), commissionBp=2500, operationKey="GC009-E15b"), module=REST)
    count("E16", "2026-05-31", {"RICE": 85, "VEG": 20, "OIL": 35, "BEV": 140}, "May stock count: rice 85 kg, vegetables 20 kg, oil 35 L, drinks 140")
    mdr2 = pct(c("250,000"), 200)
    b.journal("E18", "2026-05-31", [("1100", None, "D", c("250,000") - mdr2, C_REC), ("6600", None, "D", mdr2), ("1200", None, "C", c("250,000"))],
              "Card settlement May", "May card takings settled net of 2 % fee", ["SL-11"], etype="bank_reconciliation")
    b.reject("E14x", "2026-05-31", "pos_void", "Void dine-in bill DB-2231 (31 May) on 1 June after the POS day was closed",
             dict(bill="DB-2231", amount=c("5,900"), operationKey="GC009-E14x"),
             "The POS day is closed: use a refund / credit note, not a void. Nothing is posted.", ["RS-01"], module=REST, performed="2026-06-01")
    b.purchase("E22", "2026-06-01", "CPUR-0008", "SUP-004", [dict(desc="Restaurant rent, 2026-06", qty=1, price=c("150,000"), acct="6100")],
               "Rent for the month paid from bank + VAT (input VAT claimable)", ["SL-05"], payment=("1100", C_EXP))
    b.journal("E20", "2026-06-05", [("2160", None, "D", c("24,000")), ("1100", None, "C", c("24,000"), C_EMP)], "May service charge to staff",
              "Pay May's service charge 24,000.00 to staff", ["RS-02"], etype="service_charge_distribution", module=REST)
    b.sale("E21", "2026-06-30", "Z-2606-DINE", "DINE", [dict(desc="Dine-in food, June", qty=1, price=c("108,000"), acct="4000", sc=True),
                                                        dict(desc="Dine-in soft drinks, June (60 bottles x 200)", qty=60, price=c(200), acct="4000", sc=True)],
           "June dine-in totals: 120,000 + service charge + VAT; card 100,000.00, cash 55,760.00", ["RS-01", "RS-02"],
           payment=[("1200", c("100,000"), None), ("1000", c("55,760"), C_REC)], sc=SC, module=REST)
    count("E23", "2026-06-30", {"RICE": 60, "VEG": 0, "OIL": 25, "BEV": 80}, "June stock count: rice 60 kg, vegetables 0, oil 25 L, drinks 80")
    return co


def spec():
    co = build()
    return base_spec(
        code="GC-009", name="Spice Route Restaurant (Pvt) Ltd", folder="gc-009-restaurant", co=co, chart=CH,
        blurb="VAT-registered Colombo restaurant: dine-in with 10 % service charge, takeaway, delivery-platform orders net of commission, kitchen stock "
              "costed by month-end count, wastage and a cash shortage. Not SLTDA-registered, so no TDL.",
        rates=[VAT_RATE, ("SC", "Service charge (dine-in only)", 0.10, "0.00%", "Restaurant policy; paid to staff the following month"),
               ("COMM", "Delivery-platform commission", 0.25, "0.00%", "PickEats agreement (fictional); the platform charges VAT on it"),
               ("MDR", "Card merchant fee", 0.02, "0.00%", "Fictional")],
        pl=[("Revenue", ["4000"], "rev"), ("Cost of food and beverages", ["5000"], "cos"),
            ("Rent", ["6100"], "opex"), ("Delivery-platform commission", ["6020"], "opex"), ("Food wastage", ["6810"], "opex"),
            ("Bank and card charges", ["6600"], "opex"), ("Cash shortages", ["6820"], "opex")],
        sofp=[("Inventories (kitchen stock)", ["5100"], "ca"), ("Trade and other receivables", ["1200", "1230"], "ca"),
              ("VAT recoverable (input VAT)", ["2300"], "ca"), ("Cash and cash equivalents", ["1000", "1100"], "cash"),
              ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100"], "cl"), ("Service charge payable to staff", ["2160"], "cl"), ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=[C_REC, C_SUP, C_EXP, C_EMP], investing=[], financing=[]),
        profile=[("Name", "Spice Route Restaurant (Pvt) Ltd (fictional)"), ("Business", "80-seat restaurant, Colombo 3"), ("VAT status", "VAT-registered"),
                 ("Kitchen stock", "Ingredients held as stock; cost of sales from month-end counts, FIFO"), ("Period covered", "1 April - 30 June 2026")],
        rules=[SL_COMMON["SL-01"], SL_COMMON["SL-02"], SL_COMMON["SL-05"], SL_COMMON["SL-08"], SL_COMMON["SL-11"],
               ("RS-01", "POS day totals", "Sales posted from POS Z-reports per channel. A bill in a closed POS day can't be voided; use a refund.", "BookOne POS", ""),
               ("RS-02", "Service charge", "Dine-in only: 10 % on food and drinks, VAT charged on the total incl. service charge; held for staff (2160) and "
                "paid out the next month.", "Restaurant policy; VAT Act", "CA-Q1"),
               ("RS-03", "Delivery platforms", "Platform orders are our sales at menu price (we are the seller); the platform's commission is our expense "
                "with VAT on their tax invoice.", "SLFRS 15 principal vs agent", "CA-Q2"),
               ("RS-04", "Kitchen stock", "Purchases into stock at cost (VAT-exempt rice and vegetables carry no VAT). Month-end count: consumption = "
                "opening + purchases - wastage - counted, valued FIFO.", "LKAS 2", "CA-Q3"),
               ("RS-05", "Cash differences", "Till shortages are expensed; not deducted from staff in v1.", "Policy", "")],
        out_of_scope=OUT_COMMON + ["Tourism Development Levy (restaurant not SLTDA-registered), depreciation, tips paid by card."],
        questions=[("CA-Q1", "RS-02", "Service charge as staff liability, VAT on food + service charge. Correct?", "E04a, E14a, E21"),
                   ("CA-Q2", "RS-03", "Delivery-platform orders recorded gross (restaurant is principal) with commission as expense. Correct?", "E05, E06, E15"),
                   ("CA-Q3", "RS-04", "Cost of food from stock counts (periodic) with FIFO values. Acceptable?", "E09, E16, E23"),
                   ("CA-Q4", "SL-05", "Rice from a VAT-registered mill: exempt, no input VAT. Correct?", "E02a, E13a")],
        parties=PARTIES, products=PRODUCTS, locations=[("KIT", "Kitchen store")],
        gaps=[dict(events=["E04a", "E05", "E06", "E09", "E11", "E14a", "E14x", "E15a", "E15b", "E16", "E20", "E21", "E23"],
                   gap="BookOne has no restaurant service-charge setting, delivery-platform settlement or stock-count costing.", waiver="build under Rule Zero")],
        workings=[("April dine-in service charge = 10 % x 200,000", "{r:SC}*200000", 2000000, "-{j:E04a:2160}", ""),
                  ("April dine-in VAT = 18 % x 220,000", "{r:VAT}*200000*(1+{r:SC})", 3960000, "-{j:E04a:2200}", ""),
                  ("PickEats April net = 35,400 - 30,000 x 25 % x 1.18", "35400-30000*{r:COMM}*(1+{r:VAT})", 2655000, "{j:E06:1100}", ""),
                  ("April food cost = rice 30 x 250 + veg 55 x 300 + oil 10 x 900 + drinks 105 x 120", "30*250+55*300+10*900+105*120", 4560000, "{j:E09:5000}", ""),
                  ("May food cost = rice 35 x 250 + veg (15 x 300 + 80 x 280) + oil 15 x 900 + drinks 155 x 120", "35*250+15*300+80*280+15*900+155*120", 6775000,
                   "{j:E16:5000}", "FIFO")],
    )
