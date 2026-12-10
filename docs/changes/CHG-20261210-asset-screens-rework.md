# CHG-20261210-asset-screens-rework — Asset screens: categories list, add from purchase screen, no sub-screen headings, print styles

Status: implemented; to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instruction (2026-12-10): "There are lots of UI issues you need fixing. also no need heading for sub screens as well … reengineer the asset category page … add a new screen to add a category through asset category list table … add through purchase maybe done through a separate screen that will link through a button from asset add screen", and to check that adding many assets, directly and from a purchase, is practical.
- Product version: 2.53.5 → 2.53.6; base 1dcbc40. CoreGuard unchanged (2.13.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## Found on staging (v2.53.5)

| Screen | Issue | Now |
|---|---|---|
| Asset print, vendor remittance, purchase print | `tax-invoice-*` classes had no CSS: toolbar as raw text, sheet against the window edges | Shared print styles: sticky toolbar, A4 sheet on a grey desk; asset register prints A4 landscape |
| Asset register, Disposals | Labelled filters made the toolbar taller than Products | Filter labels for screen readers only; one row like Products |
| Asset register | "No matches" with no search when only disposed assets exist | "No assets in use · Choose All assets to see disposed ones too" |
| Asset categories | Page heading, table + form + side note on one screen, Edit hugging the right edge, life hint fixed at "48 months = 4 years" while the field said 60 | List like Products (search, kind filter, sort, pages, Actions: Edit category, its assets, add an asset in it); **New category** and **Edit** open their own screens; hint follows the number ("60 months = 5 years"); old `?edit=` links redirect |
| Add asset | Heading; purchases table and opening form on one screen | No heading; a strip **Bought through BookOne?** with **Add from a purchase (N)** opens `/assets/new/purchase` (waiting list → form); opening form below |
| Depreciation, Asset settings, asset page | Page headings | Month and total in the card head; settings card says where accounts are set; asset page shows a compact identity strip (tag, name, category, status) |

## Adding many assets

- **Owned before BookOne:** **Save and add another** keeps category, dates and choices and clears name and cost; the assets added are listed under the form.
- **From a purchase:** after each asset the screen stays on the purchase while value is left ("LKR x of this purchase is left to add") until it is fully in the register.
- Still one asset per save. Creating N identical assets in one save (e.g. 10 chairs as 10 tagged assets) changes how assets are written and is planned as the next release with tests first.

## Effect on existing data

None.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] No page headings on sub screens (sr-only `h1` kept for screen readers)
- [x] Lists follow LIST_TABLE_UX_GUIDE (search, filters, sort, 10 a page, portaled Actions)
- [x] Registry controls only (SelectField, TextField, AmountField, DateField, FormBackLink, Button); `withFormPending` on writes
- [x] No card inside a card on the empty categories screen
- [ ] Checked on staging at 1920, 1366×768 and tablet after the image is published

Shared consumers: the print CSS also styles `/purchase/payments/remittance` and the plain `/purchase/print/[id]` fallback (both previously unstyled). `asset-list.tsx` helpers are now exported for the categories list.

## CoreGuard impact (required)

None. No posting, register write, check or guard changes; actions are called as before.

## Evidence

- `packages/auth/test/asset-category-list.test.ts` (5), failed first (module missing): search, kind filter, sort, life words.
- Workspace `pnpm lint` exit 0, `pnpm typecheck` exit 0, `pnpm test` 10/10 packages green (auth 54 files).
