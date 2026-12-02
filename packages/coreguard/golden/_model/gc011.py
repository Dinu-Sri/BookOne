"""GC-011 Lanka Fresh Supermarkets (Pvt) Ltd - mixed taxable/exempt supplies, apportionment, weighed items, loyalty, rebates."""
from common import *  # noqa: F401,F403
from model import Doc

LOY = "loyalty points"
APP = "input VAT apportionment"
CH = chart("1000", "1100", "1200", "2100", "2200", "2300", "3000", "4000", "5000", "5100", "6100", "6600", "6800",
           custom=[A("2430", "Loyalty points liability", "liability"), A("4070", "Loyalty points deferred (revenue)", "revenue", "debit"),
                   A("6830", "Stock shrinkage", "expense")])
PARTIES = [
    ("POS", "customer", "Supermarket customers (POS)", "", "", "Card or cash; earn 1 point per LKR 100 spent"),
    ("SUP-001", "supplier", "Polonnaruwa Rice Mills (Pvt) Ltd", "999011201", "Polonnaruwa", "VAT-registered; locally milled rice is exempt"),
    ("SUP-002", "supplier", "Lanka Consumer Brands (Pvt) Ltd", "999011202", "Colombo 2", "VAT-registered; soap and biscuits; 5 % volume rebate"),
    ("SUP-003", "supplier", "Nuwara Eliya Farmers' Collective", "", "Nuwara Eliya", "NOT VAT-registered; carrots"),
    ("SUP-004", "supplier", "Negombo Fish Traders", "", "Negombo", "NOT VAT-registered; fresh fish"),
    ("SUP-005", "supplier", "Highland Dairy (Pvt) Ltd", "999011205", "Kandy", "VAT-registered; fresh milk is exempt"),
    ("SUP-006", "supplier", "Park Street Properties (Pvt) Ltd", "999011206", "Colombo 2", "Landlord, VAT-registered (common cost)"),
    ("SUP-007", "supplier", "CoolTech Refrigeration (Pvt) Ltd", "999011207", "Wattala", "Refrigeration maintenance (common cost)"),
]
PRODUCTS = [("RICE-5", "Samba rice 5 kg pack (locally milled)", "pack", "Exempt", "Cost 1,100; price 1,450"),
            ("CARROT", "Carrots, loose (sold by weight)", "g", "Exempt (unprocessed)", "Cost 0.30/g (300/kg); price 0.48/g (480/kg)"),
            ("FISH", "Fresh fish (sold by weight)", "g", "Exempt (unprocessed)", "Cost 1.20/g; price 1.80/g"),
            ("MILK-1L", "Fresh milk 1 L", "each", "Exempt (liquid milk)", "Cost 280; price 350"),
            ("SOAP", "Bath soap 100 g", "each", "Standard-rated", "Cost 120; price 160"),
            ("BISC", "Biscuits 200 g", "each", "Standard-rated", "Cost 200; price 260")]
EX = "exempt"


def L_(p, desc, q, price, cat):
    return dict(desc=desc, product=p, qty=q, price=price, acct="4000", cat=cat, location="SHOP")


