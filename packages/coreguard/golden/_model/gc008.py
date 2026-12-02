"""GC-008 Serendib Apparel Exports (Pvt) Ltd - garment exporter using a CMT subcontractor."""
from common import *  # noqa: F401,F403

MFG = "manufacturing / job costing (WIP, subcontract)"
FX = "foreign currency (USD invoices and payables, revaluation)"
CH = chart("1100", "1300", "2100", "2200", "2300", "3000", "4000", "5000", "6600",
           custom=[A("1305", "Receivables - exchange revaluation", "asset"), A("4600", "Exchange gains and losses", "revenue"),
                   A("5110", "Raw materials (fabric and trims)", "asset"), A("5120", "Work in progress", "asset"), A("5130", "Finished goods", "asset")])
PARTIES = [
    ("CUS-001", "customer", "Albion Fashion Retail Ltd", "", "Manchester, United Kingdom", "Foreign buyer; FOB Colombo; pays in USD"),
    ("SUP-001", "supplier", "Jiangsu Textile Co. Ltd", "", "Nantong, China", "Foreign fabric supplier; invoices in USD"),
    ("SUP-002", "supplier", "Lanka Trims (Pvt) Ltd", "999800202", "Ekala", "VAT-registered; buttons, labels, thread"),
    ("SUP-003", "supplier", "Negombo Stitch Works (Pvt) Ltd", "999800203", "Negombo", "VAT-registered CMT (cut-make-trim) subcontractor"),
    ("SUP-004", "supplier", "Swift Clearing & Forwarding (Pvt) Ltd", "999800204", "Colombo 1", "VAT-registered customs broker"),
    ("CUSTOMS", "other", "Sri Lanka Customs", "", "Colombo", "Collects VAT on imports"),
]
PRODUCTS = [("FAB-OX", "Oxford shirting fabric", "metre", "Imported, VAT at Customs", "Raw material"),
            ("TRIM-KIT", "Trims kit per shirt", "kit", "Standard-rated", "Raw material"),
            ("FG-SHIRT", "Men's oxford shirt", "each", "Zero-rated when exported", "Finished good"),
            ("JOB-0001", "Work in progress for order PO-UK-77", "job", "-", "Account 5120")]
LOCS = [("RMS", "Raw material store"), ("CMT", "At the CMT subcontractor (WIP)"), ("FGS", "Finished goods / export warehouse")]
RATES = [VAT_RATE,
         ("FX0405", "USD/LKR 5 Apr (fabric invoice)", 300.00, "0.00", "Fictional rates for the test; use CBSL rates in real books"),
         ("FX0425", "USD/LKR 25 Apr (pay fabric supplier)", 301.00, "0.00", "Fictional"),
         ("FX0520", "USD/LKR 20 May (export invoice)", 302.00, "0.00", "Fictional"),
         ("FX0531", "USD/LKR 31 May (revaluation)", 303.00, "0.00", "Fictional"),
         ("FX0625", "USD/LKR 25 Jun (export proceeds received)", 299.00, "0.00", "Fictional")]


