# CHG-20261210-asset-standard-categories — "Start with the usual categories" for fixed assets

Status: implemented; to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Found in the staging check of v2.53.0 under the owner instruction "ok. proceed" (2026-12-10): a company on the standard chart has no fixed asset, accumulated depreciation or depreciation accounts, so Asset categories had nothing to choose.
- Product version: 2.53.1 → 2.53.2; base 85b5eff. CoreGuard unchanged (2.13.0).
- Design: [ASSETS_MODULE_DESIGN.md](../ASSETS_MODULE_DESIGN.md) phase A (categories).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Area | Now |
|---|---|
| Asset categories | When the company has no categories, a card **Start with the usual categories** with **Add the usual categories** |
| What it adds | Accounts the chart lacks: 1500 Furniture and equipment, 1510 Accumulated depreciation - furniture and equipment, 1520 Motor vehicles, 1530 Accumulated depreciation - motor vehicles, 1540 Computers and IT equipment, 1550 Accumulated depreciation - computers and IT equipment, 6950 Depreciation, 6960 Gain or loss on disposal of assets (classified by the shared `classifiedSeedValues`, as the golden companies' accounts are). An account with the same name and type is reused; a code taken by another account moves to the next free code. Categories: Furniture and equipment (60 months), Motor vehicles (60), Computers and IT equipment (36), straight line. Run again, it adds nothing |
| Code | Pure `planStandardAssetSetup` in `apps/web/src/lib/assets.ts`; action `setUpStandardCategories` in `apps/web/src/app/actions/assets.ts` (module write permission) |

## Effect on existing data

None until a user clicks the button; then only new accounts and categories. Nothing is posted.

## UI/UX impact

Registry Button, `withFormPending`, result toast; `.ux-card` and a new `.asset-lead` text class.

- [x] One primary action; plain words; shown only when it applies (no categories, writing job)
- [x] Says what it adds and that nothing is posted
- [ ] Checked at 1920, 1366×768 and tablet: on staging after the image is published

Shared consumers: none (new action and component).

## CoreGuard impact (required)

No posting. New accounts are ordinary chart accounts; categories only point at them. CG-F01 and CG-F02 compare these cost and accumulated accounts with the register once assets exist, as for any category. No check, guard, ratchet or lock change.

## Evidence

- `packages/auth/test/assets-standard-setup.test.ts` (3), failed first (function missing), now passes: the accounts a seed chart lacks, reuse by name and moving past a taken code, nothing on a second run.
- Workspace `pnpm typecheck` exit 0, `pnpm lint` exit 0, `pnpm test` 10/10 packages green (auth 50 files).

## Known gaps

- The action itself runs only on staging (no local auth database); the planner is unit-tested.
