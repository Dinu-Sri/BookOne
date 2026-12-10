# CHG-20261210-stock-levels-cost-label — Stock Levels names the right cost source

Status: implemented; to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Found in the staging check under "redeployed. go ahead" (2026-12-10).
- Product version: 2.53.4 → 2.53.5; base 9bd3149. CoreGuard unchanged (2.13.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

Under FIFO, Stock Levels valued each place correctly (staging: online web 3 × 100 = 300; online web · Damaged 1 × 40 = 40, the written-down lot) but still printed "last purchase" under every unit cost. The note under each cost now follows the costing method: "FIFO lots", "average" or "last purchase" (pure `unitCostSourceLabel` in `apps/web/src/lib/stock-cost-label.ts`).

## Effect on existing data

None; wording only.

## UI/UX impact

- [x] Same cell, same style; one word changes
- [ ] Checked on staging after the image is published

Shared consumers: `StockLevelsList` only.

## CoreGuard impact (required)

None. No valuation, posting or stock movement changes; the figures were already right.

## Evidence

- `packages/auth/test/stock-cost-label.test.ts` (3), failed first (module missing).
- Staging (v2.53.2) Stock Levels: FIFO values 300 and 40 as expected; label said "last purchase".
- Workspace `pnpm lint` exit 0, `pnpm typecheck` exit 0, `pnpm test` green.
