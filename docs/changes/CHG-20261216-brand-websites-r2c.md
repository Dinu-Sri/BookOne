# CHG-20261216-brand-websites-r2c — Brand websites, release R2 part c: Storefront API, checkout and staff confirmation

Status: done, v2.69.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-16. Owner instruction (2026-12-15): "Start R2c". Design: docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 5.3, 5.5, 10–13 and 15. Builds on R2a (migration 089, G25, CG-C01, CG-C02, the price quote) and R2b (the Websites screens).
- Product version: 2.68.0 → 2.69.0. CoreGuard unchanged (2.22.0); financial surface 84 → 86 entries.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What it is

- **Storefront API v1** (`/api/storefront/v1/…`, docs/STOREFRONT_API.md). The shop app (R2d) calls it from its server.
  - **Access:** one platform secret (`STOREFRONT_SERVICE_KEY`, at least 32 characters, compared in constant time). It is off when the secret is unset.
  - **Which shop:** the shopper's host is looked up with `storefront_resolve_host`. Everything after that runs inside the company's row-level security.
  - **Routes:** site, products, a product, categories, quote, checkout, track.
- **Checkout** (`CommerceService.placeSiteOrder`):
  - BookOne prices the cart itself. A total that differs is `PRICE_CHANGED`, with the new quote. Stock is checked, and a shortage names what is left.
  - The order is numbered `{SITECODE}-{yymmdd}-{nnnn}` (Sri Lanka day) and stored with its quote (`quote_json`, written once).
  - Its stock is held at the website's location.
  - A repeated `checkoutId` returns the first receipt. The same id with other details is a conflict.
  - Also covered: rate limits per shopper and per website, an optional Cloudflare Turnstile check, and a best-effort email receipt.
- **Staff confirmation** (Online orders):
  - **Waiting orders:** shown as **To confirm**.
  - **Confirm and post invoice:** posts the sales invoice from the quote (prices, delivery fee, VAT), with the website's brand and location, and takes the stock out.
  - **Cancel:** gives the stock back.
  - **Money:** "Mark paid" is refused for website orders. The invoice stays open in receivables, and the money is recorded in Sales → Receive Payments.
