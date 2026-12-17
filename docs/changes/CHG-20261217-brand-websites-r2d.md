# CHG-20261217-brand-websites-r2d — Brand websites, release R2 part d: the shop app, search, preview links and the `__Host-` cookie

Status: done, v2.71.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-17. Owner instruction (2026-12-17): "Start R2d". Design: docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 5.1–5.4, 8, 12 and 15. Builds on R2a, R2b, R2c and the VAT-on-delivery setting (v2.70.0).
- Product version: 2.70.0 → 2.71.0. CoreGuard unchanged (2.23.0). Financial surface unchanged at 86 entries: `packages/commerce/**` already covers the new `storefront-preview.ts`.
- QA repository: no rule or case changed. External UX/UXW/WB refs: none. Pinned QA revision unchanged.

## What it is

- **`apps/storefront`**, a separate Next.js app (`@bookone/storefront`), with template 1 "Mobile Shop":
  - **Dependencies:** only next, react, react-dom and server-only. It has no database client and no ERP packages, and a test enforces this.
  - **How it gets data:** it talks only to the Storefront API over the internal network, with `STOREFRONT_SERVICE_KEY`.
  - **Pages:**
    - home (banner, featured, new arrivals, categories);
    - products, with search, category chips, filters (brand, price, in stock), sort and 24 a page;
    - product, with a gallery, live stock, a quantity picker, a sticky Add to cart and JSON-LD;
    - cart (stored per shop address in local storage);
    - checkout, with BookOne's live quote, cash on delivery or bank transfer, and the optional Turnstile check;
    - track order;
    - the policy pages, contact, robots, sitemap and 404.
  - **Shop states:** open, paused ("Back soon"), no shop at the address, and BookOne not answering.
  - **Look:** phone first, with a bottom menu on phones and a top bar from 900 px. Colours come from the website's settings and are checked for contrast.
  - **Words:** every word lives in `templates/mobile-shop/strings.ts`.
  - **Security:**
    - a CSP with a nonce for each request, and `frame-ancestors 'none'`;
    - nosniff, X-Frame-Options DENY, a strict Referrer-Policy and COOP;
    - no `X-Powered-By`;
    - the only raw HTML is the product JSON-LD, escaped (a test checks this);
    - the key never reaches the browser (a test checks this too).
  - **Health:** `/healthz` for Docker. It does not call BookOne.
- **Product text search:**
  - `q` on `GET products` takes up to 8 words, and every word must match.
  - It searches the name, short name, SKU, brand, categories, tags, and each variant's SKU and options.
  - Code: `packages/commerce/src/catalog.ts`.
- **Preview links** (design 8):
  - **Website → Publish → Open preview** opens a draft or paused website at its own address, for 4 hours.
  - The token is signed with HMAC-SHA256 (`packages/commerce/src/storefront-preview.ts`).
  - The shop moves it from the address into an HttpOnly cookie and redirects to the clean URL.
  - The API accepts it only at that website's own addresses, never for a closed website, and only for reading. Checkout still needs a live website.
  - A live website gets **Open website** instead.
- **ERP session cookie on https:** `__Host-better-auth.session_token` (Secure, Path=/, no Domain), from `packages/auth/src/session-cookie.ts`. A shop on a sibling subdomain can never receive or set the ERP session. Plain http (local) keeps the old name. The middleware and sign-out know all three names.
- **Deployment:**
  - `docker/Dockerfile.storefront` (standalone build, non-root, health check).
  - A GitHub Actions job builds and pushes `ghcr.io/dinu-sri/bookone-storefront` after the `quality` and `coreguard` jobs.
  - A `storefront` service in the staging and production stacks, under the `shops` profile:
    - Traefik routes `{site}.STOREFRONT_BASE_DOMAIN` to it, except the ERP's and the docs' own hosts;
    - it is limited to 0.5 CPU and 384 MB.
  - **Internal network rule:** the web router no longer serves `/api/storefront` on the public ERP hosts, so the API answers only inside the Docker network. This closes R2c deviation 5.
  - The `web` service gets `STOREFRONT_BASE_DOMAIN`, `STOREFRONT_SERVICE_KEY`, `STOREFRONT_PUBLIC` and `STOREFRONT_TURNSTILE_SECRET` from the stack.
