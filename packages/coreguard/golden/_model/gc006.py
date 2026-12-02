"""GC-006 Pixel Lanka Digital (Pvt) Ltd - web design, IT services, SaaS, digital products, USD exports."""
from common import *  # noqa: F401,F403

FX = "foreign currency (USD invoices, revaluation)"
WHT = "withholding tax on payments"
CH = chart("1100", "1200", "1300", "2100", "2200", "2300", "2410", "3000", "4000", "6600",
           custom=[A("1305", "Receivables - exchange revaluation", "asset"), A("2180", "Withholding tax payable", "liability"),
                   A("2420", "Deferred revenue (subscriptions billed in advance)", "liability"), A("4010", "Subscription revenue (SaaS)", "revenue"),
                   A("4020", "Digital product licence sales", "revenue"), A("4600", "Exchange gains and losses", "revenue"),
                   A("6050", "Cloud and software subscriptions", "expense"), A("6310", "Freelance developer fees", "expense")])
PARTIES = [
    ("CUS-001", "customer", "Ceylon Tea Exporters (Pvt) Ltd", "999600101", "No. 8, Galle Face Terrace, Colombo 3", "Website project + monthly retainer"),
    ("CUS-002", "customer", "Lanka Retail Chain (Pvt) Ltd", "999600102", "Nawala", "Annual SaaS subscription billed in advance"),
    ("CUS-003", "customer", "Koala Web Pty Ltd", "", "Sydney, Australia", "Foreign client; invoiced and paid in USD"),
    ("WEB", "customer", "Online buyers of theme licences", "", "", "Pay by card"),
    ("SUP-002", "supplier", "R. Silva (freelance developer)", "", "Kandy", "Resident individual, not VAT-registered; fees above LKR 100,000 a month"),
    ("SUP-003", "supplier", "CloudNine Inc.", "", "Seattle, USA", "Non-resident cloud hosting, charged in USD to the company card"),
]
RATES = [VAT_RATE,
         ("FX0415", "USD/LKR on 15 Apr (invoice INV-0002)", 300.00, "0.00", "Fictional rate for the test. In real books use the CBSL rate for the day."),
         ("FX0510", "USD/LKR on 10 May (receipt)", 302.50, "0.00", "Fictional"), ("FX0520", "USD/LKR on 20 May (invoice INV-0004)", 303.00, "0.00", "Fictional"),
         ("FX0531", "USD/LKR on 31 May (month-end revaluation)", 305.00, "0.00", "Fictional"),
         ("FX0625", "USD/LKR on 25 Jun (receipt)", 301.00, "0.00", "Fictional"),
         ("WHT", "WHT on service fees to resident individuals", 0.05, "0.00%", "5 % where the monthly payment exceeds LKR 100,000 (Inland Revenue Act s.85; "
          "IRD circular SEC/2026/E/04)"),
         ("MDR", "Card merchant fee", 0.02, "0.00%", "Fictional")]


