# CHG-20261213-tax-ecommerce-menus — Tax menu and E-commerce module (item 11, release R1)

Status: implemented and checked locally (unit, Postgres and route tests; the dev app at 1920, 1366×768 and tablet 768×1024); checked on staging in v2.66.1 (results below).

- Author/agent and date: Claude (Opus 5.5), 2026-12-13. Owner instruction (2026-12-13): "Start R1". Design: docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md, release R1 (Tax menu and E-commerce module: moves, redirects, CommerceBridge split into screens, `ecommerce` module switch, no change to posting).
- Product version: 2.65.1 → 2.66.0; 2.66.1 for the phone-width fix found by CI. CoreGuard unchanged (no rule, check or guard added; see CoreGuard impact).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged. The CoreGuard commerce browser spec (`apps/web/e2e/coreguard-commerce.spec.ts`) and the custom-bank viewer spec now open the E-commerce screens.

## What it does

1. **Tax menu** (always on, after Purchase): Tax overview `/tax`, VAT settings `/tax/vat`, Input VAT `/tax/input-vat`, Withholding tax `/tax/withholding` (with its schedule and certificate pages), Tax numbers `/tax/registrations`. Input VAT and Withholding tax left Purchase; Tax Info left Company (its tab is gone from the Company tabs).
2. **VAT settings** is a screen of its own: VAT registered, VAT rate, export VAT rate, tax invoice department code, and the VAT on shared costs card (moved from Sales settings). It saves with a new `saveVatSettingsFromForm` that writes only those four columns. `saveSalesSettingsFromForm` no longer writes them: before, one save wrote every column with defaults for missing fields, so a Sales settings form without the VAT fields would have switched VAT registration off. A first Sales settings save, before any VAT save, inserts VAT off at 18 % (the old defaults). Sales settings shows a line pointing to Tax → VAT settings.
3. **Tax overview**: VAT registered or not, the rate and VAT number; this month's output VAT, input VAT and VAT to pay (only for a job that can open Reports); withholding tax kept and not yet paid to the IRD (only with Withholding tax access and the Purchase module); links to the tax screens the job can open.
4. **E-commerce module** (`ecommerce` in `MODULE_KEYS`; Control Room → Modules and the company form show it): E-commerce overview `/ecommerce`, Online orders, Online catalogue, Online prices, Payments and delivery, Channels, Developer API. Each old CommerceBridge tab is one screen (`apps/web/src/lib/ecommerce-routes.ts` holds the map); Channels keeps two parts (Settings and Activity) as tabs. A one-part screen has no tab strip and its panel is plain content (no `tabpanel` role pointing to a tab that is not there). Each screen loads only what it needs: price rows only on Online prices, webhooks, holds and the API log only on Developer API.
5. **Module defaults**: on for Growth and Pro, off for Starter. A company saved before v2.66.0 (no `ecommerce` flag stored, or no flags at all) keeps it on, so nobody loses CommerceBridge. A change of company kind or tier keeps the flag where it was (like AI); a sole proprietor downgraded to lite keeps it with the other "preserve history" modules. Switched off: the menu is gone and the screens send the person to their landing page; the Commerce API itself keeps working (pausing a store is Channels → pauses).
6. **Old addresses**: permanent (308) redirects in `next.config.mjs` for `/purchase/input-vat`, `/purchase/withholding` and below, `/company/tax` and `/company/commerce/packing-slip` (query kept). `/company/commerce?tab=…` is a page that redirects to the screen holding that tab, with the rest of the query (`connection`, `saved`, `err`, `order`, `list`…); unknown tabs go to the overview.
7. **Server actions**: CommerceBridge's return address (`commercePath`) uses the same map, so a save on Online prices comes back to Online prices; they revalidate the `/ecommerce` layout. Tax actions revalidate and return to the `/tax/...` addresses.

Permissions are unchanged: every screen keeps the key it had where it lived before. Withholding tax → `purchase.payments` (alias Pay Vendors); Input VAT → `purchase.bills`; VAT settings → `company.sales_settings` (alias Sales Settings); Tax overview and Tax numbers → `company.tax` (alias Tax Info, whose catalogue address is now `/tax/registrations`); every E-commerce screen → `company.commerce` (alias Commerce API, catalogue address `/ecommerce`). The old addresses keep their mappings for links still in browsers.

## Deviations from the design

