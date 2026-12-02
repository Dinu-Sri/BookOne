"""GC-003 Lanka Event Hire & Catering (Pvt) Ltd - equipment hire + catering."""
from common import *  # noqa: F401,F403
from model import Doc

CH = chart("1000", "1100", "1300", "2100", "2200", "2300", "2400", "2410", "3000", "4000", "4400", "4450", "4300", "5000", "5150", "6300",
           custom=[A("1500", "Event furniture and equipment (cost)", "asset"),
                   A("1510", "Accumulated depreciation - event furniture", "asset", "credit"),
                   A("6950", "Depreciation", "expense")])

PARTIES = [
    ("CUS-001", "customer", "Mr. A. Perera (wedding client)", "", "No. 14, Temple Road, Maharagama", "Individual; pays advance + refundable deposit"),
    ("CUS-002", "customer", "Ceylon Insurance PLC", "999300102", "No. 50, Union Place, Colombo 2", "VAT-registered corporate client, 30 days"),
    ("CUS-003", "customer", "Mrs. S. Fernando (birthday booking)", "", "No. 3, Lake Drive, Kandana", "Cancels her booking"),
    ("CUS-004", "customer", "Kalutara Funeral Services", "", "Main Street, Kalutara", "Hires chairs, pays cash on return"),
    ("SUP-001", "supplier", "Lanka Furniture Mart (Pvt) Ltd", "999300201", "Moratuwa", "VAT-registered; sells chairs and tables"),
    ("SUP-002", "supplier", "Manning Market Traders", "", "Peliyagoda", "NOT VAT-registered; rice and fresh vegetables (exempt goods)"),
    ("SUP-003", "supplier", "Lanka Gas & Pack (Pvt) Ltd", "999300203", "Wattala", "VAT-registered; cooking gas and packaging"),
]


