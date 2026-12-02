"""GC-012 Lanka Land & Homes (Pvt) Ltd - land plots (exempt) and a condominium unit (taxable)."""
from common import *  # noqa: F401,F403

PROP = "property sales (units, bookings, deeds of transfer)"
APP = "input VAT apportionment"
CH = chart("1100", "1300", "2100", "2200", "2300", "2410", "3000", "4000", "4300", "5000", "6000", "6100",
           custom=[A("5200", "Property inventory - Kottawa Gardens land", "asset"), A("5210", "Property inventory - condominium units", "asset"),
                   A("6980", "Broker commission", "expense")])
PARTIES = [
    ("CUS-001", "customer", "Mr. & Mrs. R. Gunasekara", "", "Maharagama", "Buy Plot 3"),
    ("CUS-002", "customer", "Dr. P. Senanayake", "", "Nugegoda", "Buys condominium unit 5B"),
    ("CUS-003", "customer", "Mr. T. Bandara", "", "Kottawa", "Books Plot 7, then cancels"),
    ("SUP-001", "supplier", "Mr. K. Wickramasinghe (land owner)", "", "Kottawa", "Sells the 1-acre land (outside VAT)"),
    ("SUP-002", "supplier", "Ms. N. Jayawardena, Attorney-at-Law & Notary Public", "", "Colombo 12", "Not VAT-registered"),
    ("SUP-003", "supplier", "Lanka Survey Consultants (Pvt) Ltd", "999012203", "Nugegoda", "VAT-registered surveyor"),
    ("SUP-004", "supplier", "RoadBuild Contractors (Pvt) Ltd", "999012204", "Homagama", "VAT-registered road contractor"),
    ("SUP-005", "supplier", "Skyline Developers (Pvt) Ltd", "999012205", "Colombo 5", "VAT-registered condominium developer"),
    ("SUP-006", "supplier", "K. Jayasinghe (property broker)", "", "Pannipitiya", "Individual broker, not VAT-registered"),
    ("SUP-007", "supplier", "City Media Advertising (Pvt) Ltd", "999012207", "Colombo 3", "Advertising (shared cost)"),
    ("SUP-008", "supplier", "Havelock Office Rentals (Pvt) Ltd", "999012208", "Colombo 5", "Office rent (shared cost)"),
    ("WPDR", "other", "Western Province Department of Revenue", "", "Colombo", "Stamp duty on deeds"),
]
PRODUCTS = [("KG-PLOT", "Kottawa Gardens land plot (15 perches)", "plot", "Exempt (sale of land)", "10 equal plots; costs shared equally"),
            ("UNIT-5B", "Condominium unit 5B, Skyline Residences", "unit", "Standard-rated (residential condominium unit)", "")]


