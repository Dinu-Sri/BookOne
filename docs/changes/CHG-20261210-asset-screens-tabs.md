# CHG-20261210-asset-screens-tabs — Asset screens as tabs, blue main buttons, staging findings fixed

Status: implemented; to be checked again on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instructions (2026-12-10): "buttons needs to be consistant with design … some screens tables and sections are stacked to left side … fill lots of entries"; "add asset page buttons are all white … our usual buttons approch is blue for major buttons"; "areas and department page is fully packed … asset register, a asset open page, we can show sections as tabs like in product page."
- Product version: 2.56.0 → 2.56.1. CoreGuard unchanged (2.14.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Findings on staging (ZZ-TEST v2.46 VAT, 1920×1080, 40 assets, 2 departments, 2 areas, 2 branded locations)

| # | Screen | Finding | Fix |
|---|---|---|---|
| 1 | Add asset, category, add from purchase, depreciation, disposal, details, asset rules | Main buttons white: `Button` defaults to secondary and these submits set no variant | The one main action per screen is `variant="primary"` (UI rule book rule 1); other actions stay white |
| 2 | Asset page | One long scroll of eight cards (48-month schedule open) | Product page shell with tabs: Overview, Where and who, Label, Photos and files, Depreciation, History, Disposals, Sell or write off, Edit details; `#tab` opens a tab, so the register's row menu still lands on Move, Sell or Edit |
| 3 | Areas and departments | 300 px aside: "Add an / area" wrapping, Location select squeezed, Area placeholder cut; areas comma-joined in one cell | Tabs Areas, Departments, Locations; one table row per area (area, location, brand, assets); the add line sits above its list with a blue button |
| 4 | Move / areas | Rental bays (On rent, Repair, Wash) offered as asset places | Left out with quarantine places, in the list and in the server check (test added, failed first) |
| 5 | Header toast | Long messages cut ("new accounts 1500 Fu…") | Toast wraps to two lines (max 420 px or 40% of the window), full text as tooltip; asset toasts shortened ("12 assets added: AST-000001 to AST-000012.") |
| 6 | Add asset and other asset forms | Card capped at 1100 px, empty right side at 1920 | Full width; four columns from 1600 px |
| 7 | Photos and files | Browser's own "Choose Files / No file chosen" control | Drop area with Choose photos, Clear and a blue Add; file count and size shown |
| 8 | Labels | Size wrapping to two lines in its select; checkboxes not lined up with fields; Print white | Shorter size names, wider select, row aligned to the field height, Print blue |
| 9 | Register | Search placeholder cut | Shorter placeholder; the full list of what is searched in the tooltip |
| 10 | Depreciation tab | Book value inside the "To come" badge | Own **Book value after** column |

## Effect on existing data

None.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] One primary (blue) button per screen or tab
- [x] Uses the width; tabs instead of a long page; no card inside the shell's card (tab sections drop their frame)
- [x] Registry controls only; ConfirmDialog; `withFormPending`
- [x] Tablet: tabs scroll sideways under 720 px; overview columns stack under 900 px
- [ ] Rechecked on staging at 1920, 1366×768 and tablet after the image is published

Shared consumers: `.status-toast` (every screen's header toast now wraps instead of cutting); `PrintSheetButton` gains an optional `primary` (default unchanged).

## CoreGuard impact (required)

No money, stock, tax, ledger or period change. `actions/asset-tracking.ts` and `lib/asset-tracking.ts` (financial surface) change only which locations are offered and accepted as asset places, and the label size names. Asset places stay under **G18** (location, area and brand agree) and **CG-F08** (asset's location, area and brand); narrowing the list cannot create a finding there. **CG-F09** (brand transfers) is untouched: moves still post through the same path. Asset Postgres tests run the full sentinel clean (16/16).

## Evidence

- `asset-tracking-postgres` "rental bays are not asset places": failed on the previous code (bay offered, area accepted), passes now; asset Postgres tests 16/16.
- `packages/auth` 380 passed; web typecheck clean.
