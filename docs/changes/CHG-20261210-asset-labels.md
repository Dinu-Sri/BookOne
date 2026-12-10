# CHG-20261210-asset-labels — Asset labels, QR codes, photos and files, scan page

Status: implemented; to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Phase B part 2 of [ASSETS_MODULE_DESIGN.md](../ASSETS_MODULE_DESIGN.md) (§4 screens, §8 tags and labels, §9 tables, §11 phase B). Part 1 is [CHG-20261210-asset-tracking](CHG-20261210-asset-tracking.md) (v2.55.0).
- Product version: 2.55.0 → 2.56.0. CoreGuard unchanged (2.14.0): nothing here posts to the books.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Area | Now |
|---|---|
| `actions/asset-media.ts` (new) | `resolveAssetCode` (live or retired code of this company), `findAssetByScan` (QR link, code or tag), `retagAsset` (retire the live code, make a new one, `retagged` event; the tag stays as G17 requires), `addAssetFiles` (photos → upright WebP ≤ 1600 px; documents PDF or image as sent; ≤ 10 files, 12 MB each; `photo`/`file` events), `listAssetFiles`, `removeAssetFile` (sets `removed_at`/`removed_by`, note event), `assetFileForDownload`, `getLabelAssets` |
| `api/assets/files/[id]` (new) | Serves a photo, document or custodian signature (`sig-<acceptance>`) to signed-in users of the company only; never public |
| `/a/<code>` (new) | Where a label's QR code points; sign-in required by middleware; opens the asset (`?label=replaced` for a retired code) |
| `/assets/labels` (new) | Labels for chosen assets (`ids`) or the register's filters (max 500): QR, tag, Code 128 barcode, optional name, location, company. Label printer roll 50 × 25 mm or A4 3 × 8 (70 × 37.1 mm) with **Skip used labels**; exact millimetre `@page` sizes |
| `/assets/scan` (new, menu **Scan asset**) | Phone camera via BarcodeDetector (QR and Code 128) where the browser has it, else the camera app opens the QR link; typed tag or code always works |
| Asset page | **Label** card (QR, barcode, Print label, New label, replaced-label note) and **Photos and files** card (thumbnails, documents with download, add, remove with ConfirmDialog); history links the custodian's signature |
| Register | **Labels** button (labels for the filtered list) and row action **Print label** |

## Effect on existing data

None. Every asset already has a code from migration 079; `asset_files` was created there and is empty.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] No page headings on sub screens (sr-only `h1` on labels, scan and label-code pages)
- [x] Registry controls (SelectField, TextField, Button); file input and checkboxes are allowed native inputs; `withFormPending` on every write; ConfirmDialog, not `window.confirm`
- [x] Print sheets reuse the shared print toolbar (`tax-invoice-print-root`), labels are sized in mm and print one sheet per page
- [x] Scan page phone first (one column, full-width square camera view)
- [ ] Checked on staging at 1920, 1366×768 and tablet after the image is published; label print checked at actual size

Shared consumers: navigation label lists (`nav-suites`, `nav-hints`, `platform-modules`, `workspace.ts`, permissions catalogue) gain **Scan asset**.

## CoreGuard impact (required)

None to money, stock, tax, ledger or periods. Codes and history stay under guard G18 from v2.55.0 (a code keeps its asset and text; once retired stays retired; history append-only); the new Postgres test runs the full sentinel and finds nothing.

## Evidence (tests written first; each failed before the code)

- `packages/auth/test/asset-media-postgres.test.ts` (5, `COREGUARD_PILOT=1`): failed first 5/5 (no `asset-media` actions). Code opens its asset, unknown code doesn't, scan by link, code and tag (any case); new label retires the old code which still resolves as replaced, tag unchanged, `retagged` event; photo and PDF added with events, wrong type and too large refused, keys under the company's folder; removed file leaves the list and cannot be downloaded; labels in the order asked with the live code and `/a/<code>`. Sentinel clean.
- `packages/auth/test/assets-nav.test.ts`: failed first (no **Scan asset**), passes after.
- `no-browser-popups` caught a `window.confirm` during the work; replaced with ConfirmDialog.
- Workspace `pnpm lint`, `pnpm typecheck`, `pnpm test` and the gate before the push.
