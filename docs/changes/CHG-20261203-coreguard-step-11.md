# CHG-20261203-coreguard-step-11 — Hash chain, the remaining checks

Status: implemented. Pushed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-03. Owner instruction: "lets finish rest of the remaining steps all at once" (2026-12-03).
- Product version and base: 2.42.0 → 2.43.0; base `0a03024`.
- QA repository: no rule or case changed.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What

- Guard G08 (`067_coreguard_hash_chain.sql`): each posted entry gets a SHA-256 chained per company. CG-L13 reports an entry that was changed, deleted or saved without the guards.
- The 18 remaining checks of the guide, each with a detector. All 43 exist.
- The pilot's seed had opening stock without a ledger entry. It now posts one. The bank browser test counts only its own journals.
- `070_coreguard_platform_checks.sql`: the name of the web app's database login (written by `scripts/init-db.ts` at every start) and the search for references across companies.
- CG-P05 is a registry check now. The worker's freshness job runs it, so both jobs agree.
- Browser tests sign in through `apps/web/e2e/login.ts`, which waits for the page load. This race stopped the image build of v2.42.0.

## Stock-cost faults found by CG-I03 and CG-I05, fixed here

The two checks found that the stock lots and the inventory account could differ. All six are fixed for new documents; saved documents do not change.

| Case | Before | After |
|---|---|---|
| Bill with a discount, freight and a service line | Lots at the list price plus a share of the freight that counted the service | Lots at what the journal debits to 5100 |
| Bill approved later, with freight | Freight not in the ledger, only in the supplier's balance; expense always 6800 | Freight in stock; the chosen expense account |
| Goods receipt billed at another price | 2150 cleared at the bill price, so it never closed; lots kept the old price | 2150 cleared at the receipt's value. The difference goes to the lots still in stock (5100) and, for goods already sold, to cost of sales (5000) |
| Order received and billed in parts | Part of the later quantity could be missing from stock | Only what a receipt already put in stock is left out |
| Purchase return, FIFO | Took the oldest lots, credited 5100 at the billed price | Takes the goods of its own bill first; a cost difference goes to 5000 |
| Sales return, FIFO | One new lot at the average cost, dated on the day of the return | The lots of that sale come back at their own cost, the last used first (CA-Q4) |
| Transfer between locations | The lot got today's date and lost its document | Age and document stay |

- A sale now records its document on the lot consumption. Returns of older sales have no such record and keep the old behaviour.
- **For the accountant:** the price difference of goods already sold goes to cost of sales in the month of the bill. It extends BR-5 and is my choice, like CA-Q5 for goods still in stock.
- **Not prevented:** changing the costing method while stock is on hand leaves a real difference between stock and ledger. CG-I03 names it, and the test for it asserts that.

## Decisions and differences from the guide

- **Chain, stricter than Appendix A.067:** a deleted entry is reported. The web login may not run the backfill, which could hide an entry without a seal. The first start with the file seals the existing entries, so the owner runs nothing. `NaN` can be sealed; without that, one old bad amount would stop the migration.
- **S02:** per cash, bank or card account and month, the lines by entry date against the lines by transaction date.
- **A05:** receivable or payable line plus money lines must be the document total.
- **A06:** each advance against its steps, not more used than issued, and the open advances against the account.
- **A07:** money in recorded by hand with a revenue line, same amount and name as an invoice of the same day ± 1.
- **I03:** high for FIFO. For average and last cost a warning, because BookOne posts no revaluation. Allowed difference: half a cent per piece received and per movement of a part of a piece. Goods received without a ledger entry are left out.
- **I04:** negative stock is high when the company blocks it, else a warning. `SAMPLE-` products are exempt.
- **I05:** by quantity per order or receipt.
- **T01/T02:** per month. Allowed besides documents: opening balances, entries between the two VAT accounts, and entries against cash or bank only.
- **L06:** reads through a SECURITY DEFINER function, because row-level security hides such rows from the monitor login.
- **L12:** matches the audit row by record, source or the same database time; judged from the first start with 064.
- **P03:** stays red until the Step 12 logins are used. No recorded login is a finding, not a pass.

## Limits

- Alert emails: the worker already sends a new critical finding (at most 1 per company per hour) and the 08:00 digest. Email is off until the owner sets the keys, so "emails arrive on staging" is **not verified**.
- `verify_chain()` on staging is **not verified**; it runs with the next deployment.
- Existing companies may get new findings. They are then real differences or a check to correct; nothing is repaired automatically.

## UI/UX impact

Health check: one more guard in the list ("G08"). No layout change. Not checked on screen.

## Checks executed

Throwaway container `postgres:16-alpine`, Windows 11.

- Type checks of all packages and apps: no errors.
- Package tests with Postgres: ledger-core 23, accounting 320, db 5, agent-bridge 167, coreguard worker 28, auth 313, coreguard 241. All passed.
- `pnpm coreguard:pilot` with the browser lane, empty database, fresh web build: passed. Sentinel 0 findings on the seeded companies; Playwright 10 of 10.
- Earlier runs of this pilot failed and were fixed, not waived: CG-I03 on the pilot seed, CG-I03 on 6 of 43 writer tests (the stock-cost faults above), and the bank browser test that counted the seed's new entry.
- Ledger writer snapshots: two changed, each difference reviewed by hand against the table above.
- Gate passed. CI of `6808b23` failed: the lab found CG-P03 on its own migration test (superuser login, three tables without row-level security). No image was published for v2.43.0. Fixed by Step 12 (CHG-20261203-coreguard-step-12).
- QA cases: none exist for these checks (bookone-qa).

## CoreGuard impact (required when the diff touches the financial surface)

- Financial surface files touched: `packages/coreguard/**`, `packages/db/migrations/067_coreguard_hash_chain.sql`, `070_coreguard_platform_checks.sql`, `scripts/init-db.ts`, `packages/accounting/src/engine/document-posting.ts`, `apps/web/src/app/actions/commercial-docs.ts`, `apps/web/src/lib/inventory-costing.ts`.
- Behaviour before → after: before, a posted entry of 100.00 changed to 90.00 with the triggers off was found only if it no longer balanced; after, CG-L13 names it. Posting changes only as in the table above. Example (GC-001 E06): 50 fans received at 1,000.00 and billed at 1,020.00 before: Dr 2150 51,000.00, so 2150 stayed 1,000.00 in debit; after: Dr 2150 50,000.00, Dr 5100 1,000.00, and the lots cost 1,020.00.
- Guards/checks that cover this: G01 to G11; CG-P01.
- Guards/checks added or changed: G08; CG-L06, CG-L09, CG-L11, CG-L12, CG-L13, CG-S02, CG-S04, CG-A05, CG-A06, CG-A07, CG-I03, CG-I04, CG-I05, CG-T01, CG-T02, CG-P03, CG-P04, CG-P05, all at revision 1.
- Golden events: the amounts of GC-001 E05, E06, E07, E09 and E24 (draft key) are asserted in `packages/auth/test/coreguard-stock-costs-postgres.test.ts`. The replay is Step 9.
- Red evidence: the detector tests failed with "not registered" before the checks existed. The test with a `NaN` amount failed on the first version of 067. All 8 stock-cost tests failed before the fix, for example `debit 2150 51000.00` instead of `50000.00`.
- CoreGuard version: 2.4.0 → 2.5.0.
- Waivers used: none.