def build():
    b = Biz("GC011", CH)
    co = b.co
    supplies = {}   # month -> [taxable, total]

    def pos(eid, date, doc, lines, summary, payment, rules):
        r = b.sale(eid, date, doc, "POS", lines, summary, rules, payment=payment)
        m = date[:7]
        tx = sum(l["qty"] * l["price"] for l in lines if l["cat"] == "std")
        tot = sum(l["qty"] * l["price"] for l in lines)
        s = supplies.setdefault(m, [0, 0]); s[0] += tx; s[1] += tot
        return r

    def points(eid, date, ref, bill_total, summary):
        pts = bill_total // 10000
        val = pts * 100
        b.journal(eid, date, [("4070", None, "D", val), ("2430", None, "C", val)], f"Loyalty points issued on {ref}",
                  summary.format(pts=pts), ["SM-04"], etype="loyalty_points_issued",
                  inputs=dict(bill=ref, billTotal=bill_total, pointsIssued=str(pts), pointValue=100, operationKey=f"GC011-{eid}"), module=LOY)
        co.adv_moves.append(dict(ref="LOYALTY", kind="loyalty_points", account="2430", party="POS", event=eid, date=d(date), gross=val, vat=0, net=val))

    def common_costs(eid, date, month, items, summary):
        tx, tot = supplies[month]
        return b.purchase(eid, date, items[0], items[1], items[2], summary, ["SM-02"], claim=(tx, tot), payment=items[3], ref=items[4], module=APP)

    b.opening("E01", "2026-04-01", [("1100", "D", c("3,000,000")), ("1000", "D", c("100,000")), ("3000", "C", c("3,100,000"))],
              "Opening balances: bank 3,000,000; cash 100,000; equity")
    b.purchase("E02a", "2026-04-01", "BILL-0001", "SUP-001", [L_("RICE-5", "Samba rice 5 kg", 200, c(1100), EX)], "Rice on credit: exempt goods, no VAT",
               ["SL-05", "SM-01"], ref="PRM/550")
    b.purchase("E02b", "2026-04-01", "BILL-0002", "SUP-002", [L_("SOAP", "Bath soap", 300, c(120), "std"), L_("BISC", "Biscuits", 300, c(200), "std")],
               "Soap and biscuits on credit + VAT (input VAT on taxable goods for resale: fully claimable)", ["SL-05", "SM-02"], ref="LCB/9001")
    b.purchase("E02c", "2026-04-01", "CPUR-0001", "SUP-003", [L_("CARROT", "Carrots 50,000 g at 0.30 a gram", 50000, 30, EX)],
               "Carrots from the farmers' collective, paid from bank (no VAT)", ["SM-01", "SM-03"], payment=("1100", C_SUP))
    b.purchase("E02d", "2026-04-01", "CPUR-0002", "SUP-004", [L_("FISH", "Fresh fish 20,000 g at 1.20 a gram", 20000, 120, EX)],
               "Fresh fish paid from bank (no VAT)", ["SM-01", "SM-03"], payment=("1100", C_SUP))
    b.purchase("E02e", "2026-04-01", "BILL-0003", "SUP-005", [L_("MILK-1L", "Fresh milk 1 L", 200, c(280), EX)], "Fresh milk on credit (exempt)", ["SM-01"], ref="HD/221")
    r = pos("E03", "2026-04-05", "B-0001", [L_("RICE-5", "Samba rice 5 kg", 2, c(1450), EX), L_("CARROT", "Carrots 1,235 g at 0.48 a gram", 1235, 48, EX),
                                             L_("SOAP", "Bath soap", 3, c(160), "std"), L_("BISC", "Biscuits", 2, c(260), "std")],
            "One mixed basket: exempt rice and carrots (weighed 1.235 kg) + taxable soap and biscuits. VAT only on the taxable lines (1,000.00)",
            [("1000", c("4,672.80"), C_REC)], ["SM-01", "SM-03", "SL-02"])
    points("E03b", "2026-04-05", "B-0001", r["total"], "Customer earns {pts} points (1 per LKR 100 of the bill); points deferred at LKR 1 each")
    r = pos("E04", "2026-04-30", "Z-2604", [L_("RICE-5", "Samba rice 5 kg", 150, c(1450), EX), L_("CARROT", "Carrots (g)", 30000, 48, EX),
                                             L_("FISH", "Fresh fish (g)", 15000, 180, EX), L_("MILK-1L", "Fresh milk 1 L", 150, c(350), EX),
                                             L_("SOAP", "Bath soap", 200, c(160), "std"), L_("BISC", "Biscuits", 200, c(260), "std")],
            "Rest of April, POS day totals: exempt 311,400.00; taxable 84,000.00 + VAT; card 300,000.00, cash 110,520.00",
            [("1200", c("300,000"), None), ("1000", c("110,520"), C_REC)], ["SM-01"])
    points("E04b", "2026-04-30", "Z-2604", r["total"], "Points earned on April's other baskets: {pts}")
    common_costs("E05a", "2026-04-30", "2026-04", ("CPUR-0003", "SUP-006", [dict(desc="Shop rent, April", qty=1, price=c("200,000"), acct="6100")], ("1100", C_EXP), "PSP/04"),
                 "April rent + VAT, paid. The rent serves taxable and exempt sales, so only the taxable share of its VAT is claimed (April ratio "
                 "85,000.00 / 399,892.80); the rest is added to rent")
    common_costs("E05b", "2026-04-30", "2026-04", ("BILL-0004", "SUP-007", [dict(desc="Refrigeration maintenance, April", qty=1, price=c("50,000"), acct="6800")], None, "CT/0426"),
                 "Refrigeration maintenance + VAT on credit; VAT apportioned the same way")
    # supplier rebate
    sold = {"SOAP": 203, "BISC": 202}
    per = {"SOAP": 600, "BISC": 1000}
    inv_part = cogs_part = 0
    for p in ("SOAP", "BISC"):
        layer = next(l for l in co.layers if l.product == p and l.qty > 0)
        inv_part += layer.qty * per[p]; cogs_part += sold[p] * per[p]
        layer.unit_cost -= per[p]
        co.stock_moves.append(dict(event="E06", date=d("2026-04-30"), product=p, location="SHOP", layer=layer.layer_id, qty=0, unit_cost=layer.unit_cost,
                                   value=-layer.qty * per[p], kind="rebate", doc="SCN-0001", value_fixed=True))
    reb = inv_part + cogs_part; rvat = vat_on_net(reb)
    assert reb == pct(c("96,000"), 500)
    co.doc_lines.append(dict(doc="SCN-0001", event="E06", desc="Volume rebate 5 % on April purchases 96,000.00", qty=1, price=reb, net=reb, cat="std"))
    b.jr("E06", "2026-04-30", [("2100", "SUP-002", "D", reb + rvat), ("5100", None, "C", inv_part), ("5000", None, "C", cogs_part), ("2300", None, "C", rvat)],
         "SCN-0001 supplier rebate")
    co.add_doc(Doc("SCN-0001", "debit_note", "AP", "SUP-002", d("2026-04-30"), reb, rvat, reb + rvat, "E06", linked="BILL-0002"))
    co.allocate("E06", d("2026-04-30"), "SCN-0001", "BILL-0002", reb + rvat, "GC011-E06")
    co.vat("E06", d("2026-04-30"), "input", "SCN-0001", "SUP-002", -reb, -rvat, "Purchase returns and rebates (supplier credit notes)")
    b.ev("E06", "2026-04-30", "supplier_rebate", "SUP-002 credit note for a 5 % volume rebate (4,800.00 + VAT). Cost of goods still in stock is reduced "
         "(soap 6.00, biscuits 10.00 a unit); the part for goods already sold reduces cost of sales", ["SM-05", "SL-06"],
         dict(document="SCN-0001", party="SUP-002", bill="BILL-0002", rebateBp=500, operationKey="GC011-E06"),
         computed=dict(net=reb, vat=rvat, toInventory=inv_part, toCostOfSales=cogs_part))
    v1, _ = co.issue("E07", d("2026-04-30"), "CARROT", "SHOP", 1765, "shrinkage", "CNT-2604")
    v2, _ = co.issue("E07", d("2026-04-30"), "FISH", "SHOP", 800, "shrinkage", "CNT-2604")
    b.journal("E07", "2026-04-30", [("6830", None, "D", v1 + v2), ("5100", None, "C", v1 + v2)], "CNT-2604 shrinkage",
              "Month-end count: carrots 17,000 g counted vs 18,765 g on record (1,765 g lost to moisture); fish 4,200 g vs 5,000 g. Written off at cost",
              ["SL-08", "SM-03"], etype="stock_count")
    fee = pct(c("300,000"), 200)
    b.journal("E08", "2026-04-30", [("1100", None, "D", c("300,000") - fee, C_REC), ("6600", None, "D", fee), ("1200", None, "C", c("300,000"))],
              "Card settlement April", "April card takings settled net of 2 % fee", ["SL-11"], etype="bank_reconciliation")
    b.close("E09", "2026-04", "2026-05-06", "2026-04-30")
    b.purchase("E10a", "2026-05-07", "BILL-0005", "SUP-001", [L_("RICE-5", "Samba rice 5 kg", 150, c(1120), EX)], "Rice at 1,120.00 (exempt)", ["SM-01"], ref="PRM/602")
    b.purchase("E10b", "2026-05-07", "BILL-0006", "SUP-002", [L_("SOAP", "Bath soap", 300, c(120), "std"), L_("BISC", "Biscuits", 200, c(200), "std")],
               "Soap and biscuits + VAT", ["SL-05"], ref="LCB/9110")
    b.purchase("E10c", "2026-05-07", "CPUR-0004", "SUP-003", [L_("CARROT", "Carrots 40,000 g at 0.32 a gram", 40000, 32, EX)], "Carrots, bank", ["SM-01"],
               payment=("1100", C_SUP))
    b.purchase("E10d", "2026-05-07", "CPUR-0005", "SUP-004", [L_("FISH", "Fresh fish 15,000 g at 1.25 a gram", 15000, 125, EX)], "Fish, bank", ["SM-01"],
               payment=("1100", C_SUP))
    b.purchase("E10e", "2026-05-07", "BILL-0007", "SUP-005", [L_("MILK-1L", "Fresh milk 1 L", 100, c(280), EX)], "Milk (exempt)", ["SM-01"], ref="HD/260")
    pos("E11", "2026-05-15", "B-0101", [L_("BISC", "Biscuits", 5, c(260), "std")],
        "A customer pays for 5 packs of biscuits (1,534.00 incl. VAT) with 500 loyalty points + 1,034.00 cash. VAT on the full price",
        [("2430", c("500"), None), ("1000", c("1,034"), C_REC)], ["SM-04"])
    co.events[-1].update(module=LOY); co.modules["E11"] = LOY
    co.adv_moves.append(dict(ref="LOYALTY", kind="loyalty_points", account="2430", party="POS", event="E11", date=d("2026-05-15"), gross=-c("500"), vat=0, net=-c("500")))
    b.pay("E12", "2026-05-20", "PAY-0001", "SUP-001", "1100", c("220,000"), [("BILL-0001", c("220,000"))], "Pay the rice mill for BILL-0001", ["BR-1"])
    r = pos("E13", "2026-05-31", "Z-2605", [L_("RICE-5", "Samba rice 5 kg", 150, c(1450), EX), L_("CARROT", "Carrots (g)", 45000, 48, EX),
                                             L_("FISH", "Fresh fish (g)", 15000, 180, EX), L_("MILK-1L", "Fresh milk 1 L", 120, c(350), EX),
                                             L_("SOAP", "Bath soap", 250, c(160), "std"), L_("BISC", "Biscuits", 200, c(260), "std")],
            "May POS day totals; card 320,000.00, cash 96,660.00", [("1200", c("320,000"), None), ("1000", c("96,660"), C_REC)], ["SM-01"])
    points("E13b", "2026-05-31", "Z-2605", r["total"], "Points earned in May: {pts}")
    common_costs("E14", "2026-05-31", "2026-05", ("CPUR-0006", "SUP-006", [dict(desc="Shop rent, May", qty=1, price=c("200,000"), acct="6100")], ("1100", C_EXP), "PSP/05"),
                 "May rent + VAT; VAT apportioned on May's taxable share")
    fee2 = pct(c("320,000"), 200)
    b.journal("E15", "2026-05-31", [("1100", None, "D", c("320,000") - fee2, C_REC), ("6600", None, "D", fee2), ("1200", None, "C", c("320,000"))],
              "Card settlement May", "May card takings settled net of 2 % fee", ["SL-11"], etype="bank_reconciliation")
    b.pay("E16", "2026-06-10", "PAY-0002", "SUP-002", "1100", c("107,616"), [("BILL-0002", c("107,616"))],
          "Pay SUP-002 for BILL-0002 less the rebate credit note (113,280.00 - 5,664.00)", ["BR-1", "SM-05"])
    r = pos("E17", "2026-06-30", "Z-2606", [L_("RICE-5", "Samba rice 5 kg", 40, c(1450), EX), L_("CARROT", "Carrots (g)", 10000, 48, EX),
                                             L_("FISH", "Fresh fish (g)", 4000, 180, EX), L_("MILK-1L", "Fresh milk 1 L", 25, c(350), EX),
                                             L_("SOAP", "Bath soap", 100, c(160), "std"), L_("BISC", "Biscuits", 50, c(260), "std")],
            "June POS day totals, all cash", [("1000", c("112,970"), C_REC)], ["SM-01"])
    points("E17b", "2026-06-30", "Z-2606", r["total"], "Points earned in June: {pts}")
    common_costs("E18", "2026-06-30", "2026-06", ("CPUR-0007", "SUP-006", [dict(desc="Shop rent, June", qty=1, price=c("200,000"), acct="6100")], ("1100", C_EXP), "PSP/06"),
                 "June rent + VAT; VAT apportioned on June's taxable share")
    b.transfer("E19", "2026-06-30", "1000", "1100", c("400,000"), "Bank 400,000.00 of cash takings")
    b.supplies = supplies
    return co, supplies


