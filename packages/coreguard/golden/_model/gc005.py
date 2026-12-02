"""GC-005 Lanka Click & Collect (Pvt) Ltd - webstore + physical store."""
from common import *  # noqa: F401,F403

ECOM = "e-commerce (gateway settlement, courier COD remittance)"
CH = chart("1000", "1100", "1200", "2100", "2200", "2300", "3000", "4000", "4100", "5000", "5100", "6000", "6600", "6800",
           custom=[A("1210", "Payment gateway clearing", "asset"), A("1220", "Courier cash-on-delivery receivable", "asset"),
                   A("4050", "Delivery charges income", "revenue"), A("6450", "Courier and delivery expense", "expense")])
PARTIES = [
    ("WEB-C1", "customer", "N. Silva (web customer, card)", "", "Nugegoda", "Prepaid by card through the payment gateway"),
    ("WEB-C2", "customer", "R. Kumar (web customer, COD)", "", "Jaffna", "Cash on delivery"),
    ("WEB-C3", "customer", "P. Dias (web customer, COD)", "", "Matara", "Refuses the parcel"),
    ("POS", "customer", "Store walk-in customers", "", "", "Card or cash"),
    ("SUP-001", "supplier", "Lanka Gadget Importers (Pvt) Ltd", "999500201", "Colombo 11", "VAT-registered local importer"),
    ("SUP-002", "supplier", "SwiftParcel Couriers (Pvt) Ltd", "999500202", "Colombo 10", "VAT-registered courier; collects COD and remits weekly"),
    ("SUP-003", "supplier", "Meta Platforms Ireland Ltd", "", "Dublin, Ireland", "Non-resident online advertising; no Sri Lankan VAT (B2B)"),
    ("PG", "other", "LankaPay Gateway (fictional payment gateway)", "", "", "Settles card payments T+7 net of 3 % fee"),
]
PRODUCTS = [("PB-10K", "Power bank 10,000 mAh", "each", "Standard-rated", "Cost 3,000; price 4,500"),
            ("EB-01", "Wireless earbuds", "each", "Standard-rated", "Cost 5,000; price 7,500")]
LOCS = [("WH", "Web warehouse, Kelaniya"), ("ST", "Colombo store"), ("TRN", "With courier (in transit)")]