def build():
    b = Biz("GC008", CH)
    co = b.co
    b.opening("E01", "2026-04-01", [("1100", "D", c("6,000,000")), ("3000", "C", c("6,000,000"))], "Opening balances: bank 6,000,000; equity")
    b.purchase("E02", "2026-04-05", "BILL-0001", "SUP-001", [dict(desc="Oxford fabric 5,000 m x USD 2.00 at 300.00 (CIF)", product="FAB-OX", qty=5000, price=c(600),
                                                            cat="outside", location="RMS", inv_acct="5110")],
               "Import 5,000 m of fabric, USD 10,000.00 CIF, on credit from a foreign supplier (no VAT on the supplier's invoice)", ["GA-01", "GA-02"],
               ref="JT-2026-118", module=FX)
    cif = c("3,000,000"); ivat = vat_on_net(cif)
    co.doc_lines.append(dict(doc="CUSDEC-0001", event="E03", desc="Import VAT on CIF value of fabric (customs duty nil)", qty=1, price=cif, net=cif, cat="std"))
    b.jr("E03", "2026-04-08", [("2300", None, "D", ivat), ("1100", None, "C", ivat, C_TAX)], "Import VAT paid to Sri Lanka Customs, CUSDEC-0001")
    co.vat("E03", d("2026-04-08"), "input", "CUSDEC-0001", "CUSTOMS", cif, ivat, "Input tax on imports")
    b.ev("E03", "2026-04-08", "import_vat", "Clear the fabric at Customs: VAT 18 % on the CIF value (fabric imports taxable from 1 April 2026; customs duty assumed nil "
         "under the export scheme), paid from bank and claimable", ["GA-02", "SL-05"],
         dict(document="CUSDEC-0001", cifValue=cif, dutyRateBp=0, vatRateBp=1800, operationKey="GC008-E03"), computed=dict(vat=ivat))
    # customs broker fee capitalised into the fabric layer
    fee = c("25,000"); fvat = vat_on_net(fee)
    layer = next(l for l in co.layers if l.product == "FAB-OX")
    layer.unit_cost += fee // layer.qty
    co.stock_moves.append(dict(event="E04", date=d("2026-04-08"), product="FAB-OX", location="RMS", layer=layer.layer_id, qty=0, unit_cost=layer.unit_cost,
                               value=fee, kind="landed_cost", doc="CPUR-0001", account="5110", value_fixed=True))
    co.doc_lines.append(dict(doc="CPUR-0001", event="E04", desc="Customs clearing and forwarding fee", qty=1, price=fee, net=fee, cat="std"))
    b.jr("E04", "2026-04-08", [("5110", None, "D", fee), ("2300", None, "D", fvat), ("1100", None, "C", fee + fvat, C_SUP)], "Broker fee CPUR-0001")
    co.vat("E04", d("2026-04-08"), "input", "CPUR-0001", "SUP-004", fee, fvat, "Input tax on purchases")
    b.ev("E04", "2026-04-08", "landed_cost", "Customs broker's fee 25,000.00 + VAT paid from bank; the fee is added to the fabric cost (600.00 -> 605.00 a metre)",
         ["SL-07"], dict(document="CPUR-0001", party="SUP-004", amount=fee, allocateTo="FAB-OX", operationKey="GC008-E04"))
    b.purchase("E05", "2026-04-10", "BILL-0002", "SUP-002", [dict(desc="Trims kit per shirt", product="TRIM-KIT", qty=2000, price=c(200), location="RMS", inv_acct="5110")],
               "2,000 trims kits on credit + VAT", ["SL-05"], ref="LT/7781")
    # issue to job
    tot = 0
    for p, q in (("FAB-OX", 4000), ("TRIM-KIT", 2000)):
        v, used = co.issue("E06", d("2026-04-15"), p, "RMS", q, "issue_to_job", "JOB-0001")
        for m in co.stock_moves[-len(used):]:
            m["account"] = "5110"
        tot += v
    co.receive("E06", d("2026-04-15"), "JOB-0001", "CMT", 1, tot, "JOB-0001")
    co.stock_moves[-1].update(account="5120", kind="materials_to_wip")
    b.jr("E06", "2026-04-15", [("5120", None, "D", tot), ("5110", None, "C", tot)], "JOB-0001 materials to CMT")
    b.ev("E06", "2026-04-15", "production_issue", "Job JOB-0001 (2,000 shirts for PO-UK-77): send 4,000 m fabric (2 m a shirt) and 2,000 trims kits to the CMT "
         "subcontractor; our stock until finished", ["GA-03"], dict(job="JOB-0001", lines=[dict(product="FAB-OX", qty="4000"), dict(product="TRIM-KIT", qty="2000")],
                                                                 operationKey="GC008-E06"), computed=dict(total=tot), module=MFG)
    b.reject("E06x", "2026-04-16", "production_issue", "Issue another 2,000 m of fabric to a new job JOB-0002 (only 1,000 m left)",
             dict(job="JOB-0002", lines=[dict(product="FAB-OX", qty="2000")], operationKey="GC008-E06x"),
             "Not enough fabric in stock (1,000 m). Nothing is posted.", ["GA-03"], module=MFG)
    b.pay("E07", "2026-04-25", "PAY-0001", "SUP-001", "1100", c("3,010,000"), [("BILL-0001", c("3,000,000"))],
          "Pay the fabric supplier USD 10,000.00 at 301.00 = 3,010,000.00: realised exchange loss 10,000.00", ["GA-01"],
          other_lines=[("4600", None, "D", c("10,000"))], module=FX, extra=dict(currency="USD", foreignAmount=1000000, rate="301.00"))
    b.journal("E08", "2026-04-25", [("6600", None, "D", c("2,500")), ("1100", None, "C", c("2,500"), C_EXP)], "TT charges",
              "Bank charges for the outward telegraphic transfer", ["SL-11"], etype="bank_charge")
    b.close("E09", "2026-04", "2026-05-05", "2026-04-30")
    b.purchase("E10", "2026-05-10", "BILL-0003", "SUP-003", [dict(desc="CMT charge 2,000 shirts x 450.00", qty=2000, price=c(450), acct="5120")],
               "CMT subcontractor's invoice for sewing the 2,000 shirts, on credit + VAT; charged to the job", ["GA-03", "SL-05"], ref="NSW/266", module=MFG)
    lay = next(l for l in co.layers if l.product == "JOB-0001")
    lay.unit_cost += c("900,000")
    co.stock_moves.append(dict(event="E10", date=d("2026-05-10"), product="JOB-0001", location="CMT", layer=lay.layer_id, qty=0, unit_cost=lay.unit_cost,
                               value=c("900,000"), kind="subcontract_to_wip", doc="BILL-0003", account="5120", value_fixed=True))
    job_cost = lay.unit_cost
    unit = job_cost // 2000
    assert unit * 2000 == job_cost
    co.issue("E11", d("2026-05-15"), "JOB-0001", "CMT", 1, "job_completed", "JOB-0001")
    co.stock_moves[-1]["account"] = "5120"
    co.receive("E11", d("2026-05-15"), "FG-SHIRT", "FGS", 2000, unit, "JOB-0001")
    co.stock_moves[-1]["account"] = "5130"
    b.journal("E11", "2026-05-15", [("5130", None, "D", job_cost), ("5120", None, "C", job_cost)], "JOB-0001 finished",
              "2,000 shirts received back finished: job cost (2,420,000 + 400,000 + 900,000) / 2,000 = 1,860.00 a shirt", ["GA-03"],
              etype="production_completion", module=MFG)
    b.sale("E12", "2026-05-20", "INV-0001", "CUS-001", [dict(desc="Men's oxford shirt, FOB Colombo, USD 7.00 at 302.00", product="FG-SHIRT", qty=2000,
                                                             price=c("2,114"), acct="4000", cat="zero", location="FGS", inv_acct="5130")],
           "Export 2,000 shirts to the UK buyer, USD 14,000.00 at 302.00, zero-rated (export of goods)", ["GA-04", "GA-01"], terms=60, module=FX,
           extra_inputs=dict(currency="USD", foreignAmount=1400000, rate="302.00", incoterm="FOB Colombo"))
    reval = 14000 * c(303) - 14000 * c(302)
    b.journal("E13", "2026-05-31", [("1305", None, "D", reval), ("4600", None, "C", reval)], "Revalue INV-0001 at 303.00",
              "Month end: open USD 14,000.00 receivable revalued at 303.00: unrealised gain 14,000.00 (reversed 1 June)", ["GA-01"],
              etype="fx_revaluation", module=FX)
    b.journal("E14", "2026-06-01", [("4600", None, "D", reval), ("1305", None, "C", reval)], "Reverse revaluation", "Reverse the 31 May revaluation",
              ["GA-01"], etype="fx_revaluation_reversal", module=FX)
    b.pay("E15", "2026-06-05", "PAY-0002", "SUP-002", "1100", c("472,000"), [("BILL-0002", c("472,000"))], "Pay the trims supplier", ["BR-1"])
    b.receipt("E16", "2026-06-25", "RCPT-0001", "CUS-001", "1100", c("4,186,000"), [("INV-0001", c("4,228,000"))],
              "Export proceeds USD 14,000.00 received at 299.00 = 4,186,000.00: realised exchange loss 42,000.00 against the invoice rate", ["GA-01"],
              other_lines=[("4600", None, "D", c("42,000"))], module=FX, extra=dict(currency="USD", foreignAmount=1400000, rate="299.00"))
    b.journal("E17", "2026-06-25", [("6600", None, "D", c("3,000")), ("1100", None, "C", c("3,000"), C_EXP)], "Inward remittance charges",
              "Bank charges on the inward remittance", ["SL-11"], etype="bank_charge")
    b.pay("E18", "2026-06-30", "PAY-0003", "SUP-003", "1100", c("500,000"), [("BILL-0003", c("500,000"))], "Part payment to the CMT subcontractor", ["BR-1"])
    return co


