# CHG-20261225-reports-by-part — Profit by location, brand and department

Status: done, v2.100.0.

- Author/agent and date: Claude (Opus 5.6), 2026-12-25. Owner: "check if we can get reports based on brand, location, department as well. it is a requird feature". Roadmap items 14 (DP2) and 19. Design: docs/DEPARTMENTS_DESIGN.md.
- Product version: 2.99.1 → 2.100.0, base bf7dbb3. No migration of its own. CoreGuard 2.44.0 (84 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## CoreGuard impact

- **Posting changes only where a document line names its own department.** Its income, cost of sales or expense lines carry it. Amounts per account, VAT and totals stay the same, and a document without line departments posts exactly as before (`line-departments.test.ts`).
- **One rule for where an amount belongs**, in `packages/coreguard/src/sql/profit-lines.ts`. The reports and the check read the same text.
  - Location: the line's own, else the entry's, else the transaction's.
  - Brand: the same order, then the brand of the location.
  - Department: only the line's own, because the ledger keeps departments on income and expense lines.
  - What has none is shown in its own column ("No location"), never left out.
- **CG-D01 (new, high):** month by month, all parts together must equal the company's profit in the ledger.
- **On the screen:** the report also reads the company's profit without looking at any part and shows whether the two agree.
- **Access:** a person limited to some shops sees their shops and what belongs to none, the same rule as the dashboard.

## What changed

- **Reports → Profit side by side:** a column for each location, brand or department, and a total. A line opens to its accounts. Sub-departments are inside their department or in their own columns.
- **Profit or loss and the general ledger list** can be limited to one location, brand or department. The other statements stay the whole company's.
- **Documents:** a Department on each line while the company tracks departments; empty means "As the document". Drafts, orders, conversions and returns keep it. A bill keeps it when it is approved.
- **Print** (landscape, six columns a page) and **Excel** follow what is on the screen.

## UI checklist

Screens: Reports (side by side, profit or loss, general ledger list), the report print page, line items on sales and purchase documents. Shared consumers: `DocumentLinesEditor` (invoice, quotation, order, returns, purchase documents), `DepartmentField`, `StatementTable`, `PagedTable`.

- [x] Purpose sentence and one primary action (Print or save PDF); the print page has one blue button
- [x] No ids or enums; the accounts behind a line are folded
- [x] Only applicable controls: a part the company does not use has no filter; departments show only while tracked
- [x] Money with 2 decimals, negatives in brackets; the check says "The total is the company's profit"
- [x] Empty state says what to do next
- [x] Registry `SelectField` only; the ledger list is paged 10 rows a page
- [x] Checked at 1920, 1366×768 and 768×1024 in the browser specs, and by looking at the pictures

Found by looking at the pictures, and fixed:
- On a tablet the fixed Total column covered the shops. It scrolls with them now.
- The comparison heading of profit or loss cut off its own column at 1366 (older fault).
- The department of a line pushed the remove button out of view at 1366.
- The print page's button had no style (older fault).

The specs now check the first two of the new faults: that no shop is covered, and that the remove button is in view.

Not done: the expense, sales and stock reports have no location, brand or department filter yet; the till has no department per line.

## Tests and checks run

Local, on the final code:

- CoreGuard suite, both halves: 513 and 433 passed, with the CG-D01 detector.
- Accounting 426 passed (`split-statement` 7, `line-departments` 4); commerce 194; ledger-core 19; web app unit tests 565.
- 23 posting and stock files on PostgreSQL passed, `reports-by-part` (5) among them; the 12 golden companies passed.
- Property tests P01 to P13, 200 rounds each: passed. P05 first ran into its 20-minute limit on a fully loaded computer, without a wrong amount; it then passed in four parts of 50 rounds with four seeds. CI runs its 200 rounds with the fixed seed.
- Browser, production build: `coreguard-reports-by-part` and `coreguard-departments` passed at 1920, 1366 and 768.
- Lint and type checks: 20 packages clean; the web app has only the old errors in `.next/types`.

Not product faults, found on the way: the backup test wrote a stocktake line with neither product nor description, which migration 117 now refuses (the app never writes one; test data corrected). Three files failed while the login test, which locks every table, ran beside them on one database; alone they pass.
