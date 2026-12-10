# CHG-20261210-fixed-assets-menu — Fixed assets gets its own main menu

Status: implemented; screens to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instruction: "we need a separate module for fixed asset right? for its all screens? in this case, in our menu its a major module with its own sub menu items. right" and "ok. proceed" (2026-12-10).
- Product version: 2.53.0 → 2.53.1; base 187a232. CoreGuard unchanged (2.13.0).
- Design: [ASSETS_MODULE_DESIGN.md](../ASSETS_MODULE_DESIGN.md) section 5 (screens); later phases add their items to this menu (locations, labels and scan, verification rounds, maintenance, licences).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Area | Now |
|---|---|
| Menu | New main menu **Fixed assets** (suite `assets`, after Inventory) with **Asset register** (`/assets`), **Add asset** (`/assets/new`), **Depreciation** (`/assets/depreciation`), **Disposals** (`/assets/disposals`), **Asset categories** (`/assets/categories`). The single item under Accounting is gone. The whole menu is hidden when the module is off (`suiteModuleKey('assets')`) |
| Company | **Asset Settings** (`/company/assets`): when depreciation starts and the tag prefix, moved from the categories screen. Hidden when the module is off |
| Add asset | Without a purchase chosen it lists the purchases still to add, then the form for an asset owned before BookOne |
| Depreciation | Without a month in the link it opens on the next month due |
| Disposals | New list of every disposal (date, asset, what happened, units, cost, depreciation, proceeds, gain or loss) with totals; `listDisposals` read action |
| Access | One permission, `assets.register`, as before: the new labels follow the job's **Fixed assets** level (`accessByLabel`), `navHrefToPermissionPrefix` and `screenKeyFromHref` map `/assets/*` and `/company/assets` to it. Menu hints for each item |
| Docs | `accounting/fixed-assets.mdx` names the new menu items |

## Effect on existing data

None: no migration, no posting change.

## UI/UX impact

Registry controls only; existing `.ux-*` and `.asset-*` classes; each page highlights its own menu item.

- [x] Purpose sentence and one primary action per view
- [x] Sentence case; money with 2 decimals; amounts right-aligned
- [x] Only applicable actions; empty states say what to do next (no categories → Asset categories; no disposals → open an asset in the register)
- [ ] Checked at 1920, 1366×768 and tablet with the layout check: on staging after the image is published

Shared consumers: `filterVisibleSuites` (one more suite, filtered like Inventory; Asset Settings filtered in Company), `navHrefToPermissionPrefix`, `screenKeyFromHref`, `getTenantInfo` access labels.

## CoreGuard impact (required)

No money, stock, tax, ledger or period behaviour changes. The new read action `listDisposals` in `apps/web/src/app/actions/assets.ts` (financial surface) only reads `asset_disposals`, which guard G17 keeps append-only; CG-F06 still checks every disposal against its entry. No check, guard, ratchet or lock change.

## Evidence

- New `packages/auth/test/assets-nav.test.ts` (3): menu shown with its five items and Asset Settings when the module is on, hidden when off, hidden without the permission, every label and path maps to `assets.register`. Written after the code, so mutation-checked: removing the suite's module key and removing the path mapping each made one test fail; restored.
- Web typecheck clean; auth package 49 files green (nav hints for every item).
- Workspace `pnpm typecheck` exit 0, `pnpm lint` exit 0, `pnpm test` 10/10 packages green (auth 49 files).

## Known gaps

- Screens not yet checked in a browser (staging, after deploy).
