"""GC-010 Gampaha Hardware & Building Supplies (Pvt) Ltd - units of measure, discounts, post-dated and dishonoured cheques."""
from common import *  # noqa: F401,F403
from model import Doc

CH = chart("1000", "1100", "1300", "2100", "2200", "2300", "3000", "4000", "4300", "5000", "5100", "6600", "6800",
           custom=[A("4050", "Delivery charges income", "revenue"), A("4060", "Discounts allowed", "revenue", "debit"),
                   A("6810", "Inventory write-down", "expense")])
PARTIES = [
    ("CUS-001", "customer", "Gamage Constructions (Pvt) Ltd", "999010101", "No. 40, Kandy Road, Gampaha", "VAT-registered contractor; 30 days; pays by cheque"),
    ("WALK", "customer", "Walk-in customers", "", "", "Cash"),
    ("SUP-001", "supplier", "Lanka Cement Distributors (Pvt) Ltd", "999010201", "Peliyagoda", "Cement in 50 kg bags"),
    ("SUP-002", "supplier", "Lanka Steel Mills (Pvt) Ltd", "999010202", "Athurugiriya", "Sells steel by the tonne"),
    ("SUP-003", "supplier", "Colour Coat Paints (Pvt) Ltd", "999010203", "Ekala", "Paint in 4 L tins"),
    ("SUP-004", "supplier", "Lanka Tiles (Pvt) Ltd", "999010204", "Horana", "Floor tiles by the box"),
]
PRODUCTS = [("CEM-50", "Cement 50 kg bag", "bag", "Standard-rated", "Price 2,450; 5 % volume discount from 100 bags"),
            ("STL-10", "Steel rod 10 mm", "kg", "Standard-rated", "Bought per tonne (1 t = 1,000 kg), sold per kg at 330"),
            ("PNT-4L", "Emulsion paint 4 L", "tin", "Standard-rated", "Price 5,200"),
            ("TIL-60", "Floor tiles 60 x 60 cm", "box", "Standard-rated", "Cost 500 a box")]


