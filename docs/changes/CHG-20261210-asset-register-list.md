# CHG-20261210-asset-register-list — Asset register and Disposals on the Products list pattern

Status: implemented; to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instruction: "make the register tables to screen to looks like product screen in inventory module, with relevent filtering and sorting, pagination, no headings, print and view access likewise things as well" (2026-12-10).
- Product version: 2.53.2 → 2.53.3; base 45e2ce7. CoreGuard unchanged (2.13.0).
- Pattern: docs/LIST_TABLE_UX_GUIDE.md sections A–G and checklist I; reference screen `components/inventory/product-list.tsx`.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Area | Now |
|---|---|
| Asset register (`/assets`) | `party-workspace` list, no page heading (screen-reader title only), no side panel. Toolbar: live search (tag, name, category, serial, purchase document; `q`), **Status** (In use, Disposed, All assets), **Category**, `DateRangePicker` on the date bought, **Print**, **Run depreciation for …** when due, **Add asset**. Sortable headers (Tag, Name, Category, Bought, Units, Cost, Depreciation, Book value, Status), 10 a page, footer `n total · page x of y · cost · depreciation · book value` for what is shown. Row: eye quick view (snapshot dialog: cost, depreciation, book value, method and life, last month posted, residual, serial, source) and a portaled **Actions** menu (Open asset and schedule; Sell or write off; Edit name, serial or note; Remove from the register with ConfirmDialog). "N purchases are posted to an asset account but not yet in the register" note links to Add asset |
| Disposals (`/assets/disposals`) | Same chrome: search, **What happened** filter, date range on the disposal date, Print, sortable columns, 10 a page, gain-or-loss total, Actions → Open asset |
| Print (`/assets/print`, `?list=disposals`) | The register or disposals with the screen's filters and sort, company, date and filter line, column totals; opens in a new tab; Save as PDF |
| View access | A read-only job (or the module off) sees no Add asset, Run depreciation or write actions in the menu; quick view, open and print stay |
| Shared filter | Pure `apps/web/src/lib/asset-list.ts` (`filterAssetList`, `filterDisposalList`, `listTotals`) used by the screens and the print, so a print matches the screen; `apps/web/src/lib/asset-rows.ts` maps register rows |
| Docs | `accounting/fixed-assets.mdx` section "The Asset register" |

## Effect on existing data

None (screens only).

## UI/UX impact

LIST_TABLE_UX_GUIDE checklist I: 1 toolbar ✓, 2 search by number and name ✓, 3 DateRangePicker ✓, 4 sortable headers with icons ✓, 5 10 a page ✓, 6 view icon and Actions on one line ✓, 7 Actions portaled, 220 px, z-index 300 ✓, 8 ConfirmDialog for remove ✓, 9 no page header on the list ✓, 10 forms keep `party-back-btn` ✓. Registry SelectField for the filters; no native select or date input.

- [x] Empty states: "No assets yet" (what to do first) vs "No matches" (change the filters)
- [x] Money with 2 decimals, right-aligned; totals of what is shown
- [ ] Checked at 1920, 1366×768 and tablet: on staging after the image is published

Shared consumers: none changed (new components; `DateRangePicker`, `ConfirmDialog`, `party-*` and `doc-action-*` classes used as on other lists).

## CoreGuard impact (required)

No money, stock, tax, ledger or period behaviour changes: read-only list and print over `listAssets` and `listDisposals`; the only write in the menu is the existing `removeAsset` (refused by guard G17 for an asset with history). No check, guard, ratchet or lock change.

## Evidence

- `packages/auth/test/asset-list.test.ts` (6), failed first (module missing): default In use and newest first, search fields, status/category/date filters, sorting both ways, totals to the cent, disposal filters.
- Workspace `pnpm lint` exit 0, `pnpm typecheck` exit 0, `pnpm test` 10/10 packages green (auth 51 files).

## Known gaps

- Asset categories keeps its table and form on one screen (few rows); it can move to the same list chrome later.
