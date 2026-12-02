"""GC-004 Ceylon Heritage Hotel (Pvt) Ltd - boutique hotel: rooms, F&B, service charge, TDL."""
from common import *  # noqa: F401,F403

HOTEL = "hotel (guest folios, night audit, service charge, TDL)"
CH = chart("1000", "1100", "1200", "1300", "2100", "2200", "2300", "2410", "3000", "4000", "5000", "6000", "6600",
           custom=[A("1310", "Accrued room revenue (unbilled)", "asset"),
                   A("2160", "Service charge payable to staff", "liability"),
                   A("2170", "Tourism Development Levy payable", "liability"),
                   A("4500", "Room revenue", "revenue"),
                   A("6750", "Tourism Development Levy", "expense")])
SC = dict(bp=1000, acct="2160")

PARTIES = [
    ("CUS-001", "customer", "Island Journeys DMC (Pvt) Ltd", "999400101", "No. 20, Galle Road, Colombo 3", "Local tour operator; pays advances; 30 days credit"),
    ("GST-001", "customer", "Mr. J. Smith (walk-in guest)", "", "London, UK", "Pays by card at check-out"),
    ("GST-002", "customer", "Ms. L. Chen (booked via GlobeStay)", "", "Singapore", "Stay crosses the April month end"),
    ("POS", "customer", "Restaurant walk-in customers", "", "", "Cash"),
    ("SUP-001", "supplier", "Kandy Market Suppliers", "", "Kandy", "NOT VAT-registered: vegetables and fish (exempt goods)"),
    ("SUP-002", "supplier", "Lanka Food Distributors (Pvt) Ltd", "999400202", "Peradeniya", "VAT-registered: dry goods and beverages"),
    ("SUP-003", "supplier", "GlobeStay B.V. (online travel agent)", "", "Amsterdam, Netherlands", "Non-resident; commission invoice in LKR; no VAT charged"),
]


