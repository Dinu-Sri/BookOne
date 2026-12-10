# CHG-20261210-asset-tracking — Where assets are, who has them, moves between brands

Status: implemented; to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Phase B of [ASSETS_MODULE_DESIGN.md](../ASSETS_MODULE_DESIGN.md) (§3–4, 8, 9, §11 phase B, §12 decisions). Owner decisions 2026-12-10: the custodian signs on their phone in phase B; a move between brands posts a brand transfer entry at book value on the move date, same accounts, no gain or loss, depreciation from the next month to the new brand, moves within a brand post nothing.
- Product version: 2.54.0 → 2.55.0; base c5cbdd0. CoreGuard 2.13.0 → 2.14.0.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.
- Phase B is released in two parts: this one (places, custodians, signatures, moves, history) and v2.56.0 (photos and files, QR and barcodes, labels, scan page).

## What changed

| Area | Now |
|---|---|
| Migration `079_asset_tracking.sql` (idempotent, SQL only) | `asset_areas`, `asset_departments`, `asset_codes` (random QR code per asset, retired codes kept), `asset_acceptances` (signing links), `asset_events` (append-only history), `asset_files` (for v2.56.0); `assets` gains `brand_id`, `area_id`, `custodian_party_id`, `custodian_department_id`, `assigned_on`. Brands of existing assets come from the brand on their cost line; every asset gets a code |
| Guard G18 | Asset places: an asset at a location of a brand has that brand; its area is in its location; custodian is a person or a department, not both. History, codes and signatures are append-only (a signature is set once) |
| `actions/asset-tracking.ts` | `moveAsset`, `assignAsset`, `returnAsset`, `signingLink`, `saveAssetArea`, `saveAssetDepartment`, `getAssetPlaces`, `getAssetHistory`; public `getAcceptance`, `acceptAssets` for the signing page |
| Brand transfer | A move to another brand's location posts `asset_brand_transfer`: Dr cost (new) / Cr cost (old), Dr accumulated (old) / Cr accumulated (new), book value as at the move. Refused before the asset was bought, before a month already depreciated, or while earlier months are not depreciated |
| Depreciation and disposal | Depreciation lines carry brands: expense to the brand that held the asset at the start of the month, accumulated to the current brand. Disposal lines carry the asset's brand. Removing an asset or reversing its purchase is refused once a brand transfer exists; a transfer entry itself cannot be reversed (move back instead) |
| Screens | Asset page: **Where and with whom** panel (Move, Assign, Return, signing link with QR) and **History** table. Register: **Where** and **With** columns, Location filter, row action "Move, assign or return". New **Fixed assets → Areas and departments**. Public signing page `/accept/<tenant>/<token>` (signature pad, works on a phone without logging in, link valid 7 days) |

## Effect on existing data

Existing assets get a brand from their cost line, a QR code and no place; nothing is posted. Phase A depreciation was posted without brands; a tenant whose cost lines carry a brand may therefore show the expense of past months on no brand. The module was released this week and is off by default, so this is expected to be empty; CG-F09 does not look at depreciation.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] No page headings on sub screens (sr-only `h1` on Areas and departments)
- [x] Register keeps LIST_TABLE_UX_GUIDE behaviour (search, filters, sort, paging, portaled Actions); Units and Depreciation columns gave way to Where and With (still on the asset page and quick view)
- [x] Registry controls only (SelectField, TextField, DateField, Button); `withFormPending` on every write, including the signing page
- [x] Signing page is phone first: one column, full-width signature pad, large Sign button
- [ ] Checked on staging at 1920, 1366×768 and tablet after the image is published

Shared consumers: `product-image.ts` now exports `s3Configured` and `makeS3Client` (unchanged behaviour). `middleware.ts` makes `/accept/` public; that page reads only through the token. `assetReversalProblem` (used by purchase reversal) refuses transfer entries.

## CoreGuard impact (required)

- **CG-F08** (critical, new): asset's location or area from another company; area outside its location; asset brand differs from its location's brand.
- **CG-F09** (high, new): a brand transfer entry missing or reversed; its cost or depreciation lines not matching the recorded amounts; asset brand out of step with its last move.
- **G18** (new guard, migration 079), message in `coreguard-error-map.ts`, `coreguard-labels.ts`, `KNOWN_ERRORS.md`.
- Ratchet: 55 checks, G18 added, financial surface 73; ruleset lock regenerated; manifest lists the four G18 triggers.
- `lib/asset-tracking.ts` and `actions/asset-tracking.ts` added to the financial surface.

## Evidence (tests written first; each failed before the code)

- `packages/coreguard/test/assets-g18.postgres.test.ts` (9): failed first (no 079). Wrong brand for location, area elsewhere, both custodians, history edit/delete, code change, signature change refused; maintenance bypass works.
- Detectors `CG-F08` (2 cases) and `CG-F09` (3 cases): failed first (no checks); pass after.
- `packages/coreguard/test/registry.test.ts`: 3 failures first (guide, guards, manifest), 10/10 after lock.
- `packages/auth/test/asset-tracking.test.ts` (11 pure): failed first (module missing): move scope, transfer lines balance, brand move refusals, depreciation brands in a move month, Code 128 checksum, label pages, scan parsing.
- `packages/auth/test/asset-tracking-postgres.test.ts` (8, `COREGUARD_PILOT=1`): move within a brand posts nothing; move between brands posts the transfer at book value and next month's depreciation goes to the new brand; refusals; assign with signature, sign, return; history order; sentinel clean after each.
- Workspace `pnpm lint`, `pnpm typecheck`, `pnpm test` and the gate: see the commit's CI.