| Design | Built | Why |
|---|---|---|
| Help pages move to `docs/tax/*` and `docs/ecommerce/*` | New overview pages there; the existing withholding, input VAT and developer pages stay where they are, with menu wording updated | Moving MDX files breaks public `/docs/...` links developers already use; a later docs release can move them with redirects |
| Packing slip at `/ecommerce/orders/[id]/packing-slip` | `/ecommerce/orders/packing-slip?connection=&order=` | Same query as before, so the redirect from the old address is one rule; an order id in the path needs its connection too |
| Module off hides everything | Screens and menu hidden; the Commerce API keeps serving connected stores | R1 changes no posting or API behaviour; stopping orders is already Channels → pauses |

## Checked in the dev app (bookone_pilot, owner login of the local pilot fixture)

Opened every new screen, Sales settings and Control Room → Modules at 1920×1080, 1366×768 and tablet 768×1024, with a script that looks for sideways page scroll, controls past the content edge and overlapping buttons, and read each page.

- Tax overview: VAT registered badge and rate; this month 0.00 output, 7,200.00 input, "VAT to claim back 7,200.00"; withholding 0.00; links to the four tax screens.
- VAT settings: the four VAT fields and the VAT on shared costs card (40 %, from the item 5 check) load as saved.
- Created a local test store "ZZ-TEST R1 store" (WooCommerce, sandbox, Head Office) on Pilot Alpha: the save came back to Developer API with the store selected and "Changes saved". Each E-commerce screen shows its title and lead, back link "E-commerce" (overview: "Dashboard"), no tab strip except Channels (Settings, Activity).
- `/company/commerce?tab=prices` opened Online prices. `curl` on the old addresses: `/purchase/withholding`, `/purchase/withholding/schedule?month=2026-12`, `/purchase/input-vat`, `/company/tax` and `/company/commerce/packing-slip?connection=a&order=b` each return 308 to the new address with the query kept.

Findings fixed during the check:

| # | Screen | Finding | Fix |
|---|---|---|---|
| 1 | Tax overview | The screen links ran together with no layout | `.tax-links`: name and description in two columns with row lines; one column under 640 px |
| 2 | Tax overview | A negative "VAT to pay" (more input than output) read as -7,200.00 | Shows "VAT to claim back" and the amount |
| 3 | Tax overview | At 1920 the month statement spread figures far from their labels | Statement capped at 600 px |
| 4 | Sales settings | The "moved to Tax → VAT settings" line touched the card edge | Padded like the section text (`.set-moved-note`) |
| 5 | VAT settings, Tax numbers | Browser tab titled only "BookOne" | Page titles |

Not changed: at 768 the Input VAT tab strip scrolls sideways to reach "What it posts" (the shared ScreenTabs behaviour; that screen is unchanged apart from its address). The test store stays in the local pilot database only.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] New screens use the settings layout kit (`ux-page set-page`, `ux-head`, `ux-split`, `ux-guide`) and existing `SettingsForm` rows; Tax overview uses `ux-card` and `ux-statement`
- [x] Registry controls only: `SwitchRow`/`TextRow` (TextField), `SettingsForm` submit (`withFormPending`), `Badge`; no native select or date input added
- [x] E-commerce screens reuse the CommerceBridge component unchanged inside; back link (FormBackLink via FormShell) goes to the E-commerce overview, or Dashboard from the overview
- [x] Checked at 1920, 1366×768 and tablet 768×1024
- [x] Rechecked on staging, v2.66.1 (1920, 1366×768, 768×1024, 390×844)

Shared consumers: nav suites, visibility filter, access aliases, permission catalogue (`screenKeyFromHref`, `navHrefToPermissionPrefix`, SCREEN_DEFS addresses), Company tabs, platform modules (Control Room modules table and company form, `setCompanyModule`, kind/tier change), entity-kind module defaults, workspace tenant info type, Sales settings page and action, input VAT settings card, CommerceBridge component and actions, packing slip, CoreGuard browser specs, help docs.

## CoreGuard impact (required)

- No posting, ledger, stock, period or tax arithmetic changed; no migration. No rule, check or guard added.
- Existing checks and guards that cover the touched files, unchanged and still in force: withholding tax **G16** and **CG-T03** (`actions/withholding.ts`); input VAT **G20**, **CG-T04** and **CG-T05** (`actions/input-vat.ts`); output VAT **CG-T01** (VAT registration and rate, now saved from Tax → VAT settings); stock quantity **G06** (web orders posted through CommerceBridge, `actions/commerce.ts`). None of their inputs changed: only page addresses, return addresses and revalidation.
- Financial-surface files touched, addresses only: `actions/commerce.ts` (return address and revalidation through `ecommercePath`), `actions/input-vat.ts` and `actions/withholding.ts` (revalidate `/tax/...`), `actions/workspace.ts` (the tenant modules type gains `ecommerce`).
- VAT registration (a tax setting) now has its own save: the Postgres test `vat-settings-split-postgres` proves each form writes only its own columns and that an old open Sales settings form sending VAT fields changes nothing.
- The CoreGuard commerce browser spec follows the new screens (old address → Developer API redirect, headings, Channels tabs, 390px width).

