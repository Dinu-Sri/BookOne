"""Specs for GC-001 (trader) and GC-002 (sole proprietor)."""
import datetime as dt

import model as M

D = dt.date

KNOWN_GAPS_GC001 = [
    dict(events=["E15a", "E15c", "E25e2"], gap="BookOne currently refuses taxable advances (TAXABLE_ADVANCE_REFUSAL in packages/accounting/src/advances.ts). "
         "The golden key expects VAT at receipt (SL-03). List as a known gap with a waiver until the advance VAT flow is built and the CA confirms CA-Q1.",
         waiver="CGW-0001 (to be raised)"),
    dict(events=["E12"], gap="buildStockAdjustmentPosting values write-offs at product.unitCost, not at the FIFO layer cost. Here both are 260.00 only if unitCost is 260.00; "
         "the golden key requires FIFO cost.", waiver="raise only if the replay differs"),
]

CA_QUESTIONS = [
    ("CA-Q1", "SL-03", "Advances: is output VAT due when an advance is received (VAT = advance x 18/118), with the later tax invoice not taxed again? "
     "Which document must be issued at receipt (tax invoice or receipt)?", "E15a, E15c, E25e2"),
    ("CA-Q2", "SL-02", "VAT rounding: VAT is worked out once on each document's net total and rounded half-up to the cent (E30: 179.9982 -> 180.00). Correct?", "E30, all sales/purchases"),
    ("CA-Q3", "SL-12", "VAT taxable period: the key shows VAT per month and for the quarter April-June 2026. Which period should the return use for this company?", "VAT sheet"),
    ("CA-Q4", "SL-07", "Sales returns go back into stock at the cost they left at (most recently used FIFO layer of that sale first). Acceptable policy?", "E09, E25c1"),
    ("CA-Q5", "SL-07", "Bill price higher than GRN price (E06), all goods still in stock: whole difference added to inventory cost. Correct?", "E06"),
    ("CA-Q6", "SL-07", "Freight on the same supplier tax invoice (E10) added to inventory cost, shared by quantity. Correct?", "E10"),
    ("CA-Q7", "SL-11", "Card merchant fee and bank account fee: no input VAT claimed. Correct?", "E19a, E19b"),
    ("CA-Q8", "SoFP", "Statement of financial position shows input VAT (asset) and output VAT (liability) separately. Should they be shown net as one VAT line?", "Statements"),
    ("CA-Q9", "SoFP", "Opening equity 1,035,000 is one figure (BookOne's default chart has one equity account, 3000). Acceptable for this test, or split stated capital / retained earnings?", "E01, E03"),
    ("CA-Q10", "SL-10", "Third-party payment by a parent company (E25b): invoice stays in the customer's name, refunds go to the payer. Any extra Sri Lankan requirement (e.g. FIU guidance) for trading companies?", "E25a-E25c3"),
    ("CA-Q11", "SL-08", "Damaged stock written off to General Expense (6800) at FIFO cost. Would you prefer cost of sales?", "E12"),
    ("CA-Q12", "CF", "Cash flow: direct method; the card batch is shown net of the merchant fee (4,875.00) as a receipt from customers. Acceptable?", "Cash Flow"),
] + [
    # New company onboarding (docs/ONBOARDING_DESIGN.md, owner decision D7, 2026-12-21): the facts the setup questionnaire and the
    # videos rely on, for the experts to confirm before anything is recorded.
    ("CA-Q13", "OB-01", "New companies start on FIFO. Last cost is labelled 'not compliant' with LKAS 2 paragraphs 23-27 (SLFRS for SMEs 13.18) "
     "and LIFO is not offered. Are these the right references? For a company moving from last cost to FIFO or average, what does the "
     "guide need to say (a change in accounting policy under LKAS 8 / SLFRS for SMEs s.10, restating opening stock)?", "Onboarding step 5; CG-I09"),
    ("CA-Q14", "OB-01", "Worked example for the video: 10 tins bought at 100, then 10 at 120; 12 sold at 200. FIFO: cost of sales 1,240, stock left 960. "
     "Weighted average: cost of sales 1,320, stock left 880. Last cost: 1,440 and 960, which adds up to 2,400 against 2,200 paid. When prices rise, "
     "FIFO shows the higher profit and so the higher income tax. Correct as teaching material?", "Onboarding step 5"),
    ("CA-Q15", "OB-02", "VAT registration for the guide: register when taxable supplies pass LKR 60 million a year (LKR 15 million a quarter); standard "
     "rate 18 % from 1 January 2024; a business that is not registered charges no VAT and adds the VAT it pays to cost. Correct for 2026/27? "
     "What should the guide say about voluntary registration and about SVAT customers?", "Onboarding step 3"),
    ("CA-Q16", "OB-03", "Withholding tax: which payments must a typical private company withhold on in 2026/27 (service fees, rent, interest, others), at "
     "which rates and from what amount, and what certificate must it issue? The guide reads rates from BookOne's settings and will not state them "
     "as permanent.", "Onboarding step 3"),
    ("CA-Q17", "OB-04", "Corporate income tax for the guide: standard rate 30 % for the year of assessment 1 April - 31 March, paid in quarterly "
     "instalments with a final return. Correct for 2026/27? Which other rates (for example exporters or small companies) should a setup "
     "question ask about?", "Onboarding steps 1-3"),
    ("CA-Q18", "OB-05", "SSCL: 2.5 % of turnover once turnover passes the threshold (LKR 36 million a year from 1 July 2026). Should every business "
     "above the threshold answer an SSCL question at setup, and which turnover counts (gross, before VAT)?", "Onboarding step 3"),
    ("CA-Q19", "OB-06", "Start date and opening balances: the guide recommends starting on the first day of the financial year and entering the "
     "closing balances of the day before (assets = liabilities + equity), with opening stock at its cost under the chosen formula. For a company "
     "starting mid-year, should it also enter income and expenses to date, or only balance sheet balances?", "Onboarding step 9"),
    ("CA-Q20", "OB-07", "Departments: planned as an optional department (cost centre) on each journal and document line, with profit and loss by "
     "department, not as separate accounts or as stock locations (owner decision D2). Is that what Sri Lankan companies and their auditors "
     "expect? Should balance sheet lines also carry a department?", "Onboarding step 6; DEPARTMENTS_DESIGN.md"),
]

