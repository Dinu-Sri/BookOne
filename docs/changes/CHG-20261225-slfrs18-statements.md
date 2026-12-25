# CHG-20261225-slfrs18-statements — Financial statements under SLFRS 18

Status: done, v2.102.0.

- Author/agent and date: Claude (Opus 5.6), 2026-12-25. Roadmap item 20, releases FS1, FS2 and FS3 together. Design: docs/SLFRS18_PRESENTATION_DESIGN.md.
- Product version: 2.101.0 → 2.102.0, base a0237a9. Migration 119. CoreGuard 2.46.0 (87 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## CoreGuard impact

- **Presentation only.** No entry, balance, tax figure or posting rule changes. No new guard.
- **CG-S05 (new, high):** an amount on a heading account, or on an account of a type the statements do not know. Such an amount is on no line, in either layout.
- **CG-S06 (new, warning):** an account used in a year reported under SLFRS 18 whose category no person confirmed. Follows the company's own financial year.
- **Same profit in both layouts** is a property of the code, not of the data, so a test proves it: every account is on exactly one line, and both layouts give the ledger's profit. The report itself also compares its profit with the ledger.
- Constraints: `statement_settings_standard_check`, `statement_settings_early_check`, `accounts_statement_category_check`.
- The tests of the rules and the layout were written before the code that uses them.

## What changed

- **Company → Accounting:** SLFRS for SMEs (default, as today), full SLFRS or SLFRS for Smaller Entities. Full SLFRS uses LKAS 1 for years that begin before 1 January 2027 and SLFRS 18 from then, or earlier if the company chooses.
- **Account categories:** operating, investing, financing, income tax or discontinued operation. BookOne proposes one and marks those it is not sure of. The clear ones are confirmed together, the others one by one.
- **SLFRS 18 layout:** the two required subtotals in profit or loss, interest paid in financing and interest and dividends received in investing in the cash flows, and a line for goodwill. Also in the side-by-side report, print, Excel and the AI tools.
- **First year:** last year in both layouts, with the accounts that moved, on the screen, in print and in Excel.
- **Printed statements:** the second signature is now "Director / Secretary" (owner request), because a company can have one director and a secretary. This is the one change every company sees.
- **Companies that do not change the setting see the same figures and layout as before.**

## Also in this release

- **Document Inbox, a bill that could never be approved:** when it was not known whether a bill was paid, or whether it was for goods or a service, BookOne showed a preview and an Approve button, and then refused the approval without a word. Now it asks the question first. Nothing posts that did not post before. Found by the CI of 2.101.0, whose browser test failed on it twice; the server there reads files with the test reader, which leaves both unknown.
- **Document Inbox:** when BookOne refuses a preview or an approval, the page says why.
- **Test cleanup** removes Document Inbox rows. The pilot could not delete its people without it.

## UI checklist

Screens: Company → Accounting (new), Reports, print. Shared consumers: `CompanyTabs`, `SelectField`, `PagedTable`, `StatementTable`.

- [x] One purpose sentence and one primary action on each card
- [x] No ids or enums; accounts as "6100 · Rent"
- [x] Only applicable controls: categories, main business and early start show for full SLFRS only
- [x] Registry fields only
- [x] Checked at 1920, 1366×768 and 768×1024 in the browser spec, and by looking at the pictures

## Layout faults found by looking at the pictures, and fixed

- At 768 the Confirm buttons of the categories were behind the edge of the card. The browser spec now checks it.
- The cards of Company → Accounting touched each other and the title.
- A company without figures last year got an empty page "Restated comparative figures". It is left out now.

## Tests and checks run

| Check | Result |
|---|---|
| Full CoreGuard suite on Postgres | 442 + 523 passed |
| Golden companies | 12 passed; their amounts did not change |
| Posting tests on Postgres, and the app logins | 146 and 7 passed |
| Unit suites of 13 packages | 1,581 passed |
| Types of the web app and 20 package tasks | no errors in our source |
| Browser, with CI's environment | accounting-standard, department-moves, reports-by-part, departments passed |
| Property tests | all passed, 200 rounds each; P01, P04 and P05 as four runs of 50 rounds with different seeds |
| Lab: first start and later start on an empty database | passed: every migration twice, every written rule present, platform checks clean |

New tests: `slfrs18.test.ts`, `slfrs18-statements-postgres.test.ts`, `CG-S05.test.ts`, `CG-S06.test.ts`, `coreguard-accounting-standard.spec.ts`; one each in `issues.test.ts` and `qa-1126-permission-gates.test.ts`. The inbox browser test now saves a bill as "Unknown" and answers the question.

After the push, CI failed on the custom-bank browser test: the new accounting-standard test left 88,500 on the bank account whose balance that test checks. Only the test changed: it has its own money account now. Before that push the browser tests had run in groups, not all in CI's order.

## Not done

- The questions for the expert in section 7 of the design are open: the gazette, the new edition of SLFRS for SMEs, bank charges, and the Inland Revenue Department.
- Exchange differences follow the item that caused them once foreign currency exists (roadmap item 9).
- A golden company for this layout needs amounts certified by an accountant.
- Notes on expenses by nature and on management's own performance measures.
