# CHG-20261225-missing-database-rules — Rules that never reached a real installation

Status: done, v2.100.0, migration 117.

- Author/agent and date: Claude (Opus 5.6), 2026-12-25. Owner: "lets start report bundle"; this is its first part. Roadmap item 21.
- Product version: 2.99.1 → 2.100.0, base bf7dbb3. Migration 117. CoreGuard 2.43.1 → 2.44.0.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## CoreGuard impact

- **What was wrong.** The schema push makes each table before its migration runs. A `CHECK` or `UNIQUE` inside `CREATE TABLE IF NOT EXISTS` was then skipped. On a database made the way a real installation makes it, 37 written rules were missing. The roadmap named the `CHECK`s; the comparison also found unique rules.
- **What that allowed.** Two requests at the same moment could both be saved, because the code relies on the database to refuse the second: the same online order, order event or refund, the same request of a connected AI tool, the same advance, or two website orders with one number. No case of this is known.
- **A second fault behind it.** The commerce code looked for the rule's name in the error message. The query library wraps that message, so a refusal would not have been recognised. It now reads the error code and rule name from the cause.
- **Migration 117** adds 20 `CHECK` rules and 19 unique rules by name.
  - Existing rows never stop a start. A `CHECK` applies to new rows at once and to old ones when they pass. A unique rule that old rows break is left out until they are put right. The web log names it.
  - **CG-P01 revision 2** reports any of them that is missing or broken by old rows, so Control Room → Health shows it.
- **Three rules are not the ones first written:**
  - An order line is unique within its order, not its connection. A BookOne website numbers the lines of every order L1, L2, so the old rule would have refused its second order.
  - Register codes, company domains and reconciliation rows are unique among live rows only, because a removed row stays with a void date.
  - Stocktakes may also be by category, which came after migration 075.
- **The lab** now compares every rule written in a migration with the database a first start makes, and fails when one is missing.

## Other changes

- An order sent twice at the same moment: the second request gets the first one's receipt instead of an error.
- A register code or domain that is already used is refused with a sentence that says so.

## Before deploying

Nothing to do. After the start, look at Control Room → Health. If CG-P01 names one of these rules, old rows break it; the message says which table.

## Tests and checks run

Local, on the final code:

- CoreGuard suite, both halves: 513 and 433 passed. In it `missing-rules.postgres` and the CG-P01 detector.
- Lab `migrate`: passed. Fresh schema, all migrations twice (the second time on the owner login), every written rule present, platform checks clean.
- `written-rules` in the lab tests (18 passed), commerce 194 passed, web app unit tests 565 passed.
- 23 posting and stock files on PostgreSQL passed; the 12 golden companies passed.
- Property tests P01 to P13, 200 rounds each: passed. P05 first ran into its 20-minute limit on a fully loaded computer, without a wrong amount; it then passed in four parts of 50 rounds with four seeds. CI runs its 200 rounds with the fixed seed.

Not product faults, found on the way: the backup test wrote a stocktake line with neither product nor description, which migration 117 now refuses (the app never writes one; test data corrected). Three files failed while the login test, which locks every table, ran beside them on one database; alone they pass.