OB_RULES = [
    ("OB-01", "Stock cost formula", "Stock is costed by FIFO or weighted average, or by specific identification for items that are not "
     "interchangeable. Last purchase cost and LIFO are not cost formulas. New companies start on FIFO; a company holding stock on last cost "
     "is warned (CoreGuard CG-I09).", "LKAS 2 paras 23-27; SLFRS for SMEs 13.18", "CA-Q13, Q14"),
    ("OB-02", "VAT registration", "A business registers for VAT when its taxable supplies pass the VAT Act threshold, then charges VAT at the standard "
     "rate and claims input VAT on tax invoices. A business that is not registered charges no VAT and adds the VAT it pays to cost.",
     "VAT Act No. 14 of 2002, as amended; IRD", "CA-Q15"),
    ("OB-03", "Withholding tax", "A payer withholds income tax from the payments the Act lists, pays it to the IRD and gives the receiver a "
     "certificate; the receiver claims it as a credit.", "Inland Revenue Act No. 24 of 2017, as amended", "CA-Q16"),
    ("OB-04", "Corporate income tax", "A company pays income tax on its taxable profit for each year of assessment (1 April - 31 March), in "
     "quarterly instalments with a final return.", "Inland Revenue Act No. 24 of 2017, as amended", "CA-Q17"),
    ("OB-05", "Social Security Contribution Levy", "A business whose turnover passes the SSCL threshold pays the levy on its turnover.",
     "Social Security Contribution Levy Act No. 25 of 2022, as amended", "CA-Q18"),
    ("OB-06", "Start date and opening balances", "Books start on the first day of a month, best the first day of the financial year. Opening "
     "balances are the closing balances of the day before and must balance; opening stock is at cost under the chosen formula.",
     "Answer-key policy; LKAS 2 para 9", "CA-Q19"),
    ("OB-07", "Departments", "A department (cost centre) is an optional tag on each line, reported in the profit and loss; it is neither an "
     "account nor a stock location.", "BookOne decision D2 (2026-12-21)", "CA-Q20"),
]

