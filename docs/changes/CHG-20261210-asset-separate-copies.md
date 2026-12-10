# CHG-20261210-asset-separate-copies — Add many separate assets in one save

Status: implemented; to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instruction (2026-12-10): "we may need to see how its practical in asset adding page as well by adding so many assets directly and through purchase as well."
- Product version: 2.53.6 → 2.54.0; base 135602c. CoreGuard unchanged (2.13.0).
- Design: [ASSETS_MODULE_DESIGN.md](../ASSETS_MODULE_DESIGN.md) §8 (one tag per item, needed for labels and verification in phase B–C).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Area | Now |
|---|---|
| `addAssetFromPurchase`, `addOpeningAsset` | New `copies` (1–200, default 1). Cost, residual and depreciation to date are totals split with `splitAmount` (cents exact, odd cents on the first). Each copy is its own asset with its own tag, all in the same database transaction and the same `oncePerForm` key. Returns `tags` |
| Opening assets posted against equity | One opening entry for the totals (memo "Opening assets NAME × N"); every copy points to it |
| Forms | **Separate assets** field with the share shown ("10 assets with their own tags, about LKR 15,000.00 each"); Cost and Depreciation to date become "of them all"; serial is hidden for copies; the toast names the tag range |
| Refusal | "The cost is too small to share between N assets." when a copy would cost nothing |

## Effect on existing data

None. Existing callers (golden driver, screens) send no `copies` and get one asset as before.

## UI/UX impact

- [x] Registry TextField/AmountField; help text explains units vs separate assets
- [ ] Checked on staging after the image is published

## CoreGuard impact (required)

Register writes change (more rows per save); posting is unchanged for purchases and one entry per save for opening assets, as before.

- CG-F01 (register cost = cost account) and CG-F05 (assets from one entry ≤ what it capitalised) group by account and by entry, so N assets sharing one entry are checked as a whole: the new Postgres test runs the full sentinel after each case with no findings.
- G17 (asset register guards) unchanged: `COREGUARD_REQUIRE_POSTGRES=1` assets-g17 8/8.
- Golden replay with the pilot database: `coreguard-golden-postgres` + the new test 15/15.
- `apps/web/src/app/actions/assets.ts` is on the financial surface.

## Evidence

- `packages/auth/test/asset-copies.test.ts` (4), failed first (no `splitAmount`): even split, odd cents first, always adds back, one share.
- `packages/auth/test/assets-copies-postgres.test.ts` (3, `COREGUARD_PILOT=1`), failed first (one asset of 100.00 instead of three; one of 150,000 instead of ten; no refusal): three laptops owned before BookOne → one opening entry, three tags, 33.34/33.33/33.33 with 3.34/3.33/3.33 depreciation; ten chairs from one cash purchase to 1500 → ten assets of 15,000, then nothing left to add; too small a cost refused. Sentinel clean after each.
- Workspace `pnpm lint` exit 0, `pnpm typecheck` exit 0, `pnpm test` 10/10 packages green.
