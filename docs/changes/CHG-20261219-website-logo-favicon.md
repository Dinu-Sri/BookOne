# CHG-20261219-website-logo-favicon — Website logo and browser icon; image build fixed for two-factor

Status: done, v2.77.1; follow-up fixes v2.77.2.

- Author/agent and date: Claude (Opus 5.5), 2026-12-19, side session of the brand-websites work. Owner request: "fix the docker image failure yourself and push it. also make sure all of our website has a default favicon as well … no place to update one manually in design pages as well, including logo."
- Product version: 2.77.0 → 2.77.1 (patch: a design setting and a test fix; no migration). CoreGuard version unchanged.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Design: [TAX_ECOMMERCE_WEBSITES_DESIGN.md](../TAX_ECOMMERCE_WEBSITES_DESIGN.md) section 18 (website pictures). API: [STOREFRONT_API.md](../STOREFRONT_API.md) `GET site` adds `logoUrl`, `faviconUrl`.

## Before → after

- Before: a brand website had no browser icon (the tab showed the browser's blank page icon) and always showed its name as text in the top bar; the Design tab had nowhere to upload either.
- After:
  - Design gets a first group, **Logo and browser icon**, using the website picture upload from v2.77.0. The logo replaces the shop name in the top bar (at most 44 px high, kept in proportion; the name stays as the link's label for screen readers). The browser icon is cut to a centred square of up to 512 px and used for the tab and the phone home screen.
  - Every website has a browser icon: until one is uploaded, the shop draws its first letter or digit on its main colour (`/favicon.svg`, white or black text by contrast); `/favicon.ico` redirects to the uploaded icon or to that drawing.
  - The editor's picture buttons (Upload / Change) now line up with Remove (the file picker label had the wrong box).
- Docker web image (failing for cb8f081 and 5263499): the CoreGuard pilot's browser test signed in as a super admin and stayed on `/login`, because v2.76.0 requires two-factor sign-in for Control Room operators. `apps/web/e2e/login.ts` now plays the operator's phone: on first sign-in it sets up the authenticator from the key on screen and enters a fresh code (never the same 30-second code twice), then saves the recovery codes; on later sign-ins in the same run it enters a code. `coreguard-health.spec.ts` removes that authenticator after the run. (Fix drafted by the two-factor session, finished and pushed here.)

## Existing behaviour kept

- Picture ids in settings must still be pictures of this website (`/image$/` keys are checked by `saveWebsiteDesign`), so `logoImage` and `faviconImage` are covered without new code.
- Empty settings change nothing on the shop except the drawn icon; the hero photo upload keeps its 2000 px processing.
- Two-factor rules are unchanged; only the test helper learned them.

## Changed paths

- `packages/commerce/src/site-builder.ts` (two image settings).
- `apps/web`: `lib/product-image.ts` (`processSquareIcon`, `saveWebsiteImage({ square })`), `app/actions/websites.ts` (`shape=square`), `lib/storefront-api.ts` (`logoUrl`, `faviconUrl`), `components/commerce/website-editor.tsx`, `website-preview.tsx`, `app/ecommerce/websites/website-pages.css`, `app/globals.css` (`.sp-logo img`), `content/docs/ecommerce/websites.mdx`, `e2e/login.ts`, `e2e/coreguard-health.spec.ts`.
- `apps/storefront`: `lib/letter-icon.ts` (new), `app/favicon.svg/route.ts` (new), `app/favicon.ico/route.ts` (new), `app/layout.tsx` (icons), `templates/mobile-shop/shell.tsx` (logo), `lib/types.ts`, `app/globals.css`; test `test/letter-icon.test.ts`.
- `docs/STOREFRONT_API.md`, `docs/TASK_LOG.md`, `docs/PROJECT_STATUS.md`, `VERSION`.

## CoreGuard impact

- Financial surface files touched: `storefront-api.ts` (two picture addresses on `GET site`) and `packages/commerce` `site-builder.ts` (design settings). No price, quote, stock, tax or posting code changed.
- Behaviour before → after (LKR): a Rs 1,450.00 product quoted with Rs 350.00 delivery gives the same quote; only the site description gained two picture fields.
- Guards/checks that cover this: CG-C01 (a website order's invoice matches its price quote) for the unchanged quote path; G25 (brand websites keep their brand, channel and addresses).
- Guards/checks added or changed: none. Golden events, properties, waivers: none.
- Green evidence: the CoreGuard pilot with the browser lane (`COREGUARD_PILOT_BROWSER=1`), which is the failing CI step, plus the checks below.

## UI/UX impact and existing-design compatibility

- Reuses the Design tab's `ImageSetting` (v2.77.0), `withFormPending`, `Button`, `site-*` classes; no new control types.
- Local browser run (localhost, `bookone_test`, test website "Lanka Tea Test", pictures made for the run): uploaded a wide logo and a 400 × 300 icon; the icon came back square, the logo thumb shows whole (contain, not cropped); saved; the staff preview showed the logo in the header at 1272 px and 375 px (44 px high, no sideways scroll) and the uploaded icon in `<link rel="icon">` and `apple-touch-icon`; `/favicon.svg` drew "L" in white on the main colour.
- Found and fixed in the run: the Upload/Change label had `display: block` with its text at the top and a smaller font than Remove; it now has the Button's box (44 px, centred, 13 px).
- Not covered: Safari's handling of a WebP icon (older Safari falls back to no icon); a live website (the test site is a draft).

Review checklist:

- [x] Purpose sentence and exactly one primary action per view (Design: Save design)
- [x] No jargon, ids or enums on the main surface
- [x] Sentence case; no uppercase labels
- [x] Only applicable actions shown (Remove only when a picture is set)
- [x] Help text says what each picture is for and what happens when it is empty
- [x] Controls aligned, nothing touching edges, no overlap at 375 px and desktop
- [x] Busy state on upload (`Uploading…`, `withFormPending`)

## Checks

- See the commit: `pnpm lint`, `pnpm typecheck`, `pnpm turbo run test`, CoreGuard pilot with browser, gate against 5263499.

## Follow-up fixes (v2.77.2)

Found while building the WatercolorLK website on staging (v2.77.1) with the owner's go-ahead: logo, browser icon and hero picture made for the brand, formatted policies, two own pages ("Choosing a brush", "Brush care") in the menu and footer; checked at 375, 768 and 1272 px.

1. **One category filled the page.** On screens 1280 px and wider the category tiles used `auto-fit`, so a shop with one category showed one tile the full width of the page (a photo about 1150 px wide). Now `auto-fill`: a lone tile keeps its column width.
2. **Pasting a table or picture over selected text added it below** instead of replacing the selection (the block insert ignored the selection). The selection is now deleted first, as for plain text. Checked locally on bookone_test: select all, paste a heading and a table, and only the pasted blocks remain.

Paths: `apps/storefront/src/app/globals.css`, `apps/web/src/components/commerce/rich-text-editor.tsx`. CoreGuard impact: none (no financial surface touched).