Q1_SNAPS = [D(2026, 4, 30), D(2026, 5, 31), D(2026, 6, 30)]
Q1_MS = [D(2026, 4, 1), D(2026, 5, 1), D(2026, 6, 1)]
OPERATING = ["Receipts from customers", "Payments to suppliers", "Payments for operating expenses", "Payments to and on behalf of employees"]

VAT_RATE = ("VAT", "VAT rate (standard)", 0.18, "0.00%",
            "18 % from 1 January 2024: VAT Act No. 14 of 2002 as amended; IRD tax chart 2025/2026.")

SL_COMMON = {
    "SL-01": ("SL-01", "VAT rate", "Standard rate 18 % on taxable supplies and purchases.", "VAT Act No. 14 of 2002, as amended (18 % from 1 Jan 2024)", ""),
    "SL-02": ("SL-02", "VAT calculation and rounding", "VAT is computed once on each document's standard-rated net total and rounded half-up to the cent.",
              "Answer-key policy", "CA-Q2"),
    "SL-03": ("SL-03", "Time of supply / advances", "Money received before the invoice is a customer advance; output VAT is due when the money is received "
              "(VAT = receipt x 18/118). The later invoice deducts the VAT already declared. The advance account holds the advance net of that VAT.",
              "VAT Act time-of-supply rules; BookOne BR-3", "CA-Q1"),
    "SL-05": ("SL-05", "Input VAT", "Input VAT is claimed only on tax invoices from VAT-registered suppliers. Purchases from non-registered suppliers and "
              "staff out-of-pocket receipts carry no input VAT.", "VAT Act input-tax rules", ""),
    "SL-06": ("SL-06", "Credit and debit notes", "Returns reduce output / input VAT in the month the note is issued.", "VAT Act credit/debit note rules", ""),
    "SL-07": ("SL-07", "Inventory cost (FIFO)", "Cost = purchase price + freight-in, excluding recoverable VAT; FIFO by product and location; returned goods "
              "re-enter at the cost they left at.", "LKAS 2 paras 10-11, 25; SLFRS for SMEs s.13", ""),
    "SL-08": ("SL-08", "Inventory losses", "Damaged or lost stock is expensed in the period at cost.", "LKAS 2 para 34", ""),
    "SL-09": ("SL-09", "Financial year", "1 April - 31 March. The opening position is entered as opening balances.", "Inland Revenue Act No. 24 of 2017", ""),
    "SL-11": ("SL-11", "Bank and card charges", "No input VAT on bank account fees or card merchant fees (no tax invoice).", "Answer-key policy", ""),
    "SL-12": ("SL-12", "VAT period", "VAT is summarised per month and for the whole period.", "VAT Act s.83 'taxable period'", "CA-Q3"),
}

OUT_COMMON = [
    "Social Security Contribution Levy (SSCL). The SSCL registration threshold falls to LKR 36 million a year from 1 July 2026 "
    "(SSCL (Amendment) Act No. 10 of 2026); a v2 scenario should add it.",
    "Income tax (no provision), deferred tax and stamp duty.",
    "Payroll (salaries, EPF 8 % / 12 %, ETF 3 %, APIT) unless the company's own list says otherwise.",
    "VAT payments to the Inland Revenue Department: the VAT accounts therefore hold the whole period's VAT.",
]


