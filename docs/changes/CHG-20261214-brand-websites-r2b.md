# CHG-20261214-brand-websites-r2b — Brand websites, release R2 part b: the Websites screens

Status: done, v2.68.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-14. Owner instruction (2026-12-14): "Start R2b". Design: docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 5.4, 8 and 9. Builds on R2a (CHG-20261214-brand-websites-r2a.md, migration 089).
- Product version: 2.67.0 → 2.68.0. CoreGuard unchanged (2.22.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What it is

**E-commerce → Websites** (`/ecommerce/websites`), with three screens:

- **The list:** one row per website. Brand, address, status, products, created. **New website** is the primary action.
- **New website** (`/ecommerce/websites/new`), a form in four named steps:
  1. a brand without an open website;
  2. a template (one: Mobile Shop);
  3. the website name, checked as you type against reserved names and names other companies have;
  4. a location of that brand for stock.

  It creates, in one transaction:
  - a `bookone_site` channel of that brand and location, with posting mode `preview`, so every order waits in Online orders for staff (design Q4 default; R2c adds the staff confirmation that posts it);
  - the website, as a draft;
  - its BookOne address `{name}.{STOREFRONT_BASE_DOMAIN}`, which is the primary address.
- **The site editor** (`/ecommerce/websites/{id}`), with `ScreenTabs`:
  - **Design:** the template's settings form, drawn from the template's schema, with a phone and desktop preview.
  - **Pages:** about, delivery, returns, privacy, terms and contact details, with starting text to edit.
  - **Delivery and payment:** delivery choices (one fee, free above an amount, fee by district, pick up at a shop), cash on delivery and bank transfer, the brand's bank details shown read-only, the stock location, and how orders post.
  - **Products:** the count on sale and a link to Online catalogue for this website's channel.
  - **Domains:** the BookOne address. Own domains are release R3.
  - **Publish:** the checklist and Publish, Pause, Open again or Close, each confirmed with `askConfirm`. Closing marks the addresses removed (the name is free again) and pauses new orders on the channel; orders already taken stay.
- **Publishing waits for the shop app (R2d).** A website can be made and finished now, but Publish stays off until BookOne turns shops on (`STOREFRONT_PUBLIC=1`). The checklist says so, so no address is shown as live before anything answers on it.

## CoreGuard impact (required)

No new rule: making and editing a website moves no money, stock or tax. The rules R2a added cover what this release writes:

- **G25 and the unique indexes of migration 089** refuse, in the database:
  - a website that is not on a `bookone_site` channel of its company and brand with a location;
  - a channel whose location belongs to another brand;
  - a second open website for a brand;
  - a website name or address already taken (unique indexes);
  - a changed brand or channel;
  - a reopened closed website;
  - a deleted website or address.

  The screens check the same things first, so people get plain words instead of a database refusal.
- **CG-C02** keeps each invoice of the channel on the website's brand and its locations. **CG-C01** applies to the channel's orders once the Storefront API takes them (R2c).
- **Channels and keys:**
  - `CommerceService.createConnection` now refuses kind `bookone_site`, so a website channel is only made with its website;
  - `issueCredential` refuses a Commerce key for a `bookone_site` channel. The website talks to BookOne through the Storefront API (R2c).
- **Financial surface:** no entry added (still 84). Five changed files are on it because the whole of `packages/commerce/**` is: `index.ts`, `service.ts` (the two refusals), `types.ts`, `site-builder.ts` (pure rules, no posting) and its test. `apps/web/src/lib/storefront-sites.ts` and the website actions write only website rows and the channel row; posting stays in `commerce-runtime.ts`.

## Tests

Written before the screens.

- `packages/commerce/test/site-builder.test.ts` (16), the rules behind the screens:
  - template defaults and field validation, Sri Lankan mobile numbers, switching template;
  - pages and contact details, starting text;
  - every delivery rule kind, each refusal, and the stored rules pricing an order through the R2a quote;
  - status changes;
  - the publish checklist;
  - website channels refused in Channels, and refused a Commerce key.

- `packages/auth/test/commerce-gate.test.ts`, a new case: Websites routes map to `company.commerce`; the menu item and its access alias; the actions check the Commerce API level, write access and the module switch, lock the website row, audit every write and gate publishing on the checklist; the data layer touches no journal or stock table; a website channel never gets a key.
- Existing: `design-system.test.ts`, `nav-hints.test.ts` (the new menu item has its hint) and the R2a G25 Postgres tests (23) cover the database side.

## Files

- `packages/commerce`:
  - `src/site-builder.ts` (new): templates, settings, pages, delivery, status and checklist rules;
  - `src/types.ts`: `bookone_site` kind and `CONNECTABLE_KINDS`;
  - `src/service.ts`: the two refusals;
  - `src/index.ts`: export.
- `apps/web`:
  - `src/lib/storefront-sites.ts` (new): reads and writes;
  - `src/app/actions/websites.ts` (new): server actions;
  - `src/app/ecommerce/websites/` (list, `new`, `[id]`, `access.ts`);
  - `src/components/commerce/websites-list.tsx`, `website-new.tsx`, `website-editor.tsx`, `website-preview.tsx` (new);
  - `company-commerce.tsx`: "BookOne website" kind label; no "connect your website" step and no key panel for it;
  - `nav-suites.ts`, `nav-hints.ts`, `nav-access-aliases.ts`: the menu item;
  - `globals.css`: `site-*` and `sp-*` classes;
  - help `content/docs/ecommerce/websites.mdx` and the overview page.
- `.env.example`: `STOREFRONT_BASE_DOMAIN`, `STOREFRONT_PUBLIC`.

## Shared consumers and preserved behaviour

- **Channels, Online catalogue, prices, orders, Developer API** (`company-commerce.tsx`): unchanged for WooCommerce and custom websites. A website channel appears in their channel list with its kind label; catalogue, prices and orders work on it as on any channel (`?connection=` from the editor).
- **Commerce API** (`/api/commerce/v1`): unchanged; a website channel can have no key, so it cannot be called with one.
- **Access:** no new permission key; Websites uses `company.commerce` through `/ecommerce/*`, like R1.
- **History:** websites and addresses are never deleted (G25); closing keeps the row.

## UI review checklist (docs/UI_DESIGN_RULEBOOK.md)

- [x] Purpose sentence and one primary action per view. List: New website (one blue button; on an empty list only the empty state's). Form: Make draft website. Each editor tab: its own Save, or Publish.
- [x] No jargon, ids or enums on the main surface. Status words: Draft, Live, Paused, Closed. Kinds in words.
- [x] Sentence case, no uppercase labels.
- [x] Only applicable actions shown: Pause only when live, Open again only when paused, nothing to change when closed or read-only. The district fees fold behind a disclosure.
- [x] Status words with Badge tone.
- [x] Sums: none on these screens. Fees are LKR amounts checked to 2 decimals.
- [x] Empty, finished and error states say what to do next: empty list, closed website, each checklist item with "Open", and field errors.
- [x] Nothing published without a person: Publish is confirmed and off until shops open.
- [x] No browser pop-ups (`askConfirm`). Long tabs keep Save visible in a sticky bar.
- [x] Checked at 1920, 1366×768, 768×1024 and 390×844 (see findings).
- [x] Layout looked at; each finding fixed in this work (below).
- [x] Registry controls only: `SelectField`, `TextField`, `TextAreaField`, `SearchField`, `Button`, `Badge`, `askConfirm`, `withFormPending`. The colour field is a `TextField` with a swatch (`input type="color"`) beside it, since the registry has no colour picker.
- [x] Back link: `FormBackLink` on New website, the `ScreenTabs` Back on the editor. The new menu item has its hint.
- [x] Design system: List, Form (named steps) and Record (`ScreenTabs`) screen types; table paged 10 rows with sort and filter kept in the address; dropdowns on one line; New website is its own route; `design-system.test.ts` passes.

## Browser check (local pilot database, dev server on port 3100; migration 089 applied there first)

Done on the local pilot company "Pilot Alpha":
- Made a draft website for Colombo Office (G25 accepted the channel, the website and the address).
- A reserved name ("admin") was refused as typed.
- A bad colour was refused under its field. The design, pages with starting text, and a delivery choice were saved; an empty fee was refused with a message.
- The checklist read correctly (3 items left including "shops open"), and Publish stayed off.
- Closed the website. In the database the address is `removed`, the name is free (`storefront_site_name_taken` false) and the channel's new orders are paused.
- Developer API shows "BookOne website" and no key panel for the channel.

Findings, all fixed in this work:
1. **Two blue buttons on an empty list.** The toolbar's New website is now hidden until there is a row.
2. **Fields too narrow.** At 1920 the New website form was capped at 896 px with 194 px columns. The form is now full width (rule book), and the grid follows its card: at most 4 columns of at least 220 px.
3. **Editor head repeated the shop name.** The brand is shown only when it differs from the shop name.
4. **Phone preview 910 px tall.** Sections now draw one row of cards (2 on a phone, 4 on a computer).
5. **Tab jumped back after a save.** After a save the editor jumped back to Design when the tab had been opened with a plain `#link` (such as the checklist's "Open"); the router restored its last known hash. The checklist links now move tabs with `history.replaceState`, like the tab buttons, and the tab list is memoised.
6. **"Add a delivery choice" stretched** across the card; it is now as wide as its words.
7. **Errors out of sight.** A refusal was shown only at the top of a long tab; it is now repeated in the sticky save bar.
8. **Content showing under the save bar.** At 1366×768 form text showed through below the sticky save bar (the panel's 12 px padding); the bar is now flush with the panel's bottom.
9. **Heading broke at tablet width.** "Name and stock" wrapped onto two lines; card headings stay on one line and the note wraps below.
10. **Unclear close wording.** The close confirmation said the address "cannot be opened again"; it now says the website cannot be reopened and the address is freed.

At every size, no element runs past the right edge (checked with a script); the tab bar scrolls sideways under 1100 px as designed.

## Checks run

- `pnpm lint`: exit 0. `pnpm typecheck`: exit 0. Rerun for `@bookone/auth` and `@bookone/web` after the last two edits: both pass.
- **First full test run** (`pnpm turbo run test --continue`) had three failures:
  1. `tax-ecommerce-menus.test.ts` expected the E-commerce menu to equal the CommerceBridge screen map. The test now expects Websites after Online orders.
  2. `ui-02-lint.test.ts` counted the colour swatch as an unstyled field. It now has the shared `input` class.
  3. `storefront-quote.test.ts` "works out VAT exactly as a BookOne sales invoice does" timed out at 10 s with every package running at once. It passed alone, and in the second full run.
- **Second full run:** 11 of 11 packages pass. accounting 402, agent-bridge 194, ai 22, auth 478 + 141 skipped, commerce 113, coreguard 91 + 444 skipped, coreguard-worker 14 + 16 skipped, db 7, ledger-core 10 + 13 skipped, print-design 25, statement-import 48.
- Commerce on its own: 113/113 (97 before plus 16 new). `commerce-gate.test.ts`: 5/5.
- **Not run again:** the CoreGuard Postgres suite and the auth Postgres suite. No migration, guard or posting code changed since R2a, where they passed (535/535 CoreGuard).
- Gate `13ff749..300bc76`: 31 files changed, 5 on the financial surface (84 entries), CI-1 to CI-12 passed.