def build():
    b = Biz("GC012", CH)
    co = b.co

    def add_cost(eid, date, product, amount, doc, kind, acct):
        layer = next(l for l in co.layers if l.product == product and l.qty > 0)
        assert amount % layer.qty == 0
        layer.unit_cost += amount // layer.qty
        co.stock_moves.append(dict(event=eid, date=d(date), product=product, location=layer.location, layer=layer.layer_id, qty=0,
                                   unit_cost=layer.unit_cost, value=amount, kind=kind, doc=doc, account=acct, value_fixed=True))

    def duty(value):
        return c("3,000") + pct(value - c("100,000"), 400)

    def shared(eid, date, doc, sup, desc, amt, acct):
        b.purchase(eid, date, doc, sup, [dict(desc=desc, qty=1, price=amt, acct=acct)],
                   f"{desc} + VAT, paid. Shared by taxable and exempt sales: 40 % of the VAT claimed (provisional ratio), 60 % expensed", ["PR-03"],
                   claim=(40, 100), payment=("1100", C_EXP), module=APP)

    b.opening("E01", "2026-04-01", [("1100", "D", c("50,000,000")), ("3000", "C", c("50,000,000"))], "Opening balances: bank 50,000,000; equity")
    b.purchase("E02", "2026-04-02", "CPUR-0001", "SUP-001", [dict(desc="1 acre land at Kottawa, to be sold as 10 plots", product="KG-PLOT", qty=10,
                                                                 price=c("2,000,000"), cat="outside", location="KOTTAWA", inv_acct="5200")],
               "Buy 1 acre of land for 20,000,000.00 from an individual (outside VAT), paid from bank; held as inventory to sell as 10 plots",
               ["PR-01"], payment=("1100", C_SUP), module=PROP)
    sd = duty(c("20,000,000"))
    b.jr("E03", "2026-04-02", [("5200", None, "D", sd + c("100,000")), ("1100", None, "C", sd, C_TAX), ("1100", None, "C", c("100,000"), C_SUP)],
         "Stamp duty and notary fee on the land deed")
    add_cost("E03", "2026-04-02", "KG-PLOT", sd + c("100,000"), "DEED-0001", "acquisition_cost", "5200")
    b.ev("E03", "2026-04-02", "acquisition_costs", "Stamp duty on the deed (3 % of the first 100,000 + 4 % of the rest = 799,000.00) and the notary's fee "
         "100,000.00, both paid from bank and added to the land cost", ["PR-01", "PR-05"],
         dict(deed="DEED-0001", stampDuty=sd, notaryFee=c("100,000"), operationKey="GC012-E03"), computed=dict(stampDuty=sd), module=PROP)
    r = b.purchase("E04", "2026-04-10", "BILL-0001", "SUP-003", [dict(desc="Survey and subdivision plan", qty=1, price=c("300,000"), acct="5200")],
                   "Surveyor's bill + VAT on credit. The plots are exempt supplies, so this VAT can't be claimed: it is added to the land cost",
                   ["PR-02"], claim="none", ref="LSC/118")
    add_cost("E04", "2026-04-10", "KG-PLOT", r["total"], "BILL-0001", "development_cost", "5200")
    r = b.purchase("E05", "2026-04-20", "BILL-0002", "SUP-004", [dict(desc="Internal road and drainage", qty=1, price=c("2,000,000"), acct="5200")],
                   "Road contractor's bill + VAT on credit; VAT not claimable, capitalised", ["PR-02"], claim="none", ref="RBC/77")
    add_cost("E05", "2026-04-20", "KG-PLOT", r["total"], "BILL-0002", "development_cost", "5200")
    shared("E06a", "2026-04-25", "CPUR-0002", "SUP-007", "Newspaper and online advertising, April", c("300,000"), "6000")
    shared("E06b", "2026-04-30", "CPUR-0003", "SUP-008", "Office rent, April", c("150,000"), "6100")
    b.close("E07", "2026-04", "2026-05-04", "2026-04-30")
    b.purchase("E08", "2026-05-05", "CPUR-0004", "SUP-005", [dict(desc="Condominium unit 5B", product="UNIT-5B", qty=1, price=c("30,000,000"), location="SKYLINE",
                                                                 inv_acct="5210")],
               "Buy completed condominium unit 5B for resale: 30,000,000.00 + VAT, paid. Its resale is taxable, so the VAT is claimed in full", ["PR-04"],
               payment=("1100", C_SUP), module=PROP)
    sd2 = duty(c("30,000,000"))
    b.jr("E09", "2026-05-05", [("5210", None, "D", sd2), ("1100", None, "C", sd2, C_TAX)], "Stamp duty on the unit 5B deed")
    add_cost("E09", "2026-05-05", "UNIT-5B", sd2, "DEED-0002", "acquisition_cost", "5210")
    b.ev("E09", "2026-05-05", "acquisition_costs", "Stamp duty on the unit 5B deed (on 30,000,000.00): 1,199,000.00, added to cost", ["PR-05"],
         dict(deed="DEED-0002", stampDuty=sd2, operationKey="GC012-E09"), computed=dict(stampDuty=sd2), module=PROP)
    b.advance("E10", "2026-05-12", "ADV-0001", "CUS-001", "1100", c("450,000"),
              "Booking advance 450,000.00 for Plot 3 (sale of land is exempt, so no VAT on the advance)", ["PR-06"], taxable=False, module=PROP)
    b.pay("E11", "2026-05-20", "PAY-0001", "SUP-003", "1100", c("354,000"), [("BILL-0001", c("354,000"))], "Pay the surveyor", ["BR-1"])
    shared("E12", "2026-05-31", "CPUR-0005", "SUP-008", "Office rent, May", c("150,000"), "6100")
    b.advance("E13", "2026-06-01", "ADV-0002", "CUS-003", "1100", c("450,000"), "Booking advance 450,000.00 for Plot 7 (no VAT)", ["PR-06"],
              taxable=False, module=PROP)
    b.advance("E14", "2026-06-03", "ADV-0003", "CUS-002", "1100", c("4,248,000"),
              "10 % advance on unit 5B (price 36,000,000 + VAT 6,480,000): 4,248,000.00; output VAT 648,000.00 due at receipt", ["PR-04", "SL-03"], module=PROP)
    b.pay("E15", "2026-06-10", "PAY-0002", "SUP-004", "1100", c("1,000,000"), [("BILL-0002", c("1,000,000"))], "Part payment to the road contractor", ["BR-1"])
    b.sale("E16a", "2026-06-20", "INV-0001", "CUS-001", [dict(desc="Plot 3, Kottawa Gardens (deed of transfer No. 1452)", product="KG-PLOT", qty=1,
                                                              price=c("4,500,000"), acct="4000", cat="exempt", location="KOTTAWA", inv_acct="5200")],
           "Deed of transfer for Plot 3 signed: sale recognised now (control passes), exempt from VAT; cost of the plot 2,361,300.00", ["PR-06", "PR-01"], module=PROP)
    b.apply_advance("E16b", "2026-06-20", "ADV-0001", "INV-0001", c("450,000"), "Apply the Plot 3 booking advance", ["PR-06"], module=PROP)
    b.receipt("E16c", "2026-06-20", "RCPT-0001", "CUS-001", "1100", c("4,050,000"), [("INV-0001", c("4,050,000"))], "Balance received at the deed", ["BR-1"])
    b.purchase("E16d", "2026-06-20", "CPUR-0006", "SUP-006", [dict(desc="Broker commission 3 % on Plot 3 (4,500,000)", qty=1, price=c("135,000"), cat="outside",
                                                                   acct="6980")],
               "Pay the broker 3 % commission on the Plot 3 sale (individual, not VAT-registered); expensed when the sale is made", ["PR-07"],
               payment=("1100", C_EXP))
    b.reject("E16x", "2026-06-22", "property_sale", "Sign a second deed of transfer for Plot 3 (already transferred to CUS-001)",
             dict(unit="Plot 3", party="CUS-003", price=c("4,500,000"), operationKey="GC012-E16x"),
             "Plot 3 has already been transferred. Nothing is posted.", ["PR-06"], module=PROP)
    b.jr("E17", "2026-06-25", [("2410", "CUS-003", "D", c("450,000")), ("4300", None, "C", c("45,000")), ("1100", None, "C", c("405,000"), C_REC)],
         "Plot 7 booking cancelled")
    adv_move(co, "ADV-0002", "customer_advance", "2410", "CUS-003", "E17", "2026-06-25", -c("450,000"))
    b.ev("E17", "2026-06-25", "booking_cancellation", "CUS-003 cancels Plot 7: per the booking terms 10 % (45,000.00) is forfeited as other income "
         "(land-related, so no VAT) and 405,000.00 refunded", ["PR-06"], dict(advance="ADV-0002", keepPercentBp=1000, refundFrom="1100",
                                                                              operationKey="GC012-E17"), module=PROP)
    shared("E18", "2026-06-29", "CPUR-0007", "SUP-008", "Office rent, June", c("150,000"), "6100")
    b.sale("E19a", "2026-06-30", "INV-0002", "CUS-002", [dict(desc="Condominium unit 5B (deed of transfer No. 1460)", product="UNIT-5B", qty=1,
                                                              price=c("36,000,000"), acct="4000", location="SKYLINE", inv_acct="5210")],
           "Deed of transfer for unit 5B: taxable sale 36,000,000.00 + VAT 18 %; cost 31,199,000.00", ["PR-04"], module=PROP)
    b.apply_advance("E19b", "2026-06-30", "ADV-0003", "INV-0002", c("4,248,000"), "Apply the 10 % advance (its VAT was already declared in June)", ["SL-03"],
                    module=PROP)
    b.receipt("E19c", "2026-06-30", "RCPT-0002", "CUS-002", "1100", c("38,232,000"), [("INV-0002", c("38,232,000"))], "Balance received at the deed", ["BR-1"])
    return co


