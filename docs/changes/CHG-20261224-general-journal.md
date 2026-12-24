# CHG-20261224-general-journal — general journal, and a guide for moving a running business to BookOne

Status: ready-for-QA.

- Author/agent and date: Claude, 2026-12-24
- Version: 2.97.0, base `08aa2d0`, master. Roadmap item 18, release S4 (`docs/MOVE_IN_DESIGN.md`)
- QA repository revision: `24625bfbb1dc`; no companion change yet
- Intended behaviour: Accounting → Journal → **New entry** posts a balanced entry with a date, a reason, an optional reference and brand. **Reverse** posts the opposite entry on a date the person chooses, once
- Accounts that BookOne keeps itself are not offered and are refused by the database: money, customers, suppliers, advances, deposits, stock, VAT, registered fixed assets, withholding tax, loyalty points
- Existing behaviour that must remain correct: every other posting; the Transactions page still reverses everything else, and sends a journal entry's reversal to the Journal page
- Actual changed paths: `packages/db/migrations/113_general_journal.sql`, `packages/coreguard` (guard G31), `packages/ledger-core/src/post.ts` (operation kind), `packages/auth/src/permissions` (`accounting.journal.write`), `apps/web/src/lib/general-journal.ts`, `app/actions/general-journal.ts`, `app/actions/record-entry.ts`, `app/actions/workspace.ts`, `app/journal/page.tsx`, `app/journal/new/page.tsx`, `components/journal/*`, `globals.css`, help pages, tests
- Access: new permission `accounting.journal.write`. The Owner, Admin and Accountant jobs have it from this release, in existing companies too; accountants could already post opening balances and Simple Entry. Other jobs get it only when an owner or admin turns it on
- Migration: 113 adds three functions and two triggers. No data changes. Rollback: drop triggers `cg_g31_general_journal` and `cg_g31_no_stock`
- Dependencies, settings, deployment: none
- Known limits: no attachment, no saved templates, no automatic reversal; one brand for the whole entry
- Help: new pages General journal and **Moving a running business to BookOne** (start date, uncounted stock, paper invoices, counting a few items at a time). It describes only what is live
- Next exact action: owner enters April on the testing system

## UI/UX impact and existing-design compatibility

- The form is `FormShell` with `DateField`, `TextField`, `SelectField`, `AmountField` and the opening balances grid. One primary action. Journal page: one primary button, New entry, for people who may write
- Checked at 1366 × 768: form, entry list, reversal row and both help pages; nothing overlaps or is cut off. Fixed on the way: the Credit column of an opened entry was cut off by a table width rule, and the reason was shown twice. The form was not checked on a phone width
- External UX/UXW/WB refs: none assigned; QA companion review pending

## CoreGuard impact

- Added: guard **G31** (`trg_g31_general_journal`, `trg_g31_no_stock`), function `coreguard.general_journal_refusal`, used by both the form and the guard. CoreGuard 2.41.0
- Covered by: G01 to G05 (balanced, positive, own accounts, closed months), G06 (posted lines never change), once-per-form key, one live posting for each entry
- Example worked by hand: electricity 12,000.00 accrued on 31 March and reversed on 1 April: March cost +12,000.00, April cost −12,000.00, accrued expenses back to 0
- Waivers: none

## Checks

- `pnpm lint` and type checks: passed. Unit tests of every package: passed (`packages/auth` 562)
- Full CoreGuard suite on Postgres 16, in three parts: 893 passed, with the new `general-journal-g31.postgres.test.ts` (every kept account on either side, stock, reversal)
- Through the real actions: `coreguard-general-journal-postgres.test.ts` 5 passed (post, refusals, closed month, permission, reverse once); `coreguard-ledger-writers` 9 passed; the 12 golden companies passed
- Lab: fresh database and migrations twice, and the pilot, passed; its guard, detector and golden parts ran as the suites above. Browser lane and property runs are left to CI
- Browser, local build: an unequal entry is refused, cash is not offered, 12,000.00 posted with its reference, reversed once, Reverse no longer offered afterwards
- Not run: QA browser suite; staging check after deployment