def build():
    b = Biz("GC004", CH)
    co = b.co
    b.opening("E01", "2026-04-01", [("1100", "D", c("1,800,000")), ("1000", "D", c("30,000")), ("3000", "C", c("1,830,000"))],
              "Opening balances: bank 1,800,000; cash 30,000; equity 1,830,000")
    b.advance("E02", "2026-04-03", "ADV-0001", "CUS-001", "1100", c("116,820"),
              "Tour operator CUS-001 pays a 50 % advance for a group stay on 15-18 May (2 rooms x 3 nights x 30,000 + 10 % service charge + VAT)",
              ["SL-03", "HT-01", "HT-02"], module=HOTEL)
    b.sale("E03", "2026-04-12", "FOL-0001", "GST-001",
           [dict(desc="Room, 2 nights x 28,000", qty=2, price=c(28000), acct="4500", sc=True),
            dict(desc="Dinner, 2 covers x 6,500", qty=2, price=c(6500), acct="4000", sc=True)],
           "Walk-in guest checks out: rooms 56,000 + dinner 13,000; service charge 10 %; VAT 18 % on the total incl. service charge; paid by card",
           ["HT-01", "HT-02", "SL-02"], payment=[("1200", c("89,562"), None)], sc=SC, module=HOTEL)
    b.purchase("E04a", "2026-04-15", "CPUR-0001", "SUP-001", [dict(desc="Vegetables and fresh fish (exempt goods)", qty=1, price=c("40,000"), cat="exempt", acct="5000")],
               "Kitchen supplies from a non-registered supplier, paid from bank (food cost expensed when bought)", ["SL-05"], payment=("1100", C_SUP))
    b.purchase("E04b", "2026-04-15", "BILL-0001", "SUP-002", [dict(desc="Dry goods and beverages", qty=1, price=c("50,000"), acct="5000")],
               "Dry goods and beverages on credit + VAT", ["SL-05"], ref="LFD/1180")
    fee = pct(c("89,562"), 200)
    b.journal("E05", "2026-04-20", [("1100", None, "D", c("89,562") - fee, C_REC), ("6600", None, "D", fee), ("1200", None, "C", c("89,562"))],
              "Card settlement FOL-0001", "Card batch for FOL-0001 settled net of 2 % merchant fee (1,791.24)", ["SL-11"], etype="bank_reconciliation")
    # night audit: guest GST-002 in house 28 Apr - 2 May; nights of 28, 29, 30 April belong to April
    acc_room = 3 * c(25000); acc_sc = pct(acc_room, 1000)
    b.journal("E06", "2026-04-30", [("1310", "GST-002", "D", acc_room + acc_sc), ("4500", None, "C", acc_room), ("2160", None, "C", acc_sc)],
              "Night audit: accrue 3 April nights for GST-002",
              "Month-end night audit: GST-002 has stayed the nights of 28, 29 and 30 April (25,000 each) but checks out on 2 May. Accrue room revenue "
              "75,000.00 and the staff's service charge 7,500.00; no VAT yet (VAT is due when the bill is issued / paid)", ["HT-03"], etype="night_audit", module=HOTEL)
    tdl_apr = pct(c("56,000") + acc_room + c("13,000"), 100)
    b.journal("E07", "2026-04-30", [("6750", None, "D", tdl_apr), ("2170", None, "C", tdl_apr)], "TDL April",
              "Tourism Development Levy for April: 1 % of turnover excluding service charge and VAT (56,000 + 75,000 + 13,000)", ["HT-04"],
              etype="levy_accrual", module=HOTEL)
    # check-out 2 May
    room = 4 * c(25000); sc = pct(room, 1000); vat = vat_on_net(room + sc); tot = room + sc + vat
    co.doc_lines += [dict(doc="FOL-0002", event="E08", desc="Room, 4 nights x 25,000", qty=4, price=c(25000), net=room, cat="std"),
                     dict(doc="FOL-0002", event="E08", desc="Service charge 10 %", qty=1, price=sc, net=sc, cat="std")]
    b.jr("E08", "2026-05-02", [("1200", None, "D", tot), ("1310", "GST-002", "C", acc_room + acc_sc), ("4500", None, "C", room - acc_room),
                               ("2160", None, "C", sc - acc_sc), ("2200", None, "C", vat)], "FOL-0002 check-out GST-002")
    co.vat("E08", d("2026-05-02"), "output", "FOL-0002", "GST-002", room + sc, vat, "Standard-rated supplies")
    b.ev("E08", "2026-05-02", "folio_checkout", "GST-002 checks out: bill for 4 nights 100,000 + service charge 10,000 + VAT 19,800 = 129,800 paid by card. "
         "The 3 April nights accrued on 30 April are cleared; only the night of 1 May is May revenue", ["HT-01", "HT-02", "HT-03"],
         dict(document="FOL-0002", party="GST-002", nights=[dict(night=x, rate=c(25000)) for x in ("2026-04-28", "2026-04-29", "2026-04-30", "2026-05-01")],
              serviceChargeBp=1000, payment=[dict(account="1200", amount=tot)], operationKey="GC004-E08-FOL-0002"),
         computed=dict(net=room, serviceCharge=sc, vat=vat, total=tot), module=HOTEL)
    b.journal("E09", "2026-05-05", [("2160", None, "D", c("6,900")), ("1100", None, "C", c("6,900"), C_EMP)], "April service charge to staff",
              "Distribute the service charge collected in April (FOL-0001: 6,900.00) to staff", ["HT-02"], etype="service_charge_distribution", module=HOTEL)
    b.close("E10", "2026-04", "2026-05-06", "2026-04-30")
    b.reject("E10x", "2026-04-30", "folio_charge", "Back-dated minibar charge 2,000.00 dated 30 April, entered on 7 May after April was closed",
             dict(folio="FOL-0002", amount=c("2,000"), date="2026-04-30", operationKey="GC004-E10x"),
             "Period 2026-04 is closed (COREGUARD G05). Post it in May with a note. Nothing is posted.", ["D5"], performed="2026-05-07")
    b.sale("E11", "2026-05-18", "FOL-0003", "CUS-001", [dict(desc="Group stay: 2 rooms x 3 nights x 30,000", qty=6, price=c(30000), acct="4500", sc=True)],
           "Tour group checks out (15-18 May): bill to the tour operator on credit (net 180,000 + service charge 18,000 + VAT)", ["HT-01", "HT-02"],
           sc=SC, module=HOTEL)
    b.apply_advance("E12", "2026-05-18", "ADV-0001", "FOL-0003", c("116,820"), "Apply the April advance to FOL-0003", ["SL-03"], module=HOTEL)
    b.purchase("E13a", "2026-05-20", "CPUR-0002", "SUP-001", [dict(desc="Vegetables and fresh fish (exempt goods)", qty=1, price=c("30,000"), cat="exempt", acct="5000")],
               "Kitchen supplies, paid from bank, no VAT", ["SL-05"], payment=("1100", C_SUP))
    b.purchase("E13b", "2026-05-20", "BILL-0002", "SUP-002", [dict(desc="Dry goods and beverages", qty=1, price=c("40,000"), acct="5000")],
               "Dry goods and beverages on credit + VAT", ["SL-05"], ref="LFD/1342")
    b.pay("E14", "2026-05-25", "PAY-0001", "SUP-002", "1100", c("59,000"), [("BILL-0001", c("59,000"))], "Pay SUP-002 for BILL-0001", ["BR-1"])
    b.purchase("E15", "2026-05-31", "BILL-0003", "SUP-003", [dict(desc="OTA commission 15 % on FOL-0002 room revenue 100,000", qty=1, price=c("15,000"), cat="outside", acct="6000")],
               "GlobeStay commission invoice for May check-outs (non-resident B2B service: no Sri Lankan VAT charged)", ["HT-05"], ref="GS-LK-0526")
    tdl_may = pct(room - acc_room + c("180,000"), 100)
    b.journal("E16", "2026-05-31", [("6750", None, "D", tdl_may), ("2170", None, "C", tdl_may)], "TDL May",
              "TDL for May: 1 % x (room revenue 25,000 + 180,000)", ["HT-04"], etype="levy_accrual", module=HOTEL)
    fee2 = pct(tot, 200)
    b.journal("E17", "2026-05-31", [("1100", None, "D", tot - fee2, C_REC), ("6600", None, "D", fee2), ("1200", None, "C", tot)],
              "Card settlement FOL-0002", "Card batch for FOL-0002 settled net of 2 % merchant fee", ["SL-11"], etype="bank_reconciliation")
    b.journal("E18", "2026-06-05", [("2160", None, "D", c("10,000")), ("1100", None, "C", c("10,000"), C_EMP)], "May service charge to staff",
              "Distribute the service charge collected in May (FOL-0002: 10,000.00; FOL-0003 is not yet paid)", ["HT-02"],
              etype="service_charge_distribution", module=HOTEL)
    b.sale("E19", "2026-06-14", "POS-0001", "POS", [dict(desc="Restaurant food and beverages (day total)", qty=1, price=c("45,000"), acct="4000", sc=True)],
           "Restaurant walk-in sales for the day: 45,000 + service charge 10 % + VAT, cash", ["HT-01", "HT-02"],
           payment=[("1000", c("58,410"), C_REC)], sc=SC, module=HOTEL)
    b.receipt("E20", "2026-06-20", "RCPT-0001", "CUS-001", "1100", c("116,820"), [("FOL-0003", c("116,820"))], "Tour operator pays the FOL-0003 balance", ["BR-1"])
    b.pay("E21", "2026-06-25", "PAY-0002", "SUP-003", "1100", c("15,000"), [("BILL-0003", c("15,000"))], "Pay GlobeStay commission", ["BR-1"])
    tdl_jun = pct(c("45,000"), 100)
    b.journal("E22", "2026-06-30", [("6750", None, "D", tdl_jun), ("2170", None, "C", tdl_jun)], "TDL June",
              "TDL for June: 1 % x F&B revenue 45,000", ["HT-04"], etype="levy_accrual", module=HOTEL)
    return co