def build():
    b = Biz("GC010", CH)
    co = b.co
    b.opening("E01", "2026-04-01", [("1100", "D", c("2,000,000")), ("1000", "D", c("50,000")), ("3000", "C", c("2,050,000"))],
              "Opening balances: bank 2,000,000; cash 50,000; equity")
    b.purchase("E02", "2026-04-02", "BILL-0001", "SUP-001", [dict(desc="Cement 50 kg", product="CEM-50", qty=500, price=c(2100), location="YARD")],
               "500 bags of cement at 2,100.00 on credit + VAT", ["SL-05", "SL-07"], ref="LCD/3301")
    b.purchase("E03", "2026-04-03", "BILL-0002", "SUP-002", [dict(desc="Steel rod 10 mm: 2 t at 280,000.00 a tonne = 2,000 kg at 280.00", product="STL-10", qty=2000,
                                                                 price=c(280), location="YARD")],
               "2 tonnes of steel bought per tonne, stocked in kg (unit conversion 1 t = 1,000 kg)", ["HW-01", "SL-05"], ref="LSM/0912")
    co.events[-1]["inputs"]["lines"][0].update(purchaseQty="2", purchaseUnit="t", purchaseUnitPrice=c("280,000"), stockQty="2000", stockUnit="kg")
    b.purchase("E04", "2026-04-04", "BILL-0003", "SUP-003", [dict(desc="Emulsion paint 4 L", product="PNT-4L", qty=100, price=c(4200), location="YARD")],
               "100 tins of paint on credit + VAT", ["SL-05"], ref="CCP/7720")
    b.sale("E05", "2026-04-10", "INV-0001", "CUS-001", [dict(desc="Cement 50 kg (list price)", product="CEM-50", qty=200, price=c(2450), acct="4000", location="YARD"),
                                                        dict(desc="Volume discount 5 % on cement", qty=1, price=-c("24,500"), acct="4000"),
                                                        dict(desc="Steel rod 10 mm (per kg)", product="STL-10", qty=800, price=c(330), acct="4000", location="YARD"),
                                                        dict(desc="Delivery to site", qty=1, price=c("3,500"), acct="4050")],
           "Credit tax invoice to the contractor: 200 bags cement less 5 % volume discount, 800 kg steel, delivery; VAT on the discounted total",
           ["HW-02", "SL-01", "SL-02"])
    b.sale("E06", "2026-04-15", "CS-0001", "WALK", [dict(desc="Cement 50 kg", product="CEM-50", qty=10, price=c(2450), acct="4000", location="YARD"),
                                                    dict(desc="Emulsion paint 4 L", product="PNT-4L", qty=2, price=c(5200), acct="4000", location="YARD")],
           "Walk-in cash sale", ["SL-01"], payment=[("1000", c("41,182"), C_REC)])
    b.ev("E07", "2026-04-20", "pdc_received", "CUS-001 hands over post-dated cheque No. 456789 dated 10 May for 864,940.00 (INV-0001). Recorded in the "
         "PDC register only: no journal until the cheque date", ["HW-03"],
         dict(party="CUS-001", chequeNo="456789", bank="People's Bank Gampaha", chequeDate="2026-05-10", amount=c("864,940"), forDocument="INV-0001",
              operationKey="GC010-E07"), outcome="posted (no journal)")
    v, _ = co.issue("E08", d("2026-04-28"), "CEM-50", "YARD", 5, "adjustment", "ADJ-0001")
    b.journal("E08", "2026-04-28", [("6800", None, "D", v), ("5100", None, "C", v)], "ADJ-0001 cement hardened",
              "5 bags of cement hardened by moisture, written off at FIFO cost", ["SL-08"], etype="stock_adjustment")
    b.close("E09", "2026-04", "2026-05-05", "2026-04-30")
    b.purchase("E10", "2026-05-06", "BILL-0004", "SUP-001", [dict(desc="Cement 50 kg", product="CEM-50", qty=300, price=c(2150), location="YARD")],
               "300 more bags of cement at 2,150.00 (price up) on credit + VAT", ["SL-05", "SL-07"], ref="LCD/3388")
    b.receipt("E11", "2026-05-10", "RCPT-0001", "CUS-001", "1100", c("864,940"), [("INV-0001", c("864,940"))],
              "Cheque date reached: PDC 456789 deposited, receipt recorded and allocated to INV-0001", ["HW-03"])
    b.jr("E12", "2026-05-13", [("1300", "CUS-001", "D", c("864,940")), ("1100", None, "C", c("864,940"), C_REC)], "Cheque 456789 dishonoured")
    co.add_doc(Doc("CHQ-RTN-0001", "debit_charge", "AR", "CUS-001", d("2026-05-13"), total=c("864,940"), event="E12", linked="RCPT-0001"))
    b.ev("E12", "2026-05-13", "cheque_dishonoured", "Bank returns cheque 456789 (insufficient funds): the receipt is reversed, so the customer owes "
         "864,940.00 again (shown as returned-cheque item CHQ-RTN-0001; INV-0001 itself stays settled by RCPT-0001)", ["HW-03"],
         dict(receipt="RCPT-0001", chequeNo="456789", reason="Insufficient funds", operationKey="GC010-E12"))
    b.journal("E13a", "2026-05-13", [("6600", None, "D", c("750")), ("1100", None, "C", c("750"), C_EXP)], "Bank charge for returned cheque",
              "Bank debits 750.00 for the returned cheque", ["HW-03", "SL-11"], etype="bank_charge")
    b.jr("E13b", "2026-05-13", [("1300", "CUS-001", "D", c("750")), ("4300", None, "C", c("750"))], "Recharge returned-cheque fee")
    co.add_doc(Doc("DN-C-0001", "debit_charge", "AR", "CUS-001", d("2026-05-13"), total=c("750"), event="E13b"))
    b.ev("E13b", "2026-05-13", "customer_debit_note", "Recharge the 750.00 bank fee to the customer (recovery of a bank charge: no VAT in v1)",
         ["HW-03"], dict(document="DN-C-0001", party="CUS-001", amount=c("750"), operationKey="GC010-E13b"))
    b.reject("E14x", "2026-05-20", "sales_invoice", "Invoice 1,500 kg of steel to CUS-001 (only 1,200 kg in stock)",
             dict(party="CUS-001", lines=[dict(product="STL-10", qty="1500", unitPrice=c(330))], operationKey="GC010-E14x"),
             "Not enough stock of STL-10 (1,200 kg). Nothing is posted.", ["HW-01"])
    b.pay("E15", "2026-05-20", "PAY-0001", "SUP-001", "1100", c("1,239,000"), [("BILL-0001", c("1,239,000"))], "Pay SUP-001 for BILL-0001", ["BR-1"])
    b.receipt("E16", "2026-05-25", "RCPT-0002", "CUS-001", "1100", c("865,690"), [("CHQ-RTN-0001", c("864,940")), ("DN-C-0001", c("750"))],
              "Customer pays the returned cheque amount and the bank fee by bank transfer", ["HW-03", "BR-1"])
    b.sale("E17", "2026-06-05", "INV-0002", "CUS-001", [dict(desc="Steel rod 10 mm (per kg)", product="STL-10", qty=1000, price=c(330), acct="4000", location="YARD"),
                                                        dict(desc="Emulsion paint 4 L", product="PNT-4L", qty=20, price=c(5200), acct="4000", location="YARD")],
           "Credit invoice to the contractor; 2 % discount offered if paid within 7 days", ["SL-01", "HW-04"])
    cn = b.credit_note("E18a", "2026-06-11", "CN-0001", "CUS-001", "INV-0002", [dict(desc="Settlement discount 2 % on 434,000.00", qty=1, price=c("8,680"), acct="4060")],
                       "Customer pays within 7 days and takes the 2 % settlement discount: credit note reduces net and VAT", ["HW-04", "SL-06"])
    co.allocate("E18a", d("2026-06-11"), "CN-0001", "INV-0002", cn["total"], "GC010-E18a-CN")
    b.receipt("E18b", "2026-06-11", "RCPT-0003", "CUS-001", "1100", c("512,120") - cn["total"], [("INV-0002", c("512,120") - cn["total"])],
              "Receipt of the discounted balance", ["BR-1"])
    b.sale("E19", "2026-06-20", "CS-0002", "WALK", [dict(desc="Cement 50 kg", product="CEM-50", qty=300, price=c(2450), acct="4000", location="YARD")],
           "Walk-in cash sale of 300 bags (FIFO: last 285 at 2,100 + 15 at 2,150)", ["SL-07"], payment=[("1000", c("867,300"), C_REC)])
    b.transfer("E20", "2026-06-22", "1000", "1100", c("850,000"), "Bank the cash takings 850,000.00")
    b.pay("E21", "2026-06-25", "PAY-0002", "SUP-002", "1100", c("400,000"), [("BILL-0002", c("400,000"))], "Part payment to the steel supplier", ["BR-1"])
    # Stocktake (owner's example in the stocktake brief, 9 December 2026): 100 boxes at 500.00; the count finds 92 good and 5 damaged.
    b.purchase("E22", "2026-06-26", "BILL-0005", "SUP-004", [dict(desc="Floor tiles 60 x 60 cm", product="TIL-60", qty=100, price=c(500), location="YARD")],
               "100 boxes of floor tiles at 500.00 on credit + VAT", ["SL-05"], ref="LT/5501")
    dte = d("2026-06-29")
    short, _ = co.issue("E23", dte, "TIL-60", "YARD", 3, "stocktake_shortage", "ADJ-0002")
    co.transfer("E23", dte, "TIL-60", "YARD", "YARD · Damaged", 5, "TRF-0001")
    cost5, _ = co.issue("E23", dte, "TIL-60", "YARD · Damaged", 5, "write_down", "WDN-0001")
    co.receive("E23", dte, "TIL-60", "YARD · Damaged", 5, c(200), "WDN-0001")
    wd = cost5 - 5 * c(200)
    b.journal("E23", "2026-06-29", [("6800", None, "D", short), ("5100", None, "C", short), ("6810", None, "D", wd), ("5100", None, "C", wd)],
              "STK stocktake of floor tiles", "Stocktake of floor tiles at the yard: expected 100, counted 92 good and 5 damaged. 3 short written off at FIFO "
              "cost; the 5 damaged moved to quarantine and written down to their net realisable value of 200.00 a box", ["SL-08", "ST-01"], etype="stocktake",
              inputs=dict(location="YARD", countType="selected", lines=[dict(product="TIL-60", good="92", damaged="5", nrvUnit=c(200))],
                          accounts=dict(shortage="6800", surplus="6800", writeDown="6810"), operationKey="GC010-E23"))
    return co