def build():
    b = Biz("GC003", CH)
    co = b.co
    b.opening("E01", "2026-04-01", [("1100", "D", c("2,500,000")), ("1000", "D", c("50,000")), ("3000", "C", c("2,550,000"))],
              "Opening balances: Commercial Bank 2,500,000; cash 50,000; equity 2,550,000")

    # E02 buy furniture as property, plant and equipment, paid in full
    net = 200 * c(3600) + 24 * c(12000); vat = vat_on_net(net)
    for desc, q, p in (("Banquet chairs", 200, c(3600)), ("Banquet tables", 24, c(12000))):
        co.doc_lines.append(dict(doc="CPUR-0001", event="E02", desc=desc, qty=q, price=p, net=q * p, cat="std"))
    b.jr("E02", "2026-04-02", [("1500", None, "D", net), ("2300", None, "D", vat), ("1100", None, "C", net, C_PPE),
                               ("1100", None, "C", vat, C_SUP)], "CPUR-0001 furniture from SUP-001 (cost = investing; VAT = operating)")
    co.vat("E02", d("2026-04-02"), "input", "CPUR-0001", "SUP-001", net, vat, "Input tax on capital goods")
    b.ev("E02", "2026-04-02", "asset_purchase", "Buy 200 banquet chairs at 3,600.00 and 24 tables at 12,000.00 + VAT from SUP-001, paid from Commercial Bank. "
         "Capitalised as property, plant and equipment (4-year life).", ["SL-01", "SL-05", "RE-01"],
         dict(document="CPUR-0001", party="SUP-001", paidFrom="1100", assetAccount="1500", usefulLifeMonths=48,
              lines=[dict(description="Banquet chairs", qty="200", unitPrice=c(3600)), dict(description="Banquet tables", qty="24", unitPrice=c(12000))],
              operationKey="GC003-E02-CPUR-0001"), computed=dict(net=net, vat=vat, total=net + vat), module="fixed assets")

    # wedding booking: advance (VAT at receipt) + refundable deposit (no VAT)
    b.advance("E03a", "2026-04-05", "ADV-0001", "CUS-001", "1100", c("199,125"),
              "Wedding booking BK-001 (20 April): 50 % advance 199,125.00 received; output VAT 30,375.00 due at receipt", ["SL-03", "BR-3"])
    b.journal("E03b", "2026-04-05", [("1100", None, "D", c("50,000"), C_REC), ("2400", "CUS-001", "C", c("50,000"))], "DEP-0001 refundable deposit",
              "Refundable security deposit 50,000.00 for the hired furniture (not a supply: no VAT)", ["RE-02"], etype="customer_deposit",
              inputs=dict(document="DEP-0001", party="CUS-001", account="1100", amount=c("50,000"), refundable=True, operationKey="GC003-E03b-DEP-0001"))
    co.add_doc(Doc("DEP-0001", "advance", "AR", "CUS-001", d("2026-04-05"), c("50,000"), 0, c("50,000"), "E03b"))
    adv_move(co, "DEP-0001", "deposit", "2400", "CUS-001", "E03b", "2026-04-05", c("50,000"))

    b.purchase("E04a", "2026-04-10", "CPUR-0002", "SUP-002", [dict(desc="Rice and fresh vegetables (exempt goods)", qty=1, price=c("60,000"), cat="exempt", acct="5000")],
               "Food for BK-001 bought from a non-registered market trader, paid from bank: no VAT", ["SL-05"], payment=("1100", C_SUP))
    b.purchase("E04b", "2026-04-10", "BILL-0001", "SUP-003", [dict(desc="Cooking gas and food packaging", qty=1, price=c("20,000"), acct="5000")],
               "Gas and packaging for BK-001 on credit + VAT", ["SL-05"], ref="LGP/4412")
    b.journal("E05", "2026-04-18", [("6300", None, "D", c("45,000")), ("1100", None, "C", c("45,000"), C_EMP)], "Casual event staff wages BK-001",
              "Casual staff wages for the wedding 45,000.00 paid from bank (payroll taxes out of scope)", [], etype="simple_entry")

    b.sale("E06", "2026-04-20", "INV-0001", "CUS-001",
           [dict(desc="Chair hire (150 chairs, 1 day)", qty=150, price=c(150), acct="4400"),
            dict(desc="Table hire (15 tables, 1 day)", qty=15, price=c(1000), acct="4400"),
            dict(desc="Catering (150 plates)", qty=150, price=c(2000), acct="4000")],
           "Wedding held: tax invoice for hire + catering (net 337,500.00 + VAT)", ["SL-01", "SL-02", "RE-03"])
    b.apply_advance("E07", "2026-04-20", "ADV-0001", "INV-0001", c("199,125"), "Apply the 199,125.00 advance to INV-0001", ["SL-03"])

    b.sale("E08a", "2026-04-22", "INV-0002", "CUS-001", [dict(desc="Damage charge: 3 broken chairs (replacement cost)", qty=3, price=c(3600), acct="4450")],
           "Furniture returned: 3 chairs broken. Damage charge per hire contract 10,800.00 + VAT", ["RE-04"])
    b.journal("E08b", "2026-04-22", [("5150", None, "D", 3 * c(3600)), ("1500", None, "C", 3 * c(3600))], "Write off 3 broken chairs",
              "Write off the 3 broken chairs at carrying amount (cost 10,800.00; no depreciation charged yet)", ["RE-01", "RE-05"],
              etype="asset_write_off", module="fixed assets")

    # deposit used for the damage invoice, rest refunded
    b.journal("E09a", "2026-04-25", [("2400", "CUS-001", "D", c("12,744")), ("1300", "CUS-001", "C", c("12,744"))], "DEP-0001 applied to INV-0002",
              "Apply 12,744.00 of the deposit to the damage invoice INV-0002 (customer's own deposit, as the hire contract allows)", ["RE-02"],
              etype="apply_deposit")
    co.allocate("E09a", d("2026-04-25"), "DEP-0001", "INV-0002", c("12,744"), "GC003-E09a-DEP")
    adv_move(co, "DEP-0001", "deposit", "2400", "CUS-001", "E09a", "2026-04-25", -c("12,744"))
    b.reject("E09x", "2026-04-25", "deposit_refund", "Refund the full 50,000.00 deposit (only 37,256.00 is left after the damage charge)",
             dict(deposit="DEP-0001", amount=c("50,000"), account="1100", operationKey="GC003-E09x"),
             "Refund exceeds the deposit balance (37,256.00). Nothing is posted.", ["RE-02"])
    b.journal("E09b", "2026-04-25", [("2400", "CUS-001", "D", c("37,256")), ("1100", None, "C", c("37,256"), C_REC)], "DEP-0001 balance refunded",
              "Refund the remaining deposit 37,256.00 from bank", ["RE-02"], etype="deposit_refund")
    adv_move(co, "DEP-0001", "deposit", "2400", "CUS-001", "E09b", "2026-04-25", -c("37,256"))
    b.receipt("E09c", "2026-04-25", "RCPT-0001", "CUS-001", "1100", c("199,125"), [("INV-0001", c("199,125"))],
              "Customer pays the INV-0001 balance 199,125.00", ["BR-1"])
    b.close("E10", "2026-04", "2026-05-05", "2026-04-30")

    b.sale("E11", "2026-05-06", "INV-0003", "CUS-002", [dict(desc="Corporate lunch catering (100 plates)", qty=100, price=c(1800), acct="4000")],
           "Corporate lunch for CUS-002, tax invoice on 30 days credit", ["SL-01", "SL-04"])
    b.purchase("E12a", "2026-05-06", "CPUR-0003", "SUP-002", [dict(desc="Rice and fresh vegetables (exempt goods)", qty=1, price=c("25,000"), cat="exempt", acct="5000")],
               "Food for the corporate lunch, paid from bank, no VAT", ["SL-05"], payment=("1100", C_SUP))
    b.purchase("E12b", "2026-05-06", "BILL-0002", "SUP-003", [dict(desc="Food packaging", qty=1, price=c("8,000"), acct="5000")],
               "Packaging on credit + VAT", ["SL-05"], ref="LGP/4630")
    b.pay("E13", "2026-05-15", "PAY-0001", "SUP-003", "1100", c("23,600"), [("BILL-0001", c("23,600"))], "Pay SUP-003 for BILL-0001", ["BR-1"])
    dep = (net - 3 * c(3600)) // 48
    assert dep * 48 == net - 3 * c(3600)
    b.journal("E14", "2026-05-31", [("6950", None, "D", dep), ("1510", None, "C", dep)], "Depreciation May",
              "Depreciation for May: (1,008,000.00 - 10,800.00) / 48 months = 20,775.00 (straight line, from the month after purchase)",
              ["RE-01"], etype="depreciation", module="fixed assets")

    b.advance("E15", "2026-06-03", "ADV-0002", "CUS-003", "1100", c("59,000"), "Birthday booking BK-002 (20 June): advance 59,000.00 incl. VAT 9,000.00",
              ["SL-03", "BR-3"])
    # cancellation: 25 % of the advance kept as a cancellation fee, 75 % refunded
    keep_g, refund_g = c("14,750"), c("44,250")
    keep_net, refund_net = c("12,500"), c("37,500")
    refund_vat = refund_g - refund_net
    b.jr("E16", "2026-06-12", [("2410", "CUS-003", "D", c("50,000")), ("2200", None, "D", refund_vat), ("4300", None, "C", keep_net),
                               ("1100", None, "C", refund_g, C_REC)], "CAN-0001 cancellation of BK-002")
    co.vat("E16", d("2026-06-12"), "output", "CAN-0001", "CUS-003", -refund_net, -refund_vat, "Advance refunded (VAT reversed)")
    adv_move(co, "ADV-0002", "customer_advance", "2410", "CUS-003", "E16", "2026-06-12", -c("59,000"), -c("9,000"))
    b.ev("E16", "2026-06-12", "booking_cancellation", "CUS-003 cancels BK-002. Contract: 25 % of the advance is kept as a cancellation fee "
         "(14,750.00 incl. VAT 2,250.00 stays declared); 44,250.00 refunded and its VAT 6,750.00 reversed", ["SL-03", "RE-06"],
         dict(document="CAN-0001", advance="ADV-0002", keepPercentBp=2500, refundFrom="1100", operationKey="GC003-E16-CAN-0001"),
         computed=dict(kept=keep_g, keptNet=keep_net, refunded=refund_g, vatReversed=refund_vat))

    b.sale("E17", "2026-06-18", "POS-0001", "CUS-004", [dict(desc="Chair hire (100 chairs, 1 day)", qty=100, price=c(150), acct="4400")],
           "Chair hire to CUS-004, paid in cash on return", ["SL-01"], payment=[("1000", c("17,700"), C_REC)])
    b.receipt("E18", "2026-06-25", "RCPT-0002", "CUS-002", "1100", c("212,400"), [("INV-0003", c("212,400"))], "CUS-002 pays INV-0003", ["BR-1"])
    b.journal("E19", "2026-06-30", [("6950", None, "D", dep), ("1510", None, "C", dep)], "Depreciation June",
              "Depreciation for June 20,775.00", ["RE-01"], etype="depreciation", module="fixed assets")
    return co