- **Publishing:** the checklist's last line now says shops open "once the shop service and its addresses are set up". Publish turns on with `STOREFRONT_PUBLIC=1`.

## CoreGuard impact (required)

- **No new posting, no money rule changed.**
  - The shop never prices anything: every total, delivery fee and VAT amount comes from BookOne's quote (R2c).
  - **CG-C01** (invoice equals quote) and **CG-C02** (brand and location) still cover website orders.
  - **G25** still keeps `quote_json` written once.
- **Search and preview add reads only.** A preview cannot order: checkout returns `409 INBOUND_PAUSED` for a website that is not live (checked on the local API).
- **Checked on the local database:**
  - an order placed through the shop UI (LANKATEA-261217-0002) was stored at 1,805.40, equal to its quote: 1,180.00 goods + 350.00 delivery + 275.40 VAT at 18 % on both, with `vatOnDelivery` true;
  - it is waiting for staff (`needs_review`).
- **No migration**, and no change to the harness or the checks. The full CoreGuard Postgres suite was not re-run, per the release routine.

## Deviations and findings (recorded)

1. **JavaScript budget:** design 5.4 asks for under 100 KB on a product page. `next build` reports 109 kB First Load JS there (103 kB shared by Next.js and React alone), 112 kB on checkout and 106 kB on home. Meeting the budget would mean dropping React on those pages. This is recorded, not hidden. The pages work without JavaScript except the cart and checkout.
2. **Not added in R2d:**
   - Lighthouse CI;
   - a Playwright phone test in CI (the browser checks below were run by hand);
   - revalidation driven by the outbox (reads are cached for 60 s);
   - image resizing;
   - a 301 redirect to the primary address (R3, with own domains).
3. **`*.localhost` mapping:** `{site}.localhost:3200` stands for `{site}.{STOREFRONT_BASE_DOMAIN}` outside production only. `STOREFRONT_DEV_ORIGIN` sends the editor's links there locally.
4. **Signed out once:** the cookie rename signs every existing https session out once when v2.71.0 deploys.
5. **Bugs found and fixed while testing:**
   - a hydration warning from the nonce on the JSON-LD (data, not a script, so it needs none);
   - order summary labels broke one letter per line beside a long status;
   - a product card with no photo blended into the page;
   - a white strip under the footer on short pages;
   - on tablets, Add to cart sat under the bottom menu below a full-width photo (the side-by-side product layout now starts at 600 px);
   - the cart and checkout flashed "Your cart is empty" before the cart was read (now "Loading your cart…");
   - two search boxes on a phone's product list (the page box now shows only while searching).

## Tests and checks run

- **Unit tests:**
  - `packages/commerce/test/storefront-preview.test.ts` (5): round trip, expiry, tampering, wrong key, short key or non-UUID ids;
  - `wp1-catalog.test.ts`: search across name, SKU, variant options, tags and brand, with every word required.
- **Auth:** `packages/auth/test/storefront-cookie-isolation.test.ts` (4):
  - the cookie is `__Host-` on https with no Domain, and keeps its name on http;
  - the names are listed in the middleware and sign-out;
  - no source file sets a cookie Domain or uses `crossSubDomainCookies`.
- **Shop app:**
  - `apps/storefront/test/shop-lib.test.ts` (13): hosts, money, cart, catalogue, CSP and JSON-LD escaping;
  - `isolation.test.ts` (4): dependencies, no secret in client code, the only raw HTML, districts equal to commerce's;
  - `tsc` is clean, and `next build` succeeds.