def build():
    b = Biz("GC005", CH)
    co = b.co

    def move(eid, date, items, frm, to, doc, summary, rules=("SL-07",), module=None):
        for p, q in items:
            co.transfer(eid, d(date), p, frm, to, q, doc)
        b.ev(eid, date, "stock_transfer", summary, list(rules), dict(document=doc, fromLocation=frm, toLocation=to,
                                                                       lines=[dict(product=p, qty=str(q)) for p, q in items], operationKey=f"GC005-{eid}-{doc}"),
             outcome="posted (no journal)", module=module)

    b.opening("E01", "2026-04-01", [("1100", "D", c("1,200,000")), ("3000", "C", c("1,200,000"))], "Opening balances: bank 1,200,000; equity")
    b.purchase("E02", "2026-04-02", "BILL-0001", "SUP-001", [dict(desc="Power bank 10,000 mAh", product="PB-10K", qty=100, price=c(3000), location="WH"),
                                                            dict(desc="Wireless earbuds", product="EB-01", qty=60, price=c(5000), location="WH")],
               "Stock bought on credit into the web warehouse + VAT", ["SL-05", "SL-07"], ref="LGI/2201")
    move("E03", "2026-04-04", [("PB-10K", 20), ("EB-01", 15)], "WH", "ST", "TRF-0001", "Transfer 20 power banks and 15 earbuds to the Colombo store")
    gw = "1210"
    b.sale("E04", "2026-04-08", "WEB-1001", "WEB-C1", [dict(desc="Power bank", product="PB-10K", qty=2, price=c(4500), acct="4000", location="WH"),
                                                       dict(desc="Delivery charge", qty=1, price=c(400), acct="4050")],
           "Prepaid web order paid by card through the gateway; invoiced and dispatched the same day (risk passes at dispatch for prepaid orders)",
           ["EC-01", "EC-02", "SL-01"], payment=[(gw, c("11,092"), None)], module=ECOM)
    move("E05a", "2026-04-09", [("EB-01", 1)], "WH", "TRN", "DSP-1002", "COD order WEB-1002 handed to the courier (still our stock)", ["EC-03"])
    b.sale("E05b", "2026-04-10", "WEB-1002", "WEB-C2", [dict(desc="Wireless earbuds", product="EB-01", qty=1, price=c(7500), acct="4000", location="TRN"),
                                                        dict(desc="Delivery charge", qty=1, price=c(400), acct="4050")],
           "COD order delivered and cash collected by the courier: sale recognised on delivery; the courier owes us the cash",
           ["EC-03", "SL-01"], payment=[("1220", c("9,322"), None)], module=ECOM)
    fee = pct(c("11,092"), 300)
    b.journal("E06", "2026-04-15", [("1100", None, "D", c("11,092") - fee, C_REC), ("6600", None, "D", fee), (gw, None, "C", c("11,092"))],
              "Gateway settlement", "Gateway settles WEB-1001 (11,092.00) net of its 3 % fee 332.76 (no VAT on the fee in v1)", ["EC-02"],
              etype="gateway_settlement", module=ECOM)
    # courier remittance net of its delivery invoice
    cfee = 2 * c(350); cvat = vat_on_net(cfee)
    co.doc_lines += [dict(doc="CRI-0401", event="E07", desc="Delivery fee per parcel (WEB-1001, WEB-1002)", qty=2, price=c(350), net=cfee, cat="std")]
    b.jr("E07", "2026-04-17", [("1100", None, "D", c("9,322") - cfee - cvat, C_REC), ("6450", None, "D", cfee), ("2300", None, "D", cvat),
                               ("1220", None, "C", c("9,322"))], "Courier remittance April, net of invoice CRI-0401")
    co.vat("E07", d("2026-04-17"), "input", "CRI-0401", "SUP-002", cfee, cvat, "Input tax on purchases")
    b.ev("E07", "2026-04-17", "courier_remittance", "Courier remits the COD cash 9,322.00 less its April delivery invoice (2 parcels x 350 + VAT)",
         ["EC-03", "SL-05"], dict(document="CRI-0401", party="SUP-002", codCollected=c("9,322"), deductions=[dict(description="Delivery fees", net=cfee, vat=cvat)],
                                  operationKey="GC005-E07"), module=ECOM)
    b.sale("E08", "2026-04-20", "POS-0001", "POS", [dict(desc="Power bank", product="PB-10K", qty=3, price=c(4500), acct="4000", location="ST"),
                                                    dict(desc="Wireless earbuds", product="EB-01", qty=2, price=c(7500), acct="4000", location="ST")],
           "Store sale paid by card", ["SL-01"], payment=[("1200", c("33,630"), None)])
    move("E09a", "2026-04-22", [("PB-10K", 1)], "WH", "TRN", "DSP-1003", "COD order WEB-1003 handed to the courier", ["EC-03"])
    b.reject("E10x", "2026-04-25", "customer_refund", "Refund 12,000.00 to WEB-C1 for WEB-1001 (the order was only 11,092.00)",
             dict(invoice="WEB-1001", amount=c("12,000"), via=gw, operationKey="GC005-E10x"),
             "Refund exceeds the amount paid on WEB-1001. Nothing is posted.", ["EC-04"])
    b.credit_note("E10", "2026-04-25", "CN-0001", "WEB-C1", "WEB-1001", [dict(desc="Power bank returned (unopened)", product="PB-10K", qty=1, price=c(4500),
                                                                             acct="4100", location="WH")],
                  "Customer returns 1 power bank within the 7-day return policy: credit note, refund through the gateway, back into the warehouse "
                  "(delivery charge not refunded)", ["EC-04", "SL-06", "SL-07"], restore_location="WH", refund=(gw, None))
    move("E09b", "2026-04-26", [("PB-10K", 1)], "TRN", "WH", "RTN-1003", "Customer refused WEB-1003; parcel back in the warehouse: no sale was ever recorded",
         ["EC-03"], module=ECOM)
    mdr = pct(c("33,630"), 200)
    b.journal("E11", "2026-04-30", [("1100", None, "D", c("33,630") - mdr, C_REC), ("6600", None, "D", mdr), ("1200", None, "C", c("33,630"))],
              "Card settlement POS-0001", "Store card batch settled net of 2 % merchant fee", ["SL-11"], etype="bank_reconciliation")
    b.close("E12", "2026-04", "2026-05-06", "2026-04-30")
    b.sale("E13", "2026-05-08", "WEB-1004", "WEB-C1", [dict(desc="Wireless earbuds", product="EB-01", qty=1, price=c(7500), acct="4000", location="WH"),
                                                       dict(desc="Power bank", product="PB-10K", qty=2, price=c(4500), acct="4000", location="WH"),
                                                       dict(desc="Delivery charge", qty=1, price=c(400), acct="4050")],
           "Prepaid web order through the gateway", ["EC-01", "EC-02"], payment=[(gw, c("19,942"), None)], module=ECOM)
    fee2 = pct(c("19,942"), 300)
    b.journal("E14", "2026-05-15", [("1100", None, "D", c("19,942") - c("5,310") - fee2, C_REC), ("6600", None, "D", fee2),
                                    (gw, None, "C", c("19,942") - c("5,310"))], "Gateway settlement",
              "Gateway settles WEB-1004 19,942.00 minus the CN-0001 refund 5,310.00 minus its 3 % fee on the charge (598.26)", ["EC-02"],
              etype="gateway_settlement", module=ECOM)
    b.purchase("E15", "2026-05-20", "BILL-0002", "SUP-002", [dict(desc="Delivery fee WEB-1004", qty=1, price=c(350), acct="6450"),
                                                            dict(desc="Return-to-sender fee WEB-1003", qty=1, price=c(350), acct="6450")],
               "Courier invoice for May on credit (no COD cash to net it against)", ["SL-05"], ref="SP/0526")
    b.pay("E16", "2026-05-25", "PAY-0001", "SUP-001", "1100", c("400,000"), [("BILL-0001", c("400,000"))], "Part payment to SUP-001", ["BR-1"])
    b.sale("E17", "2026-06-10", "POS-0002", "POS", [dict(desc="Wireless earbuds", product="EB-01", qty=2, price=c(7500), acct="4000", location="ST")],
           "Store sale paid in cash", ["SL-01"], payment=[("1000", c("17,700"), C_REC)])
    b.purchase("E18", "2026-06-15", "CPUR-0001", "SUP-003", [dict(desc="Facebook / Instagram ads, June", qty=1, price=c("25,000"), cat="outside", acct="6000")],
               "Online ads from a non-resident platform charged to the company card (settled from bank): no Sri Lankan VAT", ["EC-05"], payment=("1100", C_EXP))
    val, used = co.issue("E19", d("2026-06-28"), "EB-01", "ST", 1, "adjustment", "ADJ-0001")
    b.journal("E19", "2026-06-28", [("6800", None, "D", val), ("5100", None, "C", val)], "ADJ-0001 earbuds missing at count",
              "Store stock count: 1 pair of earbuds missing, written off at FIFO cost", ["SL-08"], etype="stock_adjustment")
    b.pay("E20", "2026-06-28", "PAY-0002", "SUP-002", "1100", c("826"), [("BILL-0002", c("826"))], "Pay the courier's May invoice", ["BR-1"])
    return co