- **Two new website settings** (Delivery and payment, stored in the website's delivery rules):
  - **Post the invoice:** when staff confirm (default), or when the customer orders.
  - **Hold stock for an unconfirmed order:** 1, 2 (default), 3 or 7 days. An expired hold gives the stock back, and confirming later checks the stock again.
- **Tracking:** order number plus the phone's last 9 digits. It shows the stage (placed, confirmed, dispatched, delivered, cancelled or returned).

## CoreGuard impact (required)

- **Bug found by CoreGuard and fixed: delivery fees on sales invoices were never posted.**
  - **What happened:** a sales invoice with freight (any commerce order with shipping, and now every website order with a delivery fee) stored the fee in its document total, but the journal left it out. The receivable was short by the fee.
  - **How it was found:** the local browser test of R2c showed CG-A05 (entry ≠ document), CG-A01 (AR control ≠ open documents) and CG-A08 (customer ledger ≠ documents) all failing on the first confirmed website order, by exactly the LKR 350.00 fee.
  - **Fix:** `buildSalesInvoicePosting` takes `deliveryCharge`. It debits the receivable (or cash) with the fee and credits the new account **4050 Delivery charges**, outside VAT as design section 5.5 says. The account is created on first use. `commercial-docs.ts` passes the document's freight.
  - **Tests (written first, failing before the fix):** `packages/accounting/test/document-posting.test.ts`, four cases. They cover the exact entry, a cash sale, no change without a fee, and refusing a negative or part-cent fee.
  - **Shown on the local database:** the next confirmed order (INV-20261216-0003) posts AR 1,046.20 = 590.00 revenue + 106.20 VAT + 350.00 delivery charges. CG-A05, CG-A01 and CG-A08 report only the invoice posted before the fix.
  - **Existing data:** commerce invoices with shipping that were posted before v2.69.0 keep the short entry. On each company, CG-A05 and CG-A08 name them. Repairing them needs a correcting journal per invoice and the owner's approval; it is not done here.
- **No new posting path:**
  - Website invoices post through the existing `postingPort.postSalesInvoice` (commerce-runtime), with `forceBlockNegative` and the channel's brand.
  - **CG-C01** (invoice equals quote) and **CG-C02** (brand and location) pass on the local orders.
  - **G25** keeps `quote_json` write-once. `insertOrder` writes it and `updateOrder` never does.
- **Financial surface:** added `apps/web/src/lib/storefront-api.ts` and `apps/web/src/app/api/storefront/**` (surface.ts, FINANCIAL_SURFACE.md, ratchet 86).
- **Contract test** (`packages/auth/test/commerce-gate.test.ts`, new case). It checks:
  - the order of the gates: secret, host, then tenant context;
  - the constant-time compare and the 32-character minimum;
  - no session and no posting in the route;
  - the rate limit, Turnstile and checkout validation, and the live-site check;
  - the middleware passes `/api/storefront/` through;
  - the service posts website orders only on confirmation, refuses Mark paid, and fails stale prices;
  - the surface entries.

## Deviations from the design (recorded)

1. **Stock hold length:** cash-on-delivery and bank orders hold stock from placement until confirmed, for the website's hold time (default 2 days). This replaces the design's 15-minute reservation, which stays for a pay-now step (R4).
2. **When holds expire:** expiry runs when needed (on each checkout and when Online orders opens), not in the background job. Adding it to `bookone_commerce_background_tenants` needs a migration, and 090–094 are reserved.
3. **Where the post-on setting lives:** in the website's delivery-rules JSON, as a setting with a default (owner rule: settings over one approach).
4. **Product text search** (`q`) and **draft preview links**: moved to R2d with the shop's search and preview.
5. **Internal network only:** not enforced by BookOne. The secret and the host lookup are; the network rule belongs to the deployment (R2d compose).

## Tests and checks run

- `packages/commerce/test/storefront-checkout.test.ts` and `site-orders.test.ts` (30):
  - checkout validation, order numbers and the Sri Lanka day;
  - an order for 2 × 590 with 18 % VAT and a Kandy courier fee of 350 = 1,742.40;
  - replay and conflict, stale price, stock shortage, holds and their expiry, confirm and post, the refusal of Mark paid, tracking.
- `packages/accounting/test/document-posting.test.ts` (+4), `packages/auth/test/commerce-gate.test.ts` (+1), `packages/coreguard/test/registry.test.ts` (surface mirror and ratchet).
- **Local end to end** (dev server on the local pilot database, local-only key, shops turned on locally):
  - made a product with 20 at Kandy Depot, a website for Lanka Transport with a 350 courier fee and cash on delivery, and published it;
  - API checks:
    - no key → 401; an unknown host → 404;
    - site and products answer;
    - quote = 1,742.40;
    - stale total → 409 PRICE_CHANGED; bad fields → 422 with field messages; 25 units → 409 INSUFFICIENT_STOCK (20 left);
    - order LANKATEA-261216-0001 → 201; the same checkout → 200 replayed; the same id with another cart → 409;
    - tracking with a wrong phone → 404, with the right phone → stage "placed";
    - stock 20 on hand, 2 held, 18 available;
  - confirmed in Online orders → tax invoice INV-20261216-0002, open, brand Lanka Transport, Kandy Depot. That exposed the delivery-fee posting bug above. After the fix, INV-20261216-0003 posted correctly.
  - CoreGuard sentinel on the company: CG-C01 and CG-C02 pass.
- **Full checks** before the commit: `pnpm lint`, `pnpm typecheck`, `pnpm turbo run test --continue`. Then the gate: `npx tsx scripts/coreguard/gate.ts --base f0aed76`.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Registry `SelectField` for both new settings. No native select or date input. The save uses the existing shared `Button` submit.
- One primary action per view:
  - **Confirm and post invoice** replaces Retry posting on a waiting website order;
  - Mark paid is hidden for websites, with a note pointing to Sales → Receive Payments.
- Calm wording:
  - **To confirm** instead of "Needs review" for a waiting order;
  - the waiting reason is shown as help text, not as an error;
  - the intro and badges for a website leave out "awaiting payment" and the other shops' hold-stock setting;
  - the store line leaves out "products linked".
- **Layout, checked at 1920, 1366 × 768, 768 × 1024 and 390 × 844. Found and fixed:**
  - the post-on choice was cut off at 1366 (shorter labels);
  - order totals broke inside the number with an order open at 1366 (money columns kept on one line);
  - "Customer" broke mid-word (headings kept on one line);
  - long website order numbers broke one letter per line on a tablet (order number on one line, date column given a minimum width; the table scrolls inside its box).

  Phone: the order cards and the delivery tab fit with no sideways scroll.
- Shared consumers:
  - `commerce-web-orders.tsx` serves every channel, and all website-only changes are behind `website`;
  - the CSS changes touch only `.commerce-orders-list` and `.commerce-order-detail`;
  - `buildSalesInvoicePosting` is shared by every sales invoice and POS sale, and is unchanged without a fee (test).

## Files

- `packages/commerce`:
  - new: `storefront-checkout.ts`, and the tests `storefront-checkout.test.ts` and `site-orders.test.ts`;
  - changed: `service.ts`, `site-builder.ts`, `types.ts`, `errors.ts`, `store.ts`, `pg-store.ts`, `memory-store.ts`, `index.ts`.
- `packages/accounting`: `engine/document-posting.ts`, `document-guards.ts`, `index.ts`, `test/document-posting.test.ts`.
- `packages/coreguard`: `surface.ts`, `ratchet.json`. `packages/auth/test/commerce-gate.test.ts`.
- `apps/web`:
  - new: `lib/storefront-api.ts`, `app/api/storefront/v1/[...path]/route.ts`;
  - changed: `middleware.ts`, `lib/storefront-sites.ts`, `app/actions/websites.ts`, `app/actions/commercial-docs.ts`, `app/ecommerce/commerce-screen.tsx`, `components/commerce/{website-editor,commerce-web-orders,company-commerce}.tsx`, `app/globals.css`;
  - help: `content/docs/ecommerce/{websites,online-orders,meta}`.
- Docs: `docs/STOREFRONT_API.md` (new), `docs/coreguard/FINANCIAL_SURFACE.md`, `.env.example` (`STOREFRONT_SERVICE_KEY`, `STOREFRONT_TURNSTILE_SECRET`), TASK_LOG, PROJECT_STATUS, ROADMAP_REMAINING.

## Open

- **VAT on the delivery fee.** Design section 5.5 (R2a) treats the fee as outside VAT. Many VAT-registered sellers charge VAT on delivery that is part of the supply. This is an owner or tax-adviser decision, and could become a company setting. **Done in v2.70.0** as Tax → VAT settings → VAT on delivery fees, default on (CHG-20261217-vat-on-delivery).
- **Older commerce invoices with shipping:** a correcting journal per invoice needs the owner's approval (see CoreGuard impact).
- **Later releases:** R2d (the shop app, search, preview links, `__Host-` cookie, internal network), R3 (own domains), R4 (card payments).
