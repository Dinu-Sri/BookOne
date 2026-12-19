# CHG-20261219-website-pages-and-shop-look — Rich website pages and a new shop look

Status: done, v2.77.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-19, side session of the brand-websites work. Owner request: brand websites (for example watercolorlk.clossyan.com on staging) should look professional and attractive like the leading hosted shop builders, in an original BookOne design, and legal or content pages need WordPress-style rich text editing, with pages of the owner's own.
- Product version: 2.76.0 → 2.77.0 (minor: new feature, migration 100). CoreGuard version unchanged; one Postgres test file added.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Design: [TAX_ECOMMERCE_WEBSITES_DESIGN.md](../TAX_ECOMMERCE_WEBSITES_DESIGN.md) section 18 (written first, then built). API: [STOREFRONT_API.md](../STOREFRONT_API.md) `GET pages/{slug}`, `pageLinks`, `heroImageUrl`.

## Before → after

- Before: the five policy pages (about, delivery, returns, privacy, terms) were plain text boxes; an owner could not add pages; the shop had a phone-first look with a short hero, a plain list and a small footer.
- After:
  - **Rich pages.** E-commerce → Websites → a website → Pages lists the five policies and the owner's own pages (up to 30), each opened in a page editor. The editor has paragraph and heading styles, bold, italic, underline, lists, quote, links, pictures, tables and a line, plus undo and redo. Pasting from Word or a web page keeps headings, lists, links and tables. Own pages have a title, an address (`/pages/{slug}`), published or draft, and where they are linked (top menu, footer, both or not linked); they can be ordered and deleted (kept for history).
  - **Safe by construction.** Pages are saved as BookOne's page document (JSON blocks and runs), not HTML. The server checks every document (`validatePageDoc`: allowed blocks only, safe links only — https, http, mailto, tel or a shop path — size limits, pictures only from the website's own uploads). The shop draws the document as React elements; an isolation test forbids raw-HTML rendering in the shop.
  - **Shop look.** A new header (brand, search, cart, a phone menu drawer, a desktop menu row with categories and the owner's menu pages), a home page with a hero in three looks (text beside a photo, text over a full-width photo, text on the main colour; an uploaded photo or a collage of product photos), a "why buy here" row, category tiles, featured products, a promise band, new arrivals and a closing contact card. Product cards with a second photo on hover, sale, few-left and out-of-stock badges. Product list with a category side list and filters on wide screens. Product page with gallery, buy card and delivery, cash-on-delivery and returns notes. Two-column cart and checkout on wide screens. A four-column footer with policies and footer pages.
  - **New design settings** (company settings, defaults are the recommendation): hero look (default text beside a photo), hero photo (upload), benefits row on/off and three lines (empty uses the delivery and payment choices), promise band on/off and text.

## Existing behaviour kept

- Policy text still lives in `storefront_sites.pages`, with its document under `pages.docs`; the plain text is derived from the document, so the publish check ("policies needed before publishing") and anything reading the text keep working. Old plain-text policies open in the editor as paragraphs.
- Drafts show only in a staff preview of a website that is not live; a live website shows published pages only.
- Prices, quotes, checkout, stock, orders and posting are untouched; the cart and checkout pages only got a layout wrapper.

## Changed paths

- `packages/commerce/src/rich-page.ts` (new), `site-builder.ts` (image setting, hero and benefits settings, `pages.docs`), `index.ts`; test `test/rich-page.test.ts`.
- `packages/db/migrations/100_website_pages.sql` (new): `storefront_pages`, `storefront_media`, RLS, trigger `storefront_content_site_ck` (no delete, no move to another website, website must be in the same company; maintenance bypass).
- `apps/web`: `lib/storefront-sites.ts`, `lib/storefront-api.ts`, `lib/product-image.ts` (`saveWebsiteImage`), `app/actions/websites.ts` (page, contact, starter-text, own-page, move, delete and picture-upload actions; design save checks pictures), `app/api/storefront/v1/[...path]/route.ts` (`GET pages/{slug}`), `app/api/commerce/media/.../route.ts` (`s_` pictures), `components/commerce/rich-text-editor.tsx` (new), `website-page-editor.tsx` (new), `website-editor.tsx` (Pages tab, image setting), `website-preview.tsx`, `app/ecommerce/websites/[id]/pages/[page]/page.tsx` (new), `website-pages.css` (new).
- `apps/storefront`: shell, home, product list and page, cart, checkout layout, `info/[page]`, new `pages/[slug]`, `rich-doc.tsx`, `page-view.tsx`, product card, icons, strings, `globals.css`, `lib/shop.ts`, `lib/types.ts`; tests `test/rich-doc.test.ts`; vitest uses the automatic JSX runtime.
- `packages/coreguard/test/website-pages.postgres.test.ts` (new); `pg-harness.ts` runs migration 100.

## CoreGuard impact

- Financial surface files touched: the Storefront API route and `storefront-api.ts` (new `GET pages/{slug}`, `pageLinks`, `heroImageUrl`), `packages/commerce` `index.ts`, `site-builder.ts` (design settings, page documents), the new `rich-page.ts`, and the storefront files that show prices. No money, stock, tax, ledger or period logic changed: quotes, checkout, prices with VAT and stock still come from the same calls, unchanged.
- Behaviour before → after (LKR): a Rs 1,450.00 product quoted with Rs 350.00 delivery gives the same quote before and after; only the page around it changed.
- Guards/checks that cover this: CG-C01 (a website order's invoice matches its price quote) for the unchanged quote and checkout path; G25 (brand websites keep their brand, channel and addresses) for the websites the new pages hang on.
- Guards/checks added or changed: none. Migration 100's trigger (`storefront_content_site_ck`) keeps pages and pictures on a website of the same company, never deleted, never moved; covered by the new `website-pages.postgres.test.ts` (5/5).
- Golden events, properties, waivers: none. CoreGuard version unchanged.
- Green evidence: CoreGuard Postgres suite 97 files / 675 tests; lab PASS (custom-bank, bank-recon, commerce lane); `storefront-quote.test.ts` 20/20.

## UI/UX impact and existing-design compatibility

- Reuses the website editor's `site-*` and `ux-*` classes, `PagedTable`, `Badge`, `FormBackLink`, `TextField`, `SelectField`, `withFormPending`, `askText` and `askConfirm` (no browser pop-ups). The only native controls are toolbar buttons and the hidden file input that the Picture button opens (same pattern as the product photo upload). Shop CSS stays in the storefront app; ERP CSS in a new `website-pages.css` beside the editor.
- Direct screens: Websites → a website (Design tab: new hero and benefit settings, photo upload; Pages tab), the new page editor, the shop (all pages). Shared consumers: `website-preview.tsx` (Design preview), Storefront API `GET site`.
- Local browser run (localhost, `bookone_test`, the P0b trial test company with ten synthetic products and pictures made for the run): filled starter text; wrote the delivery policy with a heading, list, bold text and a 2×3 table (row and column tools); made "Our story" with a link and an uploaded picture, linked in the menu and footer; uploaded a hero photo and switched to the full-width look; opened every shop page through the preview link at 375×812, 768×1024, about 1272×863 and 1920×1080. No horizontal scroll at any size.
- Found and fixed in the run:
  1. A table inserted into an empty line came out as loose rows (the browser's HTML insert), so the table tools never showed. Tables and pictures are now added as whole blocks.
  2. The phone menu drawer opened only inside the header, because the header's backdrop filter became the box for the fixed drawer. The header is now solid white.
  3. On tablets the product photo filled the screen and pushed the buy card below; the product page is two columns from 768 px.
  4. The hero collage rows were uneven and the lower photos loaded late; equal rows, eager loading, at most 540 px wide.
  5. The hero had no line under the headline by default; it now says what the shop does when the owner leaves it empty.
- Not covered: the checkout form itself in the browser (orders are off in a preview; its layout wrapper only); a live website (Publish is off on this server); Safari and Firefox.

Review checklist:

- [x] Purpose sentence and exactly one primary action per view (page editor: Save page; Pages tab: New page)
- [x] No jargon, ids or enums on the main surface; technical detail folded
- [x] Sentence case; no uppercase labels
- [x] Only applicable actions shown (table tools only inside a table; Delete only for own pages)
- [x] Status words plus Badge tone (Written / To write / Empty; Published / Draft)
- [x] Sums as a statement; money with 2 decimals (shop prices unchanged)
- [x] Empty, finished and error states say what to do next (refused links and pictures say why)
- [x] Nothing posted, published or approved without a person
- [x] No browser pop-ups; the page editor's save bar stays visible
- [x] Checked at 1920, about 1272×863 (pane width) and tablet 768×1024, plus phone 375×812
- [x] Layout looked at in every UI test; the five findings above were fixed in this change
- [x] Registry controls only (TextField, SelectField, FormBackLink; toolbar and file input as above)
- [x] Back link: `FormBackLink` first, top left
- [x] Design system: Pages tab inside the existing `ScreenTabs`; one blue button per view; pages table paged 10 rows; `design-system.test.ts` passes

## Checks run

On top of `cb8f081` (v2.76.0), local Windows, test server `bookone-pg-test`:

- `pnpm lint` and `pnpm typecheck`: pass.
- `pnpm turbo run test --continue`: 12/12 tasks; commerce 169 (incl. `rich-page.test.ts` 11), storefront 20 (incl. `rich-doc.test.ts` 3), auth 494 + 141 skipped (incl. `design-system.test.ts` 8, `no-browser-popups.test.ts`). An earlier run under heavier load had one 5 s timeout in `storefront-quote.test.ts` (VAT property test, 6.9 s); it passed alone (20/20) and in this run.
- CoreGuard Postgres suite (`COREGUARD_REQUIRE_POSTGRES=1`, `packages/coreguard`): 97 files, 675 tests passed, including `website-pages.postgres.test.ts` 5/5 and `brand-websites-g25.postgres.test.ts` 24/24.
- CoreGuard lab (`COREGUARD_PILOT=1 pnpm coreguard:pilot`, bookone_test): PASS (custom-bank, bank-recon and commerce lane).
- `pnpm coreguard:gate -- --base cb8f081` on the commit: see TASK_LOG.

## Clean-up

Local only: the `bookone_test` database got migrations 099 and 100, ten synthetic products with generated pictures, and a scratch sign-up account; generated picture files are under `apps/web/public/products/uploads/` and `apps/web/public/websites/` and are not committed. Nothing was created on staging.