def spec():
    co = build()
    return base_spec(
        code="GC-012", name="Lanka Land & Homes (Pvt) Ltd", folder="gc-012-property-developer", co=co, chart=CH,
        blurb="VAT-registered property company: buys land and sells it as plots (exempt), buys and resells a condominium unit (taxable), booking "
              "advances, a cancelled booking, VAT that can't be claimed added to land cost, shared VAT apportioned, stamp duty on purchases.",
        rates=[VAT_RATE, ("APP", "Provisional share of shared input VAT claimed", 0.40, "0.00%", "Management estimate of taxable / total supplies for the "
                          "year (fictional); adjusted to actual at year end (out of scope)"),
               ("SD1", "Stamp duty on deed of transfer: first LKR 100,000", 0.03, "0.00%", "Western Province rate (Stamp Duty statute); paid by the buyer"),
               ("SD2", "Stamp duty on deed of transfer: the balance", 0.04, "0.00%", "As above"),
               ("BRK", "Broker commission", 0.03, "0.00%", "Brokerage agreement (fictional)")],
        inventory_accounts=["5200", "5210"],
        pl=[("Revenue (property sales)", ["4000"], "rev"), ("Cost of property sold", ["5000"], "cos"), ("Other income (forfeited bookings)", ["4300"], "other"),
            ("Advertising (incl. VAT not claimable)", ["6000"], "opex"), ("Office rent (incl. VAT not claimable)", ["6100"], "opex"),
            ("Broker commission", ["6980"], "opex")],
        sofp=[("Inventories (property held for sale)", ["5200", "5210"], "ca"), ("Trade and other receivables", ["1300"], "ca"),
              ("VAT recoverable (input VAT)", ["2300"], "ca"), ("Cash and cash equivalents", ["1100"], "cash"),
              ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100"], "cl"), ("Customer advances (contract liabilities)", ["2410"], "cl"), ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=[C_REC, C_SUP, C_EXP, C_TAX], investing=[], financing=[]),
        profile=[("Name", "Lanka Land & Homes (Pvt) Ltd (fictional)"), ("Business", "Land subdivision and sale; resale of condominium units"),
                 ("VAT status", "VAT-registered (condominium sales are taxable; land sales exempt)"),
                 ("Property", "Held for sale in the ordinary course of business: inventory at cost (LKAS 2), not investment property"),
                 ("Period covered", "1 April - 30 June 2026")],
        rules=[SL_COMMON["SL-03"],
               ("PR-01", "Land as inventory", "Land bought to subdivide and sell is inventory. Cost = price + stamp duty + legal fees + development "
                "(survey, roads), shared equally by the 10 plots.", "LKAS 2 paras 10-11", "CA-Q1"),
               ("PR-02", "VAT on exempt-related costs", "Sale of land is exempt, so VAT on costs used only for the plots can't be claimed and is "
                "added to the land cost.", "VAT Act s.22 (input tax on exempt supplies)", "CA-Q2"),
               ("PR-03", "Shared costs", "VAT on costs shared by taxable and exempt sales (office rent, advertising) is claimed at a provisional 40 % "
                "and adjusted to the actual ratio at year end (adjustment out of scope).", "VAT Act s.22 (apportionment)", "CA-Q3"),
               ("PR-04", "Condominium unit", "A residential condominium unit is taxable (exemption removed from 1 October 2022): input VAT on buying it is "
                "claimed; the sale carries 18 % VAT; the advance carries VAT at receipt.", "VAT Act; Apartment Ownership Law", "CA-Q4"),
               ("PR-05", "Stamp duty", "On deeds of transfer the buyer pays stamp duty: 3 % of the first LKR 100,000 and 4 % of the balance, added to cost.",
                "Provincial stamp duty statutes", "CA-Q5"),
               ("PR-06", "Bookings and transfers", "Booking money is a contract liability; the sale is recognised when the deed of transfer is signed "
                "(control passes). A cancelled booking forfeits 10 %; the rest is refunded. A unit can't be transferred twice.", "SLFRS 15 / s.23", "CA-Q6"),
               ("PR-07", "Broker commission", "Commission payable only on a completed sale is expensed when the sale is made.", "SLFRS 15 para 94 / s.23", "CA-Q7")],
        out_of_scope=OUT_COMMON + ["Capital gains tax, condominium management fees, annual VAT apportionment adjustment."],
        questions=[("CA-Q1", "PR-01", "Development costs shared equally by plot (all plots the same size). Acceptable, or allocate by relative sales value?", "E02-E05"),
                   ("CA-Q2", "PR-02", "VAT on survey and road work not claimable and capitalised into land. Correct?", "E04, E05"),
                   ("CA-Q3", "PR-03", "Provisional 40 % claim on shared VAT. What ratio / method should be used?", "E06a, E06b, E12, E18"),
                   ("CA-Q4", "PR-04", "Resale of a completed residential condominium unit by a VAT-registered company: 18 % VAT. Correct in 2026?", "E08, E14, E19a"),
                   ("CA-Q5", "PR-05", "Stamp duty rates (3 % / 4 %) and that the buyer bears them. Correct for the Western Province?", "E03, E09"),
                   ("CA-Q6", "PR-06", "Forfeited booking money on land: other income with no VAT. Correct?", "E17"),
                   ("CA-Q7", "PR-07", "Broker (individual) commission: any withholding tax required?", "E16d")],
        parties=PARTIES, products=PRODUCTS, locations=[("KOTTAWA", "Kottawa Gardens site"), ("SKYLINE", "Skyline Residences, Colombo 5")],
        gaps=[dict(events=["E02", "E03", "E08", "E09", "E10", "E13", "E14", "E16a", "E16b", "E16x", "E17", "E19a", "E19b"],
                   gap="BookOne has no property module (units, bookings, deeds).", waiver="build under Rule Zero"),
              dict(events=["E04", "E05", "E06a", "E06b", "E12", "E18"], gap="BookOne has no partial / blocked input-VAT handling.", waiver="build under Rule Zero")],
        workings=[("Stamp duty on 20,000,000 = 3 % x 100,000 + 4 % x 19,900,000", "{r:SD1}*100000+{r:SD2}*(20000000-100000)", 79900000, None, ""),
                  ("Stamp duty on 30,000,000", "{r:SD1}*100000+{r:SD2}*(30000000-100000)", 119900000, "{j:E09:5210}", ""),
                  ("Cost per plot = (20,000,000 + 799,000 + 100,000 + 354,000 + 2,360,000) / 10", "(20000000+799000+100000+300000*(1+{r:VAT})+2000000*(1+{r:VAT}))/10",
                   236130000, "{j:E16a:5000}", ""),
                  ("April rent VAT claimed = 40 % x 27,000", "{r:APP}*150000*{r:VAT}", 1080000, "{j:E06b:2300}", ""),
                  ("Unit 5B advance VAT = ROUND(4,248,000 x rate / (1 + rate), 2)", "ROUND(4248000*{r:VAT}/(1+{r:VAT}),2)", 64800000, "-{j:E14:2200}", ""),
                  ("Plot 7 forfeit = 10 % x 450,000", "0.1*450000", 4500000, "-{j:E17:4300}", ""),
                  ("Broker commission = 3 % x 4,500,000", "{r:BRK}*4500000", 13500000, "{j:E16d:6980}", "")],
    )