def spec_gc001():
    co = M.build_gc001()
    rules = [SL_COMMON[k] for k in ("SL-01", "SL-02", "SL-03")] + [
        ("SL-04", "Tax invoice details", "Credit tax invoices name the buyer's TIN, name and address (see Parties & Items).", "VAT Act tax-invoice requirements", "")] + \
        [SL_COMMON[k] for k in ("SL-05", "SL-06")] + [
        ("SL-07", "Inventory cost (FIFO)", "Cost = purchase price + freight-in, excluding recoverable VAT. FIFO by product and location. A bill priced above "
         "the GRN adjusts the layer when the goods are still in stock. Returned goods re-enter at the cost they left at.",
         "LKAS 2 paras 10-11, 25; SLFRS for SMEs s.13", "CA-Q4, Q5, Q6"),
        ("SL-08", "Inventory losses", "Damaged stock is expensed in the period at FIFO cost.", "LKAS 2 para 34", "CA-Q11"),
        SL_COMMON["SL-09"],
        ("SL-10", "Third-party payments", "A payment by someone other than the customer must name the payer, reason and reference; the invoice stays in "
         "the customer's name and refunds go to the payer.", "BookOne BR-2 / D9; Financial Transactions Reporting Act No. 6 of 2006 (FIU)", "CA-Q10"),
        ("SL-11", "Bank and card charges", "No input VAT on bank account fees or card merchant fees.", "Answer-key policy", "CA-Q7"),
        SL_COMMON["SL-12"],
    ] + OB_RULES
    return dict(
        code="GC-001", name="Golden Lanka Traders (Pvt) Ltd", folder="gc-001-lanka-traders", co=co,
        blurb="VAT-registered trader of electrical goods with a Colombo store and a Kandy branch; FIFO stock; sales, purchases, POS, advances, "
              "third-party payments, period close and rejected cases.",
        snapshots=Q1_SNAPS, month_starts=Q1_MS, fy_start=D(2026, 4, 1), opening_events=["E01", "E03"],
        chart=M.CHART_GC001, custom_accounts={"1101"},
        pl=[("Revenue", ["4000", "4100"], "rev"), ("Cost of sales", ["5000"], "cos"),
            ("Administrative and selling expenses", ["6000", "6400", "6500", "6600", "6800"], "opex")],
        sofp=[("Inventories", ["5100"], "ca"), ("Trade and other receivables", ["1200", "1300", "1360"], "ca"),
              ("VAT recoverable (input VAT)", ["2300"], "ca"), ("Cash and cash equivalents", ["1000", "1100", "1101"], "cash"),
              ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100", "2150"], "cl"), ("Customer advances (contract liabilities)", ["2410"], "cl"),
              ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=OPERATING, investing=[], financing=[]),
        profile=[("Name", "Golden Lanka Traders (Pvt) Ltd (fictional test company)"),
                 ("Legal form", "Private limited company, Companies Act No. 7 of 2007"),
                 ("TIN", "999000001 (fictional). All TINs in this workbook are fictional."),
                 ("VAT status", "VAT-registered; all goods sold are standard-rated"),
                 ("Business", "Wholesale and retail of electrical goods; Colombo main store and Kandy branch"),
                 ("Financial year", "1 April 2026 - 31 March 2027"),
                 ("Period covered", "1 April - 30 June 2026 (first quarter)"),
                 ("Reporting framework", "SLFRS for SMEs (CA Sri Lanka); inventory rules as LKAS 2"),
                 ("Inventory method", "Perpetual, FIFO, per product and location")],
        rates=[VAT_RATE], rules=rules,
        out_of_scope=OUT_COMMON + ["Withholding tax (no services bought or sold that attract WHT), foreign currency and imports."],
        questions=CA_QUESTIONS, gaps=KNOWN_GAPS_GC001,
        parties=M.PARTIES_GC001,
        products=[(p[0], p[1], "each", p[4], f"{p[2]}, {p[3]}") for p in M.PRODUCTS_GC001],
        locations=M.LOCATIONS_GC001, inventory_accounts=["5100"],
        workings=[
            ("E07 FIFO cost of 150 x LED-9W = 100 x 250.00 + 50 x 260.00", "100*250+50*260", 3800000, "{j:E07:5000}", ""),
            ("E06 bill price above GRN added to stock = 50 x (1,020.00 - 1,000.00)", "50*(1020-1000)", 100000, "{j:E06:5100}", "All 50 fans still in stock."),
            ("E10 unit cost incl. freight = (20 x 1,050.00 + 1,000.00) / 20", "(20*1050+1000)/20", 110000, None, "Used for layer L04."),
            ("E15a output VAT in the advance = ROUND(59,000 x rate / (1 + rate), 2)", "ROUND(59000*{r:VAT}/(1+{r:VAT}),2)", 900000, "-{j:E15a:2200}", ""),
            ("E30 VAT on the promo sale = ROUND(3 x 333.33 x rate, 2)", "ROUND(3*333.33*{r:VAT},2)", 18000, "-{j:E30:2200}", "179.9982 rounds to 180.00."),
            ("E19a card merchant fee = 2.5 % x 5,000.00", "0.025*5000", 12500, "{j:E19a:6600}", ""),
        ],
    )