def spec():
    co = build()
    return base_spec(
        code="GC-003", name="Lanka Event Hire & Catering (Pvt) Ltd", folder="gc-003-event-hire-catering", co=co, chart=CH,
        blurb="VAT-registered event company: hires out chairs and tables and caters weddings and corporate events. Tests advances with VAT, refundable "
              "deposits, damage charges, rental assets with depreciation, and a cancelled booking.",
        pl=[("Revenue", ["4000", "4400", "4450"], "rev"), ("Cost of sales (food and consumables)", ["5000"], "cos"),
            ("Other income (cancellation fees)", ["4300"], "other"), ("Staff costs", ["6300"], "opex"),
            ("Depreciation and asset write-offs", ["6950", "5150"], "opex")],
        sofp=[("Property, plant and equipment", ["1500", "1510"], "nca"), ("Trade and other receivables", ["1300"], "ca"),
              ("VAT recoverable (input VAT)", ["2300"], "ca"), ("Cash and cash equivalents", ["1000", "1100"], "cash"),
              ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100"], "cl"), ("Customer deposits (refundable)", ["2400"], "cl"),
              ("Customer advances (contract liabilities)", ["2410"], "cl"), ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=[C_REC, C_SUP, C_EMP], investing=[C_PPE], financing=[]),
        noncash=["6950", "5150"],
        profile=[("Name", "Lanka Event Hire & Catering (Pvt) Ltd (fictional)"), ("Legal form", "Private limited company"),
                 ("VAT status", "VAT-registered; hire and catering are standard-rated"),
                 ("Business", "Hire of banquet chairs and tables; wedding and corporate catering"),
                 ("Fixed assets", "Furniture held for hire is property, plant and equipment (LKAS 16 / SLFRS for SMEs s.17), straight line over 4 years, "
                  "depreciation from the month after purchase, no residual value"),
                 ("Period covered", "1 April - 30 June 2026")],
        rules=[SL_COMMON["SL-01"], SL_COMMON["SL-02"], SL_COMMON["SL-03"], SL_COMMON["SL-05"], SL_COMMON["SL-09"],
               ("RE-01", "Hire furniture", "Chairs and tables are fixed assets, not stock. Cost 1,008,000.00, life 48 months, straight line, first charge in "
                "May. Paying the supplier: the cost is an investing cash flow, the VAT part an operating one.", "LKAS 16 / SLFRS for SMEs s.17; LKAS 7", "CA-Q1, Q2"),
               ("RE-02", "Refundable deposit", "A refundable security deposit is a liability (2400), not revenue, and carries no VAT. It can be applied to "
                "the same customer's damage invoice; the rest is refunded. A refund larger than the deposit is refused.", "SLFRS 15 / s.23; VAT Act", "CA-Q3"),
               ("RE-03", "Revenue timing", "Hire and catering revenue is recognised on the event date, when the service is delivered.", "SLFRS 15 / s.23", ""),
               ("RE-04", "Damage charge", "A damage charge billed under the hire contract is treated as further consideration: revenue 4450 + VAT 18 %.",
                "VAT Act (consideration)", "CA-Q4"),
               ("RE-05", "Broken furniture", "Broken chairs are written off at carrying amount (cost less depreciation to date).", "LKAS 16 para 67", ""),
               ("RE-06", "Cancellation", "On cancellation 25 % of the advance is kept (cancellation fee, VAT already declared stays) and 75 % refunded "
                "with its VAT reversed.", "Hire contract; VAT Act time of supply", "CA-Q5")],
        out_of_scope=OUT_COMMON,
        questions=[("CA-Q1", "RE-01", "Input VAT on the furniture (a capital purchase) claimed in full in April. Correct, or must it be spread?", "E02"),
                   ("CA-Q2", "RE-01", "Depreciation starts the month after purchase (none in April). Acceptable policy?", "E14, E19"),
                   ("CA-Q3", "RE-02", "Refundable security deposit: no VAT, held as a liability. Correct?", "E03b, E09a, E09b"),
                   ("CA-Q4", "RE-04", "Damage charge for broken chairs: VAT at 18 % (further consideration) or outside the scope of VAT (compensation)?", "E08a"),
                   ("CA-Q5", "RE-06", "Cancelled booking: VAT on the refunded 75 % reversed, VAT on the kept 25 % left as declared. Correct?", "E16"),
                   ("CA-Q6", "SL-05", "Rice and fresh vegetables bought from a non-registered trader: no input VAT. Correct?", "E04a, E12a")],
        parties=PARTIES,
        workings=[("Depreciation per month = (1,008,000.00 - 10,800.00) / 48", "(1008000-10800)/48", 2077500, "{j:E14:6950}", ""),
                  ("VAT in the wedding advance = ROUND(199,125.00 x rate / (1 + rate), 2)", "ROUND(199125*{r:VAT}/(1+{r:VAT}),2)", 3037500, "-{j:E03a:2200}", ""),
                  ("Deposit refunded = 50,000.00 - damage invoice (3 x 3,600.00 x (1 + rate))", "50000-ROUND(3*3600*(1+{r:VAT}),2)", 3725600, "-{j:E09b:1100}", ""),
                  ("Cancellation: VAT reversed on the refunded 75 % = 9,000.00 x 75 %", "9000*0.75", 675000, "{j:E16:2200}", ""),
                  ("Cancellation fee kept, net of VAT = 50,000.00 x 25 %", "50000*0.25", 1250000, "-{j:E16:4300}", "")],
    )