## Tests

- `packages/auth`: `tax-ecommerce-menus` 9/9 (menus, permissions kept, pages moved, redirects, Purchase module hides Input VAT and Withholding tax, E-commerce module defaults for old and new companies, module off hides the menu, every old tab has one screen and its address keeps the query, no link left to `/company/commerce`); `vat-settings-split-postgres` 5/5 on Postgres; updated `commerce-gate`, `commerce-wp0-ui`, `commerce-wp3-7`, `tenant-scope-after-require`; `nav-access` passes with the new labels.
- `nav-hints`: every new menu item and the two new menus have a hover hint.
- Full run before commit: `pnpm lint` exit 0, `pnpm typecheck` exit 0, `pnpm turbo run test --continue` 11/11 packages (accounting 402, agent-bridge 194, ai 22, auth 476 + 141 skipped, commerce 78, coreguard 91, coreguard-worker 14, db 7, ledger-core 10, print-design 25, statement-import 48); CoreGuard gate CI-1..CI-12 on the commit.

## After deploy (staging)

On a test company: Tax menu shows five screens; VAT settings saves and Sales settings save leaves VAT as it was; old `/purchase/withholding` and `/company/tax` links land on the Tax screens; E-commerce menu shows seven screens; `/company/commerce?tab=prices` lands on Online prices; packing slip prints from Online orders.

## v2.66.1 — CI finding fixed

The Docker web image run for v2.66.0 failed in the CoreGuard browser test `coreguard-commerce.spec.ts`: at 390px Online catalogue laid out 610px wide (`scrollWidth` 610, limit 390). The old test only measured the width on the Activity tab; the rewritten one measures it on the catalogue, which exposed an overflow the Products tab already had on phones. The cause: `.commerce-card` is a grid with no column template, so its column grew to the product table's 560px `min-width` and the table's own scroll box was never used. `.commerce-card` now has `grid-template-columns: minmax(0, 1fr)`. The same check found Tax → VAT settings 502px wide at 390: the shared settings rows (`.ux-rows`, also used by Sales settings and every settings screen) had the same unbounded column, grown to a dropdown's one-line value in the VAT on shared costs card. `.ux-rows` gets the same column; at wider sizes nothing changes, and a long dropdown value now ends in an ellipsis. Checked in the dev app at 390×844: Online catalogue, the other E-commerce screens and the Tax screens no longer scroll sideways (wide tables scroll inside their own box).

### Checked on staging, v2.66.1 · f9ef388 (ZZ-TEST v2.46 VAT, 2026-12-14)

- Version shown in the sidebar: v2.66.1 · f9ef388.
- Menu: Tax (Tax overview, VAT settings, Input VAT, Withholding tax, Tax numbers) and E-commerce (seven screens). Nothing in the menu links to an old address; Purchase no longer lists Input VAT or Withholding tax.
- Tax overview: "VAT registered · VAT 18%"; output VAT 18,000.00, input VAT 1,710.00, VAT to pay 16,290.00, the same as Reports → VAT summary for Dec 2026; withholding tax to pay 0.00.
- VAT settings showed the saved values (registered, 18 %, export 0 %, department code 01; VAT on shared costs on, fixed 40 %, cost line, 6970).
- **VAT and Sales settings save apart:** Sales settings has no VAT fields and shows the "moved to Tax → VAT settings" line. Saved Sales settings with edit lock 1 day; after a reload the lock read 1 and VAT settings still read registered, 18 %, 01, shared costs 40 %. Put the lock back to 0 and saved; it reads 0.
- Old addresses: `/purchase/withholding` → Withholding tax, `/purchase/input-vat` → Input VAT, `/company/tax` → Tax numbers, `/company/commerce` → E-commerce, `?tab=prices` → Online prices, `?tab=activity` → Channels (Activity). `/tax/withholding/schedule` without a month opens the register, as it did at its old address.
- E-commerce: all seven screens open with their title, page title and back link "E-commerce". This company has no store, so each shows the "Connect your first store" steps; no connection was created on staging.
- Control Room → Modules: an E-commerce column, on for all eight companies (all saved before v2.66.0); Tax listed as a core module.
- Layout: the 14 screens (Tax, Sales settings, E-commerce, Control Room → Modules) at 1920×1080, 1366×768, 768×1024 and 390×844: no sideways scroll, nothing past the content edge, no overlapping buttons (the only report was Sales settings' sticky save bar over a row mid-scroll, as designed).
- Left on staging: nothing changed except the edit-lock save and its revert on ZZ-TEST v2.46 VAT.