def spec_gc002():
    co = M.build_gc002()
    return dict(
        code="GC-002", name="Nimal Tailoring (sole proprietor)", folder="gc-002-sole-prop", co=co, vat_registered=False,
        blurb="Small tailoring shop, not VAT-registered, recorded with Simple Entry only; includes a reversal and a close / reopen / re-close.",
        snapshots=[D(2026, 4, 30), D(2026, 5, 31)], month_starts=[D(2026, 4, 1), D(2026, 5, 1)], fy_start=D(2026, 4, 1), opening_events=["S01"],
        chart=M.CHART_GC002, custom_accounts=set(),
        pl=[("Revenue", ["4000"], "rev"), ("Cost of sales (materials)", ["5000"], "cos"), ("Operating expenses", ["6100", "6200", "6600", "6800"], "opex")],
        sofp=[("Cash and cash equivalents", ["1000", "1100"], "cash"), ("Owner's capital at 1 April 2026", ["3000"], "eq_open"),
              ("Owner drawings", ["3100"], "drawings")],
        cf=dict(operating=["Receipts from customers", "Payments for operating expenses"], investing=[], financing=["Owner drawings"]),
        profile=[("Name", "Nimal Tailoring (fictional sole proprietor)"), ("Legal form", "Sole proprietorship (owner taxed personally)"),
                 ("VAT status", "Not VAT-registered (turnover far below LKR 60 million a year)"),
                 ("Recording", "Simple Entry only: money in, money out, move money, owner drawings, reversal, month close"),
                 ("Period covered", "1 April - 31 May 2026"), ("Materials", "Fabric and thread are expensed when bought (no stock tracking)")],
        rates=[],
        rules=[SL_COMMON["SL-09"],
               ("D2", "Corrections", "A wrong entry is corrected by a reversal plus a new entry; nothing is edited or deleted.", "BookOne decision D2", ""),
               ("D5 / BR-6", "Month close and reopen", "A closed month rejects postings. Reopening needs a reason and is logged; the month is closed again "
                "after the correction.", "BookOne decisions D5, BR-6", ""),
               ("SP-01", "Owner drawings", "Money the owner takes for personal use is drawings (equity), not an expense, and a financing cash flow.",
                "SLFRS for SMEs s.6 / s.7", ""),
               ("OB-08", "Kind of business", "A sole proprietor's business profit is part of the owner's own income tax return; a company is a "
                "separate taxpayer; a partnership files its own return and the partners are taxed on their shares.",
                "Inland Revenue Act No. 24 of 2017, as amended; Partnership Ordinance", "CA-Q2, Q3")],
        out_of_scope=["Personal income tax of the owner, VAT and SSCL (not registered).", "Stock of materials (expensed when bought)."],
        questions=[("CA-Q1", "SP-01", "Owner drawings shown as a financing cash outflow in the cash flow statement. Acceptable for a sole proprietor?", "S07, S17"),
                   ("CA-Q2", "OB-08", "Partnerships: BookOne has no partnership kind (onboarding decision D5). Should it add one, with each partner's "
                    "capital and current account, a profit-sharing ratio and the partnership's own tax return, or may a partnership be set up as a "
                    "company or a sole proprietor?", "Onboarding step 1"),
                   ("CA-Q3", "OB-08", "A sole proprietor's business profit goes into the owner's personal income tax return for the year of "
                    "assessment 1 April - 31 March. What must BookOne give the owner for that return (profit, capital allowances, withholding "
                    "tax credits, instalments)?", "Onboarding step 1")],
        gaps=[],
        workings=[],
    )