def spec():
    co = build()
    return base_spec(
        code="GC-004", name="Ceylon Heritage Hotel (Pvt) Ltd", folder="gc-004-hotel", co=co, chart=CH,
        blurb="VAT-registered boutique hotel in Kandy registered with the SLTDA: rooms and restaurant, 10 % service charge for staff, 1 % Tourism "
              "Development Levy, tour-operator advances, a guest stay across the month end, OTA commission.",
        rates=[VAT_RATE, ("SC", "Service charge rate", 0.10, "0.00%", "Hotel policy: 10 % on room and F&B charges, paid to staff"),
               ("TDL", "Tourism Development Levy rate", 0.01, "0.00%", "1 % of turnover less service charge and VAT (Finance Act No. 25 of 2003; SLTDA "
                "quarterly statement). Budget 2027 proposes abolition from 1 April 2027 - not law for this period."),
               ("MDR", "Card merchant fee", 0.02, "0.00%", "Bank merchant agreement (fictional)")],
        pl=[("Room revenue", ["4500"], "rev"), ("Food and beverage revenue", ["4000"], "rev"), ("Cost of food and beverages", ["5000"], "cos"),
            ("Tourism Development Levy", ["6750"], "opex"), ("OTA commission", ["6000"], "opex"), ("Bank and card charges", ["6600"], "opex")],
        sofp=[("Trade and other receivables", ["1200", "1300"], "ca"), ("Accrued room revenue (unbilled)", ["1310"], "ca"),
              ("VAT recoverable (input VAT)", ["2300"], "ca"), ("Cash and cash equivalents", ["1000", "1100"], "cash"),
              ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100"], "cl"), ("Service charge payable to staff", ["2160"], "cl"),
              ("Tourism Development Levy payable", ["2170"], "cl"), ("Customer advances (contract liabilities)", ["2410"], "cl"),
              ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=[C_REC, C_SUP, C_EMP], investing=[], financing=[]),
        profile=[("Name", "Ceylon Heritage Hotel (Pvt) Ltd (fictional)"), ("Business", "12-room boutique hotel with restaurant, Kandy; SLTDA-registered"),
                 ("VAT status", "VAT-registered"), ("Revenue recognition", "Room revenue per night stayed (night audit); F&B when served"),
                 ("Food cost", "Kitchen purchases are expensed when bought (no stock count in v1)"), ("Period covered", "1 April - 30 June 2026")],
        rules=[SL_COMMON["SL-01"], SL_COMMON["SL-02"], SL_COMMON["SL-03"], SL_COMMON["SL-05"], SL_COMMON["SL-11"],
               ("HT-01", "Bill layout", "Each bill: room / F&B charges, + 10 % service charge, + VAT 18 % on (charges + service charge).",
                "VAT Act (value of supply includes service charge)", "CA-Q1"),
               ("HT-02", "Service charge", "Service charge belongs to staff: held as a liability (2160), not revenue, and paid to staff in the month after "
                "it is collected.", "Hotel policy / industry practice", "CA-Q2"),
               ("HT-03", "Stays across month end", "Room revenue is earned per night. At month end, nights stayed but not yet billed are accrued "
                "(with their service charge) without VAT; VAT arises on the bill at check-out.", "SLFRS 15 / s.23; VAT Act time of supply", "CA-Q3"),
               ("HT-04", "Tourism Development Levy", "1 % of turnover (room + F&B, excluding service charge and VAT), accrued monthly as an expense, "
                "paid quarterly to the SLTDA.", "Finance Act No. 25 of 2003; SLTDA TDL statement", "CA-Q4"),
               ("HT-05", "OTA commission", "Commission from a non-resident online travel agent: no VAT charged (B2B, and before 1 July 2026). "
                "No withholding tax applied in v1.", "VAT (Amendment) Act No. 14 of 2026", "CA-Q5")],
        out_of_scope=OUT_COMMON + ["Foreign-currency receipts (all bills in LKR), depreciation, minibar stock."],
        questions=[("CA-Q1", "HT-01", "VAT charged on the service charge as part of the bill (VAT on 110 % of charges). Correct?", "E03, E08, E11, E19"),
                   ("CA-Q2", "HT-02", "Service charge recorded as a liability to staff rather than revenue, and TDL calculated without it. Correct?", "E03, E09, E18"),
                   ("CA-Q3", "HT-03", "Month-end accrual of 3 unbilled room nights (75,000 + service charge 7,500) without VAT. Correct?", "E06, E08"),
                   ("CA-Q4", "HT-04", "TDL base = recognised room + F&B revenue for the month (incl. the accrued nights). Correct?", "E07, E16, E22"),
                   ("CA-Q5", "HT-05", "GlobeStay commission (non-resident): any withholding tax or VAT that should apply?", "E15, E21")],
        parties=PARTIES,
        gaps=[dict(events=["E02", "E03", "E06", "E07", "E08", "E09", "E11", "E12", "E16", "E18", "E19", "E22"],
                   gap="BookOne has no hotel module (guest folios, night audit), no service-charge setting and no TDL levy. These events define what "
                       "that module must produce.", waiver="build under Rule Zero")],
        workings=[("FOL-0001 service charge = 10 % x (56,000 + 13,000)", "{r:SC}*(56000+13000)", 690000, "-{j:E03:2160}", ""),
                  ("FOL-0001 VAT = ROUND((69,000 + service charge) x VAT rate, 2)", "ROUND(69000*(1+{r:SC})*{r:VAT},2)", 1366200, "-{j:E03:2200}", ""),
                  ("April night-audit accrual = 3 x 25,000 x (1 + SC)", "3*25000*(1+{r:SC})", 8250000, "{j:E06:1310}", ""),
                  ("TDL April = 1 % x (56,000 + 75,000 + 13,000)", "{r:TDL}*(56000+75000+13000)", 144000, "{j:E07:6750}", "Service charge and VAT excluded"),
                  ("TDL May = 1 % x (25,000 + 180,000)", "{r:TDL}*(25000+180000)", 205000, "{j:E16:6750}", ""),
                  ("TDL June = 1 % x 45,000", "{r:TDL}*45000", 45000, "{j:E22:6750}", ""),
                  ("TDL payable at 30 June = April + May + June", "{r:TDL}*(144000+205000+45000)", 394000, "-{bal:2170:2}", "Paid to SLTDA after the quarter"),
                  ("Card fee FOL-0001 = 2 % x 89,562.00", "ROUND({r:MDR}*89562,2)", 179124, "{j:E05:6600}", "")],
    )
