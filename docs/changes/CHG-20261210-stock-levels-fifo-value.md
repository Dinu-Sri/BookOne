# CHG-20261210-stock-levels-fifo-value — Stock Levels values FIFO stock by its own lots

Status: ready-for-QA.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10.
- Product version: 2.51.4; base 9e115f8 (v2.51.3) on master. CoreGuard unchanged (2.11.0).
- Source: staging check of stocktake posting (CHG-20261210-stocktake-staging-wording, known gap). Under FIFO the written-down damaged unit (lot at LKR 40) showed LKR 95.71, the product-wide average of all open lots, because every row was qty × product cost.
- Intended behaviour:
  1. FIFO: each Stock Levels row (product at a place) is valued by the open lots at that place; unit cost shown = value ÷ quantity. Quantity with no lot at that place (legacy stock) uses the product cost.
  2. Weighted average and last cost: unchanged, qty × product cost.
  3. The column says "Unit cost" under FIFO and average ("Last cost" under last cost), and the note under the table explains the method in use.
- Existing behaviour that must remain correct: quantities, on-rent/repair/wash figures, low-stock filter, location scope, sorting. No posting, ledger or stock movement changes; read-only screen.
- Changed paths: `apps/web/src/lib/stock-level-value.ts` (new pure helper), `apps/web/src/app/actions/inventory.ts` (`listStockLevels`), `apps/web/src/app/inventory/levels/page.tsx`, `apps/web/src/components/inventory/stock-levels-list.tsx`, `packages/auth/test/stock-level-value.test.ts`.
- Checks executed: `stock-level-value.test.ts` failed first (module missing), then 4/4 passed; workspace lint, typecheck and test; CoreGuard gate.
- Known gaps: not seen in a browser locally (Docker Desktop not running); to be checked on staging after redeploy (expected: online web 3 × 100 = 300, "online web · Damaged" 1 × 40 = 40).

## UI/UX impact

- Text in an existing table header and note; no layout change. Checklist: [x] plain words, [x] registry controls unchanged, [x] no new controls; layout to be confirmed on staging at 1920, 1366×768 and tablet.

## CoreGuard impact

- Financial surface touched: none that writes. Read-only display of stock value. Guards that still apply unchanged: CG-I08 (a posted stocktake's documents match its count) and the FIFO lot checks in ledger-core `recordCostLayer`/`recordCostConsumption`; the screen now reads the same open lots those guards protect. Before → after (LKR, staging example): damaged unit 95.71 → 40.00; good units at online web 287.13 → 300.00.
