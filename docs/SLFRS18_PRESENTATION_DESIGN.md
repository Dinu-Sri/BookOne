# Financial statements under SLFRS 18: design

> Status: built in v2.102.0 (FS1 to FS3); the questions in section 7 are open. Written 2026-12-24 from the owner's instruction: the structure of the financial statements changes from LKAS 1 to SLFRS 18.
> Rule Zero: this changes what every report adds up, so the checks in section 6 and their tests come before code.

## 1. What changes, and when

- IFRS 18 replaces IAS 1 for annual periods beginning on or after **1 January 2027**, with restated comparatives and earlier application permitted (ifrs.org). CA Sri Lanka lists **SLFRS 18 Presentation and Disclosure in Financial Statements** under its new standards (casrilanka.com, Accounting Standards page).
- **Effective date: 1 January 2027 (stated by the owner, 2026-12-25).** To confirm with the expert: the gazette. CA Sri Lanka's page gives no date, and the gazette could not be read on 2026-12-24.
- With a 31 March year end, the first year is **1 April 2027 to 31 March 2028**, with 2026/27 restated beside it. With a 31 December year end, it is 2027, with 2026 restated.
- **SLFRS for SMEs is a separate standard.** BookOne's statements say "in the format of SLFRS for SMEs", which many BookOne customers use. A new edition of the IFRS for SMEs applies from 1 January 2027 too. Whether it takes over IFRS 18's layout, and Sri Lanka's date for it, are **to confirm**. So the layout is a company setting, not one replacement for everyone.

## 2. Today

`packages/accounting/src/professional-statements.ts` makes the four statements in one layout for every company. It chooses an account's line partly from words in its name. Against IFRS 18:

| Today | IFRS 18 (EY, *A closer look at IFRS 18*, April 2026) |
|---|---|
| Other income, interest received included, is above operating profit | Income from cash and cash equivalents is **investing** (paragraph 53(b)), below operating profit |
| No subtotal between operating profit and profit before tax | **Profit before financing and income taxes** is required |
| Finance costs are found by name, bank charges among them | Interest on loans, leases and trade payables is **financing**. Bank charges: to confirm |
| Interest paid is inside operating cash flows | Interest paid is **financing**; interest and dividends received are **investing** (LKAS 7 as amended) |
| Goodwill is inside intangible assets | Goodwill has its own line (paragraph 103(d)) |
| Comparatives: the previous period in the same layout | The year before the first year is restated, with a **reconciliation line by line** between the old and new layout |

## 3. Rules

1. **Company setting "Accounting standard"** (Company → Accounting): SLFRS for SMEs, full SLFRS, or SLFRS for Smaller Entities. The recommended default stays SLFRS for SMEs until the expert says otherwise.
2. For full SLFRS the period decides the layout: LKAS 1 for years that begin before the effective date, SLFRS 18 from then. A company may choose to apply it early.
3. **Every income and expense account has a category**: operating, investing, financing, income tax or discontinued. BookOne proposes it from the account's purpose; the accountant can change it. Anything without a clear answer is operating, which is IFRS 18's own remainder category. Names stop deciding.
4. Exchange differences follow the item that caused them (needs roadmap item 9, foreign currency).
5. The books do not change. This is presentation only: no journal, balance or tax figure moves.
6. A company whose main business is lending or investing has different rules. BookOne says so and does not present the SLFRS 18 layout for it.

## 4. Statement of profit or loss, by function

Revenue; cost of sales; **gross profit**; other operating income; distribution costs; administrative expenses; other operating expenses; **operating profit**; income from investments and cash; **profit before financing and income taxes**; interest on borrowings and leases; other financing costs; **profit before tax**; income tax; **profit for the period**; other comprehensive income.

## 5. Screens

- Reports: the same page and print, in the company's layout, with the layout named in the heading and the notes.
- Chart of accounts: the category of each income and expense account, with a list of the accounts BookOne was unsure about.
- First year: a printable reconciliation of the comparative year.
- Notes: the nature of expenses shown by function (depreciation, staff costs, stock write-downs), and a place to describe management's own performance measures if a company publishes any.

## 6. CoreGuard (before code)

- **Check, high:** profit for the period is the same in both layouts and equals the ledger, for every period.
- **Check, high:** every income and expense account with a balance is on exactly one line.
- **Check, warning:** an account whose category was proposed but not confirmed, in a year about to be closed.
- **Tests:** a golden company with loan interest, bank interest, bank charges, a lease and an asset sale: both layouts and the reconciliation, worked by hand and certified by the expert.

## 7. Questions for the expert

1. The gazette of SLFRS 18 in Sri Lanka (the owner gave the date, 1 January 2027), and the changed LKAS 7 and LKAS 8.
2. SLFRS for SMEs: the date of the new edition in Sri Lanka, and whether its layout follows SLFRS 18.
3. Bank charges, card fees and overdraft interest: operating or financing?
4. Does the Inland Revenue Department expect a changed layout with the return?

## 8. Releases

| Release | What |
|---|---|
| FS1 | The setting, account categories, checks |
| FS2 | The SLFRS 18 profit or loss, cash flow classes, goodwill line, print and export |
| FS3 | Restated comparative with the reconciliation, notes |

Good order: the setting and categories before the first SLFRS 18 year begins, so entries are classified from the first day.

## Sources

- https://www.ifrs.org/issued-standards/list-of-standards/ifrs-18-presentation-and-disclosure-in-financial-statements.html
- https://www.ey.com/en_gl/technical/ifrs-technical-resources/applying-ifrs-a-closer-look-at-ifrs-18-updated-april-2026
- https://www.casrilanka.com/casl/index.php?option=com_content&view=article&id=235&Itemid=339&lang=en
- https://www.ifrs.org/issued-standards/ifrs-for-smes.html
