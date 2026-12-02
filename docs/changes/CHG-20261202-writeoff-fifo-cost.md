# CHG-20261202-writeoff-fifo-cost — stock write-offs post at FIFO lot cost

Status: done; CI passed on `2d67114` (Production Check run 46859583191, Docker web image run 46859583174). Staging needs a manual re-pull (no webhook secret). Version: 2.37.2. Committed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-02.
- Product version and base: 2.37.1 → **2.37.2** (patch); base `0eda1e8`.
- QA repository revision and companion change: none. The rule is golden key GC-001 E12 (draft, accountant sign-off pending).
- Owner instruction (2026-12-02): "Yes, fix write-offs", answering "Change stock write-offs to use FIFO cost, as the golden key says?".
- Before/after with an example: lots 1 × 250.00 and 10 × 260.00, product cost 260.00, write off 3. Before: Dr 6800 / Cr 5100 780.00 while the lots fell by 770.00. After: 770.00.

## What changed (companies that cost by FIFO)

- A negative stock adjustment posts the exact total of the lots used, not the rounded average × quantity. The movement and the document line keep the rounded unit cost.
- The product cost is then set to the average of the lots left, as after a sale, so the stock report follows the ledger.
- Lots and on-hand are updated before the journal is written, in the same transaction.

All companies: if the inventory settings cannot be read, the adjustment or transfer now fails. Before, it continued with "allow negative stock".

## Not changed

- Last-cost and average-cost companies, positive adjustments, transfers and sales keep their amounts.
- Write-offs posted before this version are not corrected. That needs the owner's decision.
- **Sales and purchase returns (read in the code, not run):** `commercial-docs.ts` takes the rounded unit cost from the lots and multiplies it by the quantity, so cost of sales can differ from the lots by cents when a sale uses lots with different costs.

## Checks executed (throwaway `postgres:16-alpine`, Windows 11, `--testTimeout=60000`)

- Red on the old code: the FIFO case of `coreguard-stock-documents-postgres.test.ts` got 780.00 instead of 770.00; the new `document-posting.test.ts` case got 770.01 instead of 770.00. The "other costing methods" case passed before and after (regression guard).
- Green: the pilot's `@bookone/auth` files 21/21; all of `@bookone/auth` with the database 265/265, none skipped; `@bookone/accounting` 319/319; `@bookone/coreguard` 137/137. The FIFO case also checks that ledger inventory minus lot value is unchanged and that the Sentinel has 0 findings.
- Web `tsc`: only the 7 known errors in `.next/types` from an earlier local build, none in source.
- Not run locally: lint, web build, Playwright lane (CI ran them); staging retest.

## CoreGuard impact (required when the diff touches the financial surface)
- Financial surface files touched: `apps/web/src/app/actions/inventory.ts`, `packages/accounting/src/engine/document-posting.ts`.
- Behaviour before → after: example above.
- Guards/checks that cover this: CG-L01, I01, I02; unchanged. Guards/checks added: none. No Sentinel check compares ledger inventory with lot value; the new test does.
- Golden events: E12's amount is used in the test; the keys are not edited. Its `knownGaps` note stays until the replay (Step 9).
- Tolerances: none. Waivers used: none. CoreGuard version: 2.0.0.

## UI/UX impact

Not applicable: no screen changes.