- **Local end to end:** the ERP dev server and the shop on the local pilot database, with a local-only key.
  - **Phone (375 × 812):** home → product → quantity 2 → cart (1,392.40 estimate) → checkout showing "Courier LKR 350.00 + VAT". BookOne's quote was 1,805.40, and the order was placed as LANKATEA-261217-0002. The cart emptied, and tracking with the number and phone showed "Placed, waiting for the shop to confirm".
  - **ERP:** Publish tab → Pause → reload → the button reads **Open preview**.
  - **Production build:**
    - a paused website shows "Back soon";
    - a valid preview shows the draft with its band, and search works inside it (`q=ceylon` finds the tea, `q=zzzq` shows "0 products");
    - a bad token falls back to the paused page;
    - the token is refused at another website's address;
    - the token and the request headers do not appear in the page (the dev server's React debug traces do include headers; production builds do not);
    - the API refuses checkout during a preview with `409 INBOUND_PAUSED`.
  - **Headers:** a CSP with a nonce, nosniff, X-Frame-Options DENY and Referrer-Policy were present. Framing the shop is refused.
  - The local site was set back to live afterwards.
- **Full checks** before the commit: `pnpm lint`, `pnpm typecheck`, `pnpm turbo run test --continue`. Then the gate: `npx tsx scripts/coreguard/gate.ts --base 09773d7`.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- **ERP side:**
  - the Publish panel gains one secondary button, **Open preview** or **Open website**, with a one-line hint in a `.site-preview-line` row. Pause and Close stay as they were;
  - no new form fields, so no SelectField or DateField change; the button opens a new tab and needs no busy overlay;
  - the waiting text reads "…when BookOne opens shops on this server."
- **Shop:** template 1 is the shopper's design (design 5.4), not the ERP design system. It keeps its own calm rules: one primary action per screen, 44 px tap targets, visible focus, a skip link, reduced motion and checked contrast.
- **Layout, checked at 1920, 1366 × 768, 768 × 1024 and 375 × 812** with an overlap, off-screen and edge script on home, products, search, product, cart, checkout, track, info, contact and 404. The fixes are listed under finding 5. After them every page reported clean, with no sideways scroll. The ERP Publish tab was checked at 1366 and 375.
- **Shared consumers:**
  - `website-editor.tsx` is used only by the website screen;
  - the `globals.css` change only adds `.site-preview-line`;
  - `catalog.ts` search applies only when `q` is given;
  - the auth cookie options change only on https.

## Owner checklist to open shops (deployment)

1. Put the shop domain (for example `bookone.lk`) on Cloudflare. Point the ERP host and `*.{domain}` at the existing tunnel.
2. In the stack, set:
   - `STOREFRONT_BASE_DOMAIN`;
   - `STOREFRONT_SERVICE_KEY` (`openssl rand -hex 32`; the same value goes to web and storefront);
   - optionally `STOREFRONT_TURNSTILE_SITE_KEY` and `STOREFRONT_TURNSTILE_SECRET`;
   - `COMPOSE_PROFILES` including `shops`.
3. Pull the stack, then open a website's preview from the editor.
4. When a shop address answers, set `STOREFRONT_PUBLIC=1` and pull again. Publish then turns on.
5. Expect everyone to be signed out of the ERP once, because of the `__Host-` cookie.

## Files

- **New:**
  - `apps/storefront/**`;
  - `docker/Dockerfile.storefront`;
  - `packages/commerce/src/storefront-preview.ts` and `test/storefront-preview.test.ts`;
  - `packages/auth/src/session-cookie.ts` and `test/storefront-cookie-isolation.test.ts`.
- **Changed, packages:**
  - `packages/commerce/src/{catalog,site-builder,index}.ts` and `test/wp1-catalog.test.ts`;
  - `packages/auth/src/auth.ts`.
- **Changed, apps/web:**
  - `middleware.ts`;
  - `app/actions/{auth-session,websites}.ts`;
  - `app/api/storefront/v1/[...path]/route.ts`;
  - `lib/{storefront-api,storefront-sites}.ts`;
  - `components/commerce/website-editor.tsx`;
  - `app/ecommerce/websites/[id]/page.tsx`;
  - `app/globals.css`;
  - help pages `content/docs/ecommerce/{index,websites}.mdx`.
- **Deployment and workspace:**
  - `.github/workflows/docker-web.yml`;
  - `docker/docker-compose.{prod,staging}.yml`;
  - `pnpm-workspace.yaml`, `pnpm-lock.yaml`.
- **Docs:**
  - `docs/STOREFRONT_API.md`;
  - `docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md`;
  - `.env.example`;
  - TASK_LOG, PROJECT_STATUS, ROADMAP_REMAINING.

## Open

- The JavaScript budget (finding 1), Lighthouse CI and a Playwright phone test.
- Image resizing and outbox revalidation.
- R3 (own domains through Cloudflare for SaaS, and a 301 to the primary address) and R4 (card payments).
- Older commerce invoices with shipping (from R2c): a correcting journal for each needs the owner's approval.