def build():
    b = Biz("GC006", CH)
    co = b.co
    b.opening("E01", "2026-04-01", [("1100", "D", c("900,000")), ("3000", "C", c("900,000"))], "Opening balances: bank 900,000; equity")
    b.advance("E02", "2026-04-03", "ADV-0001", "CUS-001", "1100", c("283,200"),
              "Website project for CUS-001 (600,000 + VAT): 40 % advance 283,200.00 received; output VAT 43,200.00 due at receipt", ["SL-03", "IT-01"])
    b.sale("E03", "2026-04-05", "INV-0001", "CUS-002", [dict(desc="SaaS subscription 1 Apr 2026 - 31 Mar 2027", qty=12, price=c(30000), acct="2420")],
           "Annual SaaS subscription billed in advance: VAT on the full invoice now; revenue deferred and released monthly", ["IT-02", "SL-01"])
    b.sale("E04", "2026-04-15", "INV-0002", "CUS-003", [dict(desc="Software development, USD 2,000.00 at 300.00", qty=1, price=c("600,000"), acct="4000", cat="zero")],
           "Export of software development to an Australian client, invoiced in USD: zero-rated (client outside Sri Lanka, paid in foreign currency)",
           ["IT-03", "IT-04"], module=FX, extra_inputs=dict(currency="USD", foreignAmount=200000, rate="300.00"))
    b.sale("E05", "2026-04-20", "WEB-0001", "WEB", [dict(desc="WordPress theme licence", qty=10, price=c(8000), acct="4020")],
           "10 theme licences sold online to local buyers, paid by card", ["SL-01", "IT-05"], payment=[("1200", c("94,400"), None)])
    fee = pct(c("94,400"), 200)
    b.journal("E06", "2026-04-25", [("1100", None, "D", c("94,400") - fee, C_REC), ("6600", None, "D", fee), ("1200", None, "C", c("94,400"))],
              "Card settlement", "Card batch settled net of 2 % fee", ["SL-11"], etype="bank_reconciliation")
    b.sale("E07", "2026-04-30", "INV-0003", "CUS-001", [dict(desc="Website project milestone 1 (design approved), 50 %", qty=1, price=c("300,000"), acct="4000")],
           "Milestone 1 accepted: invoice 50 % of the project", ["IT-01", "SL-01"])
    b.apply_advance("E08", "2026-04-30", "ADV-0001", "INV-0003", c("283,200"), "Apply the 283,200.00 advance to INV-0003", ["SL-03"])
    b.journal("E09", "2026-04-30", [("2420", None, "D", c("30,000")), ("4010", None, "C", c("30,000"))], "SaaS revenue for the month",
              "Release one month of the CUS-002 subscription (360,000 / 12)", ["IT-02"], etype="revenue_release", module="deferred revenue schedules")
    b.purchase("E10", "2026-04-30", "BILL-0001", "SUP-002", [dict(desc="Development work, April", qty=1, price=c("150,000"), cat="outside", acct="6310")],
               "Freelance developer's April invoice (not VAT-registered)", ["IT-06"])
    b.purchase("E11", "2026-04-30", "CPUR-0001", "SUP-003", [dict(desc="Cloud hosting April, USD 100.00 at 300.00", qty=1, price=c("30,000"), cat="outside", acct="6050")],
               "Cloud hosting from a non-resident, charged in USD to the company card: no Sri Lankan VAT", ["IT-07"], payment=("1100", C_EXP))
    b.reject("E12x", "2026-05-05", "supplier_payment", "Pay the freelancer 150,000.00 in full without withholding tax",
             dict(party="SUP-002", bill="BILL-0001", amount=c("150,000"), withholding=None, operationKey="GC006-E12x"),
             "Payment to a resident individual service provider above LKR 100,000 in the month needs 5 % WHT. Nothing is posted.", ["IT-06"], module=WHT)
    wht = pct(c("150,000"), 500)
    b.pay("E12", "2026-05-05", "PAY-0001", "SUP-002", "1100", c("150,000") - wht, [("BILL-0001", c("150,000"))],
          "Pay the freelancer 142,500.00 and withhold 5 % WHT (7,500.00) for the IRD", ["IT-06"], other_lines=[("2180", None, "C", wht)], module=WHT)
    b.close("E13", "2026-04", "2026-05-06", "2026-04-30")
    b.receipt("E14", "2026-05-10", "RCPT-0001", "CUS-003", "1100", c("605,000"), [("INV-0002", c("600,000"))],
              "Koala Web pays USD 2,000.00, converted at 302.50 = 605,000.00: realised exchange gain 5,000.00", ["IT-04"],
              other_lines=[("4600", None, "C", c("5,000"))], module=FX, extra=dict(currency="USD", foreignAmount=200000, rate="302.50"))
    b.sale("E15", "2026-05-20", "INV-0004", "CUS-003", [dict(desc="Software development, USD 1,500.00 at 303.00", qty=1, price=c("454,500"), acct="4000", cat="zero")],
           "Second export invoice, USD 1,500.00", ["IT-03", "IT-04"], module=FX, extra_inputs=dict(currency="USD", foreignAmount=150000, rate="303.00"))
    b.receipt("E16", "2026-05-20", "RCPT-0002", "CUS-001", "1100", c("70,800"), [("INV-0003", c("70,800"))], "CUS-001 pays the INV-0003 balance", ["BR-1"])
    b.journal("E17a", "2026-05-31", [("2420", None, "D", c("30,000")), ("4010", None, "C", c("30,000"))], "SaaS revenue for the month",
              "Release one month of the CUS-002 subscription (360,000 / 12)", ["IT-02"], etype="revenue_release", module="deferred revenue schedules")
    b.purchase("E17b", "2026-05-31", "BILL-0002", "SUP-002", [dict(desc="Development work, May", qty=1, price=c("150,000"), cat="outside", acct="6310")],
               "Freelance developer's May invoice", ["IT-06"])
    b.purchase("E17c", "2026-05-31", "CPUR-0002", "SUP-003", [dict(desc="Cloud hosting May, USD 100.00 at 305.00", qty=1, price=c("30,500"), cat="outside", acct="6050")],
               "Cloud hosting May", ["IT-07"], payment=("1100", C_EXP))
    reval = 150000 * 30500 // 100 - c("454,500")
    b.journal("E18", "2026-05-31", [("1305", None, "D", reval), ("4600", None, "C", reval)], "Revalue INV-0004 at 305.00",
              "Month end: open USD receivable INV-0004 (USD 1,500.00) revalued at 305.00 = 457,500.00: unrealised gain 3,000.00 (reversed on 1 June)",
              ["IT-04"], etype="fx_revaluation", module=FX)
    b.journal("E19", "2026-06-01", [("4600", None, "D", reval), ("1305", None, "C", reval)], "Reverse 31 May revaluation",
              "Reverse the 31 May revaluation", ["IT-04"], etype="fx_revaluation_reversal", module=FX)
    b.pay("E20", "2026-06-05", "PAY-0002", "SUP-002", "1100", c("150,000") - wht, [("BILL-0002", c("150,000"))],
          "Pay the freelancer for May, withholding 5 % WHT", ["IT-06"], other_lines=[("2180", None, "C", wht)], module=WHT)
    b.sale("E21", "2026-06-12", "INV-0005", "CUS-001", [dict(desc="Website project milestone 2 (site launched), 50 %", qty=1, price=c("300,000"), acct="4000")],
           "Milestone 2 accepted: invoice the remaining 50 %", ["IT-01"])
    b.journal("E22", "2026-06-15", [("2180", None, "D", wht), ("1100", None, "C", wht, C_TAX)], "Remit WHT deducted in May",
              "Pay to the IRD the 7,500.00 WHT deducted on 5 May (due by 15 June)", ["IT-06"], etype="tax_payment", module=WHT)
    b.receipt("E23", "2026-06-25", "RCPT-0003", "CUS-003", "1100", c("451,500"), [("INV-0004", c("454,500"))],
              "Koala Web pays USD 1,500.00 at 301.00 = 451,500.00: realised exchange loss 3,000.00 against the invoice rate", ["IT-04"],
              other_lines=[("4600", None, "D", c("3,000"))], module=FX, extra=dict(currency="USD", foreignAmount=150000, rate="301.00"))
    b.journal("E24a", "2026-06-30", [("2420", None, "D", c("30,000")), ("4010", None, "C", c("30,000"))], "SaaS revenue for the month",
              "Release one month of the CUS-002 subscription (360,000 / 12)", ["IT-02"], etype="revenue_release", module="deferred revenue schedules")
    b.sale("E24b", "2026-06-30", "INV-0006", "CUS-001", [dict(desc="Hosting and maintenance retainer, June", qty=1, price=c("25,000"), acct="4000")],
           "Monthly hosting and maintenance retainer, June", ["SL-01"])
    b.purchase("E24c", "2026-06-30", "CPUR-0003", "SUP-003", [dict(desc="Cloud hosting June, USD 100.00 at 301.00", qty=1, price=c("30,100"), cat="outside", acct="6050")],
               "Cloud hosting June", ["IT-07"], payment=("1100", C_EXP))
    return co