def spec():
    co = build()
    return base_spec(
        code="GC-005", name="Lanka Click & Collect (Pvt) Ltd", folder="gc-005-ecommerce-store", co=co, chart=CH,
        blurb="VAT-registered gadget seller with a webstore (card through a payment gateway, or cash on delivery by courier) and a Colombo store.",
        rates=[VAT_RATE, ("PG", "Payment gateway fee", 0.03, "0.00%", "Gateway agreement (fictional); charged on each card payment, not refunded on refunds"),
               ("MDR", "Store card merchant fee", 0.02, "0.00%", "Bank merchant agreement (fictional)"),
               ("COURIER", "Courier fee per parcel (LKR)", 350, "#,##0.00", "Courier agreement (fictional); same fee for a returned parcel")],
        pl=[("Revenue", ["4000", "4100", "4050"], "rev"), ("Cost of sales", ["5000"], "cos"),
            ("Selling and distribution expenses", ["6000", "6450"], "opex"), ("Payment and bank charges", ["6600"], "opex"),
            ("Stock losses", ["6800"], "opex")],
        sofp=[("Inventories", ["5100"], "ca"), ("Trade and other receivables", ["1200", "1210", "1220"], "ca"),
              ("VAT recoverable (input VAT)", ["2300"], "ca"), ("Cash and cash equivalents", ["1000", "1100"], "cash"),
              ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100"], "cl"), ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=[C_REC, C_SUP, C_EXP], investing=[], financing=[]),
        profile=[("Name", "Lanka Click & Collect (Pvt) Ltd (fictional)"), ("Business", "Webstore + Colombo store selling gadgets"),
                 ("VAT status", "VAT-registered"), ("Locations", "WH web warehouse, ST store, TRN parcels with the courier"),
                 ("Period covered", "1 April - 30 June 2026")],
        rules=[SL_COMMON["SL-01"], SL_COMMON["SL-02"], SL_COMMON["SL-05"], SL_COMMON["SL-06"], SL_COMMON["SL-07"], SL_COMMON["SL-08"], SL_COMMON["SL-11"],
               ("EC-01", "Prepaid web orders", "Invoiced and recognised when dispatched (payment taken at the same time; store terms pass risk at dispatch).",
                "SLFRS 15 / s.23", "CA-Q1"),
               ("EC-02", "Payment gateway", "Card money sits in 'Payment gateway clearing' until the gateway settles net of its 3 % fee. Refunds through "
                "the gateway reduce the next settlement. The fee is not refunded.", "Gateway agreement", "CA-Q2"),
               ("EC-03", "Cash on delivery", "A COD parcel is still our stock while with the courier; the sale is recognised on delivery, and the courier "
                "owes us the cash. A refused parcel is never a sale. The courier remits the cash less its VAT invoice.", "SLFRS 15 / s.23", "CA-Q1"),
               ("EC-04", "Returns", "Returns within the 7-day policy: credit note, refund to the original payment method, goods back at issue cost; "
                "a refund above the amount paid is refused.", "Store policy; Consumer Affairs Authority Act", ""),
               ("EC-05", "Foreign digital services", "Ads bought from a non-resident platform: no Sri Lankan VAT for a VAT-registered buyer (B2B "
                "carve-out from 1 July 2026; not in scope before that).", "VAT (Amendment) Act No. 14 of 2026", "CA-Q3")],
        out_of_scope=OUT_COMMON,
        questions=[("CA-Q1", "EC-01 / EC-03", "Prepaid orders recognised at dispatch but COD orders at delivery. Acceptable, or should both be at delivery?", "E04, E05b, E13"),
                   ("CA-Q2", "EC-02", "Payment gateway fee treated as having no VAT. Correct for a local gateway?", "E06, E14"),
                   ("CA-Q3", "EC-05", "Ads from Meta (non-resident): no VAT and no withholding tax. Correct for June 2026?", "E18"),
                   ("CA-Q4", "EC-04", "Delivery charge not refunded when goods are returned: no VAT adjustment on it. Correct?", "E10")],
        parties=PARTIES, products=PRODUCTS, locations=LOCS,
        gaps=[dict(events=["E04", "E05b", "E06", "E07", "E09b", "E13", "E14"],
                   gap="BookOne's commerce module creates gateway clearing accounts, but gateway settlement net of fees, courier COD remittance and "
                       "in-transit stock are not confirmed in the code reviewed. Check during replay.", waiver="raise only if the replay differs")],
        workings=[("Gateway fee on WEB-1001 = 3 % x 11,092.00", "ROUND({r:PG}*11092,2)", 33276, "{j:E06:6600}", ""),
                  ("Gateway settlement 15 May = 19,942.00 - 5,310.00 - 3 % x 19,942.00", "19942-5310-ROUND({r:PG}*19942,2)", 1403374, "{j:E14:1100}", ""),
                  ("Courier remittance 17 April = 9,322.00 - 2 x 350 x (1 + VAT)", "9322-ROUND(2*{r:COURIER}*(1+{r:VAT}),2)", 849600, "{j:E07:1100}", ""),
                  ("Store card fee April = 2 % x 33,630.00", "ROUND({r:MDR}*33630,2)", 67260, "{j:E11:6600}", "")],
    )