def spec():
    co = build()
    return base_spec(
        code="GC-008", name="Serendib Apparel Exports (Pvt) Ltd", folder="gc-008-garment-exporter", co=co, chart=CH,
        blurb="VAT-registered garment exporter: imports fabric in USD (VAT paid at Customs), buys trims locally, uses a CMT subcontractor, exports "
              "shirts FOB in USD (zero-rated) and ends the quarter with a VAT refund position (SVAT ended 1 October 2025).",
        rates=RATES, inventory_accounts=["5110", "5120", "5130"],
        pl=[("Revenue (export sales)", ["4000"], "rev"), ("Cost of sales", ["5000"], "cos"), ("Exchange gains and losses", ["4600"], "other"),
            ("Bank charges", ["6600"], "opex")],
        sofp=[("Inventories", ["5110", "5120", "5130"], "ca"), ("Trade and other receivables", ["1300", "1305"], "ca"),
              ("VAT recoverable (refund due under the risk-based refund scheme)", ["2300"], "ca"), ("Cash and cash equivalents", ["1100"], "cash"),
              ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100"], "cl"), ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=[C_REC, C_SUP, C_EXP, C_TAX], investing=[], financing=[]),
        profile=[("Name", "Serendib Apparel Exports (Pvt) Ltd (fictional)"), ("Business", "Garment exporter (men's shirts), Katunayake"),
                 ("VAT status", "VAT-registered exporter; more than 50 % of supplies zero-rated"),
                 ("Production", "Cut-make-trim by a local subcontractor; fabric and trims remain our stock until shipped"),
                 ("Period covered", "1 April - 30 June 2026")],
        rules=[SL_COMMON["SL-05"], SL_COMMON["SL-07"], SL_COMMON["SL-11"],
               ("GA-01", "Foreign currency", "USD invoices and bills at the transaction-date rate; settlement differences are realised exchange gains/losses; "
                "open USD balances revalued at month end, reversed on the 1st.", "LKAS 21 / s.30", "CA-Q1"),
               ("GA-02", "Import VAT", "Fabric imports are liable to VAT at 18 % from 1 April 2026; VAT on CIF value paid to Customs is claimable "
                "input tax. Customs duty assumed nil.", "IRD notice on VAT on fabric, April 2026", "CA-Q2"),
               ("GA-03", "Job costing with a subcontractor", "Materials sent to the CMT subcontractor stay in our WIP; the CMT invoice is added to WIP; "
                "finished shirts at total job cost / units.", "LKAS 2 / s.13", ""),
               ("GA-04", "Export", "Export of goods is zero-rated (0 %); revenue when goods are loaded (FOB Colombo).", "VAT Act s.7; SLFRS 15 / s.23", ""),
               ("GA-05", "VAT refund", "With output VAT nil, excess input VAT is a refund claim under the risk-based refund scheme that replaced SVAT on "
                "1 October 2025 (exporters with over 50 % zero-rated supplies: refund within 45 days of a proper return). It stays a receivable until refunded.",
                "IRD PN/SVAT/2025-01; VAT Act s.22", "CA-Q3")],
        out_of_scope=OUT_COMMON + ["Export incentives, forward contracts, customs duty and CESS, depreciation."],
        questions=[("CA-Q1", "GA-01", "Exchange differences: realised on payment/receipt, month-end revaluation reversed on the 1st. Acceptable? Which CBSL rate?", "E07, E13, E14, E16"),
                   ("CA-Q2", "GA-02", "Import VAT on fabric at 18 % of CIF (no customs duty, no other uplift) and claimable. Correct for April 2026?", "E03"),
                   ("CA-Q3", "GA-05", "VAT refund of 778,500.00 shown as a current asset. Any part not refundable?", "VAT sheet"),
                   ("CA-Q4", "GA-03", "Customs broker fee capitalised into fabric cost (landed cost). Correct?", "E04")],
        parties=PARTIES, products=PRODUCTS, locations=LOCS,
        gaps=[dict(events=["E02", "E07", "E12", "E13", "E14", "E16"], gap="BookOne has no foreign-currency documents or revaluation.", waiver="build under Rule Zero"),
              dict(events=["E06", "E06x", "E10", "E11"], gap="BookOne has no job costing / WIP for subcontracted production.", waiver="build under Rule Zero")],
        workings=[("Import VAT = 18 % x CIF 3,000,000", "{r:VAT}*3000000", 54000000, "{j:E03:2300}", ""),
                  ("Fabric cost a metre after broker fee = (3,000,000 + 25,000) / 5,000", "(3000000+25000)/5000", 60500, None, ""),
                  ("Shirt cost = (4,000 x 605 + 2,000 x 200 + 2,000 x 450) / 2,000", "(4000*605+2000*200+2000*450)/2000", 186000, None, ""),
                  ("Export invoice = USD 14,000 x 302.00", "14000*{r:FX0520}", 422800000, "{j:E12:1300}", ""),
                  ("Realised loss on export proceeds = USD 14,000 x (299.00 - 302.00)", "14000*({r:FX0625}-{r:FX0520})", -4200000, "-{j:E16:4600}", ""),
                  ("Realised loss on fabric payment = USD 10,000 x (300.00 - 301.00)", "10000*({r:FX0405}-{r:FX0425})", -1000000, "-{j:E07:4600}", ""),
                  ("VAT refund claim for the quarter = input VAT (output nil)", "540000+4500+72000+162000", 77850000, "{bal:2300:2}", "")],
    )