def spec():
    co = build()
    return base_spec(
        code="GC-006", name="Pixel Lanka Digital (Pvt) Ltd", folder="gc-006-it-services", co=co, chart=CH,
        blurb="VAT-registered web design and IT company: fixed-price website project with an advance and milestones, annual SaaS billed in advance, "
              "theme licences sold online, software exports in USD, a freelance developer with 5 % WHT, cloud hosting bought from abroad.",
        rates=RATES,
        pl=[("Project and development revenue", ["4000"], "rev"), ("Subscription revenue (SaaS)", ["4010"], "rev"),
            ("Digital product sales", ["4020"], "rev"), ("Exchange gains and losses", ["4600"], "other"),
            ("Freelance developer fees", ["6310"], "opex"), ("Cloud and software subscriptions", ["6050"], "opex"), ("Bank and card charges", ["6600"], "opex")],
        sofp=[("Trade and other receivables", ["1200", "1300", "1305"], "ca"), ("VAT recoverable (input VAT)", ["2300"], "ca"),
              ("Cash and cash equivalents", ["1100"], "cash"), ("Opening equity (capital and reserves at 1 April 2026)", ["3000"], "eq_open"),
              ("Trade and other payables", ["2100"], "cl"), ("Withholding tax payable", ["2180"], "cl"),
              ("Customer advances (contract liabilities)", ["2410"], "cl"), ("Deferred revenue (contract liabilities)", ["2420"], "cl"),
              ("VAT payable (output VAT)", ["2200"], "cl")],
        cf=dict(operating=[C_REC, C_SUP, C_EXP, C_TAX], investing=[], financing=[]),
        profile=[("Name", "Pixel Lanka Digital (Pvt) Ltd (fictional)"), ("Business", "Web design, software development, SaaS and digital products, Colombo"),
                 ("VAT status", "VAT-registered"), ("Functional currency", "LKR; USD invoices converted at the day's rate (fictional rates on the Assumptions sheet)"),
                 ("Period covered", "1 April - 30 June 2026")],
        rules=[SL_COMMON["SL-01"], SL_COMMON["SL-02"], SL_COMMON["SL-03"], SL_COMMON["SL-11"],
               ("IT-01", "Fixed-price project", "Revenue on each milestone the client accepts (50 % / 50 %); the 40 % advance carries VAT at receipt and is "
                "applied to the first milestone invoice.", "SLFRS 15 / s.23", "CA-Q1"),
               ("IT-02", "SaaS billed in advance", "VAT on the whole annual invoice when issued; revenue released 1/12 a month from deferred revenue.",
                "SLFRS 15 / s.23; VAT Act time of supply", "CA-Q2"),
               ("IT-03", "Export of services", "Software development for a client outside Sri Lanka, paid in foreign currency: zero-rated.",
                "VAT Act s.7 (zero rating); IRD notice SEC/PN/VAT/2026-03", "CA-Q3"),
               ("IT-04", "Foreign currency", "USD invoice at the invoice-date rate; difference at receipt is a realised exchange gain/loss; open USD "
                "receivables revalued at month end and the revaluation reversed on the 1st (kept in a separate account 1305).", "LKAS 21 / s.30", "CA-Q4"),
               ("IT-05", "Digital products", "Theme licences sold to local buyers: standard-rated.", "VAT Act", ""),
               ("IT-06", "WHT on freelancers", "5 % WHT withheld when paying a resident individual service provider more than LKR 100,000 in a month; "
                "paid to the IRD by the 15th of the next month. Paying without WHT is refused.", "Inland Revenue Act s.85; IRD circular SEC/2026/E/04", "CA-Q5"),
               ("IT-07", "Foreign digital services bought", "Cloud hosting from a non-resident: no Sri Lankan VAT for a VAT-registered buyer.",
                "VAT (Amendment) Act No. 14 of 2026 (B2B carve-out)", "CA-Q6")],
        out_of_scope=OUT_COMMON,
        questions=[("CA-Q1", "IT-01", "Project revenue on accepted milestones (output method). Acceptable, or should it be recognised over time by effort?", "E07, E21"),
                   ("CA-Q2", "IT-02", "VAT charged on the full annual SaaS invoice on 5 April. Correct time of supply?", "E03"),
                   ("CA-Q3", "IT-03", "Software development for an Australian client paid in USD: zero-rated. Correct?", "E04, E15"),
                   ("CA-Q4", "IT-04", "Month-end revaluation with reversal on the 1st: acceptable? Which exchange rate (CBSL buying / middle)?", "E14, E18, E19, E23"),
                   ("CA-Q5", "IT-06", "WHT 5 % on the freelance software developer: correct rate, threshold and due date?", "E12, E20, E22"),
                   ("CA-Q6", "IT-07", "Cloud hosting paid to a US provider: any VAT or WHT that should apply?", "E11, E17c, E24c")],
        parties=PARTIES,
        gaps=[dict(events=["E04", "E14", "E15", "E18", "E19", "E23"], gap="BookOne has no foreign-currency invoices or revaluation.", waiver="build under Rule Zero"),
              dict(events=["E12x", "E12", "E20", "E22"], gap="BookOne has no withholding-tax handling on supplier payments.", waiver="build under Rule Zero"),
              dict(events=["E09", "E17a", "E24a"], gap="Deferred revenue release schedules are not confirmed in BookOne.", waiver="raise only if the replay differs")],
        workings=[("Realised gain on INV-0002 = USD 2,000 x (302.50 - 300.00)", "2000*({r:FX0510}-{r:FX0415})", 500000, "-{j:E14:4600}", ""),
                  ("Revaluation 31 May = USD 1,500 x (305.00 - 303.00)", "1500*({r:FX0531}-{r:FX0520})", 300000, "{j:E18:1305}", ""),
                  ("Realised loss on INV-0004 = USD 1,500 x (301.00 - 303.00)", "1500*({r:FX0625}-{r:FX0520})", -300000, "-{j:E23:4600}", ""),
                  ("WHT on 150,000 = 5 %", "{r:WHT}*150000", 750000, "-{j:E12:2180}", ""),
                  ("SaaS revenue per month = 360,000 / 12", "360000/12", 3000000, "{j:E09:2420}", ""),
                  ("VAT in the project advance = ROUND(283,200 x rate / (1 + rate), 2)", "ROUND(283200*{r:VAT}/(1+{r:VAT}),2)", 4320000, "-{j:E02:2200}", "")],
    )