def spec():
    co, sup = build()
    a = sup["2026-04"]; m = sup["2026-05"]; j = sup["2026-06"]
    return base_spec(
        code="GC-011", name="Lanka Fresh Supermarkets (Pvt) Ltd", folder="gc-011-supermarket", co=co, chart=CH,
        blurb="VAT-registered supermarket selling both exempt goods (rice, loose vegetables, fresh fish, fresh milk) and taxable goods (soap, biscuits): "
              "mixed baskets, items sold by weight to the gram, input VAT on shared costs apportioned, loyalty points, supplier rebate, shrinkage.",
        rates=[VAT_RATE, ("PTS", "Loyalty points earned per LKR 100 of bill", 1, "0", "Scheme rules (fictional); each point worth LKR 1.00"),
               ("MDR", "Card merchant fee", 0.02, "0.00%", "Fictional")],
        pl=[("Revenue", ["4000", "4070"], "rev"), ("Cost of sales", ["5000"], "cos"), ("Rent (incl. VAT not claimable)", ["6100"], "opex"),
            ("Repairs and maintenance (incl. VAT not claimable)", ["6800"], "opex"), ("Stock shrinkage", ["6830"], "opex"),
            ("Card charges", ["6600"], "opex")],
        sofp=[("Inventories", ["5100"], "ca"), ("Trade and other receivables", ["1200"], "ca"), ("VAT recoverable (input VAT)", ["2300"], "ca"),
              ("Cash and cash equivalents", ["1000", "1100"], "cash"), ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100"], "cl"), ("Loyalty points liability", ["2430"], "cl"), ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=[C_REC, C_SUP, C_EXP], investing=[], financing=[]),
        profile=[("Name", "Lanka Fresh Supermarkets (Pvt) Ltd (fictional)"), ("Business", "One supermarket, Colombo 2"),
                 ("VAT status", "VAT-registered; makes both taxable and exempt supplies"),
                 ("Weighed items", "Carrots and fish are stocked and sold in grams (1.235 kg = 1,235 g) so every amount is exact to the cent"),
                 ("Period covered", "1 April - 30 June 2026")],
        rules=[SL_COMMON["SL-01"], SL_COMMON["SL-02"], SL_COMMON["SL-05"], SL_COMMON["SL-06"], SL_COMMON["SL-07"], SL_COMMON["SL-08"], SL_COMMON["SL-11"],
               ("SM-01", "Exempt goods", "Locally milled rice, unprocessed vegetables and fish, and liquid milk are exempt: no output VAT, and no input VAT "
                "on buying them. Soap and biscuits are standard-rated.", "VAT Act First Schedule Part III (from 1 Jan 2024)", "CA-Q1"),
               ("SM-02", "Input VAT on shared costs", "VAT on costs used only for taxable sales is claimed in full. VAT on shared costs (rent, refrigeration) "
                "is claimed in the ratio taxable supplies / total supplies of the same month; the rest is a cost.", "VAT Act s.22 (apportionment)", "CA-Q2"),
               ("SM-03", "Weighed items", "Quantities in grams; line value = grams x price per gram, rounded to the cent.", "Policy", ""),
               ("SM-04", "Loyalty points", "1 point per LKR 100 of the bill (rounded down), worth LKR 1.00. Points issued are deferred out of revenue "
                "into a liability; when used as payment they settle part of a new sale. VAT is charged on the full shelf price.", "SLFRS 15 (customer options) / s.23",
                "CA-Q3, Q4"),
               ("SM-05", "Supplier rebates", "A volume rebate reduces the cost of the goods it relates to: stock on hand and cost of sales in proportion to "
                "units held / sold; input VAT is reduced by the supplier's credit note.", "LKAS 2 para 11", "")],
        out_of_scope=OUT_COMMON + ["Breakage (unused points) estimates, promotions such as buy-2-get-1, consignment stock."],
        questions=[("CA-Q1", "SM-01", "Are rice (locally milled), loose carrots, fresh fish and fresh milk correctly treated as exempt in April-June 2026?", "E02, E03, E04, E13, E17"),
                   ("CA-Q2", "SM-02", "Apportionment of VAT on rent and refrigeration by the same month's taxable / total supplies. Monthly with an annual "
                    "adjustment, or another basis?", "E05a, E05b, E14, E18"),
                   ("CA-Q3", "SM-04", "Points deferred at face value (LKR 1) with no breakage estimate. Acceptable simplification?", "E03b, E04b, E13b, E17b"),
                   ("CA-Q4", "SM-04", "When points pay for goods, is VAT on the full price (as here) or on the cash paid only?", "E11")],
        parties=PARTIES, products=PRODUCTS, locations=[("SHOP", "Supermarket")],
        gaps=[dict(events=["E03b", "E04b", "E11", "E13b", "E17b"], gap="BookOne has no loyalty points.", waiver="build under Rule Zero"),
              dict(events=["E05a", "E05b", "E14", "E18"], gap="BookOne has no partial input-VAT apportionment.", waiver="build under Rule Zero")],
        workings=[("B-0001: carrots 1,235 g x 0.48 = 592.80", "ROUND(1235*0.48,2)", 59280, None, ""),
                  ("April taxable share = taxable supplies / total supplies", f"{a[0] / 100}/{a[1] / 100}", None, None, f"{a[0] / 100:,.2f} / {a[1] / 100:,.2f}"),
                  ("April rent VAT claimable = ROUND(36,000 x ratio, 2)", f"ROUND(200000*{{r:VAT}}*{a[0] / 100}/{a[1] / 100},2)",
                   (3600000 * a[0] * 2 + a[1]) // (2 * a[1]), "{j:E05a:2300}", ""),
                  ("April refrigeration VAT claimable = ROUND(9,000 x ratio, 2)", f"ROUND(50000*{{r:VAT}}*{a[0] / 100}/{a[1] / 100},2)",
                   (900000 * a[0] * 2 + a[1]) // (2 * a[1]), "{j:E05b:2300}", ""),
                  ("May rent VAT claimable", f"ROUND(200000*{{r:VAT}}*{m[0] / 100}/{m[1] / 100},2)", (3600000 * m[0] * 2 + m[1]) // (2 * m[1]), "{j:E14:2300}", ""),
                  ("June rent VAT claimable", f"ROUND(200000*{{r:VAT}}*{j[0] / 100}/{j[1] / 100},2)", (3600000 * j[0] * 2 + j[1]) // (2 * j[1]), "{j:E18:2300}", ""),
                  ("Rebate: soap 97 x 6 + biscuits 98 x 10 to stock", "97*6+98*10", 156200, "-{j:E06:5100}", ""),
                  ("Rebate: soap 203 x 6 + biscuits 202 x 10 to cost of sales", "203*6+202*10", 323800, "-{j:E06:5000}", ""),
                  ("Points on B-0001 = ROUNDDOWN(4,672.80 / 100)", "ROUNDDOWN(4672.8/100,0)", 4600, "{j:E03b:4070}", "")],
    )
