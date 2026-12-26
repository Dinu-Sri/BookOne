# CHG-20261226: Services as its own section, dropdowns that close, and the standards BookOne follows

Status: done, v2.104.0. Asked by the owner on 2026-12-26 with a screenshot of the company switcher.

## What

- **Services is a section of the menu**, no longer in Purchase. **Find a service** (`/services`) shows cards: the provider's logo and name, the service, rating, delivery time and price. Search, categories, filters (price, how it is priced, delivery, district, language) and sorting (best match, newest, price up and down, rating, fastest). 12 cards a page. The filters stay in the address, so Back and a shared link show the same list. **Service orders** (`/services/orders`) has the orders and the switch that takes Services out of the menu. Old links lead to the new place.
- **A provider's logo** (Hub → Services → Set-up): PNG, JPG or WebP up to 5 MB, kept as a 256-pixel square WebP in private storage and shown to signed-in people only.
- **Every dropdown closes on a press outside it, and with Escape.** The company switcher and the row menu of Chart of accounts did not. One shared hook, `useDismiss`; a test refuses a new menu without it.
- **The standard is shown where BookOne follows one**: "Follows LKAS 2" beside the title of a report and in the top bar of stock, assets, statements, tax and similar screens, with what it means. Company → Accounting standard lists all of them. The text follows the company's own setting (SLFRS for SMEs, or full SLFRS with LKAS 1 or SLFRS 18).

Example: a company on SLFRS for SMEs opens Reports → Balance sheet and sees "Follows SLFRS for SMEs, section 4". Before, no report said what it follows. No figure changes.

## Found by the tests, and fixed

- **A message could get lost on a slow device.** `StatusToast` starts later than the buttons (measured: 0.6 to 2.5 seconds after a page's first button works), and a message sent before that was never shown; for example "add a reason and a reference" on Receive payment. `pushStatusToast` now keeps the message until the area is ready, at most 15 seconds. Older than this release; shared by every screen.
- **A wide table could widen the whole page** when a column heading is for screen readers only (Control Room → Server → Warnings at 768 px, 173 px too wide). Fixed once for every `.table-wrap`.
- **The layout check of the browser tests missed controls that a card cuts off**, because the page itself is then not wider. `checkLayout` now also fails on a button, link or field that is cut off sideways, at 1920, 1366 and 768 px. It was found on Server → Settings at 768 px, where Save and Usual were out of reach; fixed there.

## CoreGuard impact (Rule Zero)

- No posting, stock, tax, period or ledger rule changes, and no figure on any report. Covered by the existing suite: G28 and CG-R07 (marketplace) run unchanged.
- Migration `121_provider_logo.sql` adds one column to `service_provider_settings` with a `CHECK` on the key. No guard or check changed by it.
- Access: a logo is read through `/api/services/logo/[id]`, for signed-in people, of approved providers. Only an owner or admin of the partner can change it.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Registry fields, `ScreenTabs`, one primary button; new classes `.svc-*`, `.std-chip`, `.ast-followed` use existing colours. `.service-link` used a colour that does not exist; fixed.
- Shared consumers: `status-toast.tsx` (all screens), `.table-wrap` (all tables), `select-field.tsx` (all forms), `workspace-switcher.tsx`, `bookone-shell.tsx`, `coa-manager.tsx`, `reports/page.tsx`. Behaviour kept: a press outside a list inside a dialog closes the list and not the dialog.
- UX refs: none; QA baselines unchanged.
- Layout checked at 1920, 1366 and 768 px in `coreguard-marketplace.spec.ts`; screenshots looked at.

## Tests

- `packages/partners/test/service-catalogue.test.ts`, `packages/accounting/test/standards.test.ts`, `packages/auth/test/ui-dropdowns.test.ts`, `nav-access.test.ts`, and steps 2, 5 and 11 of `apps/web/e2e/coreguard-marketplace.spec.ts`.
- Results: see `CHG-20261226-server-monitoring.md` (one release, one run).

## Not built

- Pictures of a service besides the provider's logo.