def spec():
    co = build()
    return base_spec(
        code="GC-010", name="Gampaha Hardware & Building Supplies (Pvt) Ltd", folder="gc-010-hardware-store", co=co, chart=CH,
        blurb="VAT-registered hardware store: steel bought per tonne and sold per kg, volume and settlement discounts, a contractor paying by "
              "post-dated cheque that bounces, damaged cement, a stocktake with missing and damaged tiles.",
        pl=[("Revenue", ["4000", "4050", "4060"], "rev"), ("Cost of sales", ["5000"], "cos"),
            ("Other income (charges recovered)", ["4300"], "other"), ("Bank charges", ["6600"], "opex"), ("Stock losses and write-downs", ["6800", "6810"], "opex")],
        sofp=[("Inventories", ["5100"], "ca"), ("Trade and other receivables", ["1300"], "ca"), ("VAT recoverable (input VAT)", ["2300"], "ca"),
              ("Cash and cash equivalents", ["1000", "1100"], "cash"), ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100"], "cl"), ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=[C_REC, C_SUP, C_EXP], investing=[], financing=[]),
        profile=[("Name", "Gampaha Hardware & Building Supplies (Pvt) Ltd (fictional)"), ("Business", "Hardware and building materials, Gampaha"),
                 ("VAT status", "VAT-registered"), ("Period covered", "1 April - 30 June 2026")],
        rules=[SL_COMMON["SL-01"], SL_COMMON["SL-02"], SL_COMMON["SL-05"], SL_COMMON["SL-06"], SL_COMMON["SL-07"], SL_COMMON["SL-08"], SL_COMMON["SL-11"],
               ("HW-01", "Units of measure", "Steel is bought per tonne and stocked/sold per kg (1 t = 1,000 kg); cost per kg = price per tonne / 1,000. "
                "Selling more than is in stock is refused.", "LKAS 2", ""),
               ("ST-01", "Stocktake", "A count compares the shelf with the books at the cut-off. Missing goods are written off at FIFO cost; damaged goods "
                "stay owned, move to a quarantine place and are written down to net realisable value (cost less value) through an expense account.",
                "LKAS 2.9, 2.28-2.34", "CA-Q5"),
               ("HW-02", "Volume discount", "A discount shown on the invoice reduces the taxable value; VAT is on the discounted total.", "VAT Act (value of supply)", ""),
               ("HW-03", "Cheques", "A post-dated cheque is only noted in the PDC register until its date; then it is banked and the receipt recorded. A "
                "dishonoured cheque reverses the receipt; the bank fee is recharged to the customer.", "Bills of Exchange Ordinance; practice", "CA-Q1, Q2"),
               ("HW-04", "Settlement discount", "A prompt-payment discount taken by the customer is given by credit note, reducing net and VAT.", "VAT Act", "CA-Q3")],
        out_of_scope=OUT_COMMON,
        questions=[("CA-Q1", "HW-03", "Post-dated cheque not recorded until its date (register only). Correct practice?", "E07, E11"),
                   ("CA-Q2", "HW-03", "Returned-cheque bank fee recharged to the customer without VAT (recovery of a disbursement). Correct?", "E13b"),
                   ("CA-Q3", "HW-04", "Settlement discount reduces output VAT by credit note in June. Correct?", "E18a"),
                   ("CA-Q5", "ST-01", "Write-down of damaged tiles charged to a separate expense (6810) and credited directly to inventory (no allowance account). Correct?", "E23"),
                   ("CA-Q4", "HW-03", "Aging of the returned cheque starts from the dishonour date (13 May), not the original invoice date. Which do you prefer?", "AR & AP")],
        parties=PARTIES, products=PRODUCTS, locations=[("YARD", "Store and yard")],
        # Cheque management was built in v2.48.0: E07, E11, E12 and E13b no longer wait for a module.
        gaps=[],
        workings=[("INV-0001 net = 200 x 2,450 x 95 % + 800 x 330 + 3,500", "200*2450*0.95+800*330+3500", 73300000, None, ""),
                  ("INV-0001 VAT = 18 % x 733,000", "{r:VAT}*733000", 13194000, "-{j:E05:2200}", ""),
                  ("Steel cost per kg = 280,000 / 1,000", "280000/1000", 28000, None, ""),
                  ("Settlement discount VAT = 18 % x 2 % x 434,000", "{r:VAT}*0.02*434000", 156240, "{j:E18a:2200}", ""),
                  ("CS-0002 cost (FIFO) = 285 x 2,100 + 15 x 2,150", "285*2100+15*2150", 63075000, "{j:E19:5000}", ""),
                  ("Stocktake shortage = 3 x 500", "3*500", 150000, "{j:E23:6800}", ""),
                  ("Write-down = 5 x (500 - 200)", "5*(500-200)", 150000, "{j:E23:6810}", "")],
    )
