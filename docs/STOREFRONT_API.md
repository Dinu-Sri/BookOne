# Storefront API v1

The API BookOne's shop app (`apps/storefront`, release R2d, v2.71.0) calls to show a BookOne website and take its orders. Built in R2c (v2.69.0); search and preview links added in R2d. Design: `TAX_ECOMMERCE_WEBSITES_DESIGN.md` sections 5.3, 5.5 and 11.

It is **not** a public API. Shops built by others use the Commerce API (`/api/commerce/v1`, `developers/*` help pages).

## Calling it

- **Base:** `{ERP origin}/api/storefront/v1/`
- **Callers:** only the shop app's server, over the internal Docker network. Browsers never call it.
- **Headers:**

| Header | Value |
|---|---|
| `Authorization` | `Bearer {STOREFRONT_SERVICE_KEY}`: one platform secret of at least 32 characters, compared in constant time |
| `X-Storefront-Host` | The address the shopper used, for example `lanka-tea.bookone.lk` |
| `X-Storefront-Client-Ip` | The shopper's IP address, for rate limits and the robot check |
| `X-Storefront-Preview` | Optional (R2d): a staff preview token, below |

- **When it's off:** with `STOREFRONT_SERVICE_KEY` unset or shorter than 32 characters, every call returns `503`.
- **Callers, on the network:** Traefik does not route `/api/storefront` on the ERP's own hosts, so the API answers only inside the Docker network (`http://web:3100`).
- **Which shop:** the host goes through `storefront_resolve_host`. That is the only read across companies, and it finds only active addresses of live or paused websites. Everything after it runs inside that company's row-level security, as the website's own channel.

## Routes

| Method and path | What it does |
|---|---|
| `GET site` | The website: name, template and settings, pages (with `pageLinks`: the owner's own pages to link in the menu or footer, and `policyTitles`), `heroImageUrl` (the home page photo, or null), `logoUrl` and `faviconUrl` (the uploaded logo and browser icon, or null; without an icon the shop draws its first letter at `/favicon.svg`), contact details, delivery choices, ways to pay, currency and VAT, primary address. `status` is `open` or `closed_for_now` (paused). `vat.onDelivery` says whether delivery fees carry VAT (company setting, v2.70.0): the delivery choices list fees before VAT, so show them as "+ VAT" when it is true. |
| `GET pages/{slug}` | One page as BookOne's page document (v2.77.0, design section 18): `{ page: { kind, slug, title, doc, draft } }`. `kind` is `policy` for `about`, `delivery`, `returns`, `privacy` and `terms` (served at `/info/{slug}`), or `page` for a page of the owner's own (served at `/pages/{slug}`). A draft own page is returned only in a preview of a website that is not live. The shop draws `doc` as elements and never as HTML; pictures in it are only the website's own uploads. |
| `GET products?cursor=&limit=&categoryId=&brandId=&q=` | Products on sale, 24 a page (up to 48), with images, variants, stock and prices. Each price has `priceWithVat` beside it. `q` (R2d): up to 8 words; a product matches when every word is in its name, short name, SKU, brand, categories, tags, or a variant's SKU or options (case ignored). |
| `GET products/{id}` | One product on sale. |
| `GET categories` | The categories. |
| `POST quote` | `{ lines: [{ productId, quantity }], deliveryRuleId, district }` → `{ quote }`, BookOne's price. |
| `POST checkout` | Places the order (below). |
| `POST track` | `{ orderNumber, phone }` → where the order is. Found only with both. |

## Checkout

Request:

```json
{
  "checkoutId": "a random id of 8 to 64 characters, made once per checkout page",
  "customer": { "name": "Nimal Perera", "phone": "077 123 4567", "email": "optional" },
  "address": { "line1": "12 Temple Road", "city": "Kandy", "district": "Kandy" },
  "note": "optional, up to 500 characters",
  "deliveryRuleId": "courier",
  "payment": "cod | bank_transfer",
  "lines": [{ "productId": "…", "quantity": 2 }],
  "clientTotal": "1742.40",
  "turnstileToken": "when STOREFRONT_TURNSTILE_SECRET is set"
}
```

What BookOne does:

1. Checks the fields. A Sri Lankan mobile number is required, and a district is required unless the customer collects from a shop. Errors come back as `422` with `fields`.
2. Checks the robot token (Cloudflare Turnstile) when `STOREFRONT_TURNSTILE_SECRET` is set.
3. Prices the cart itself (`quoteOrder`). If `clientTotal` differs by a cent, the answer is `409 PRICE_CHANGED`, with the new `quote` in `details`.
4. Checks stock at the website's location. If anything is short, the answer is `409 INSUFFICIENT_STOCK`, with what is left in `details.short`. Nothing is written.
5. Writes the order with its quote (`quote_json`, written once: G25), numbered `{SITECODE}-{yymmdd}-{nnnn}` in Sri Lanka time, and holds its stock.
6. Leaves it waiting for staff, or posts the invoice at once if the website is set to post on placement.
7. Emails the customer if they gave an address: order number, total, and for bank transfer the brand's bank details.

Answer: `201` with `orderNumber`, `status`, `payment`, `quote`, and `bankDetails` for bank transfer. The same `checkoutId` again returns the first order with `200` and `replayed: true`. The same id with other details is `409`. A paused website answers `409 INBOUND_PAUSED`.

## Preview links

A website that is not live (a draft or paused) can be seen by staff before customers see it (R2d).

1. **Website → Publish → Open preview** asks the ERP for a link, with read access to Commerce.
2. The ERP signs `{ company, website, expiry }` with HMAC-SHA256 under a key derived from `STOREFRONT_SERVICE_KEY` (`packages/commerce/src/storefront-preview.ts`). The link lasts **4 hours**.
3. The link opens the shop at `/?preview=token`. The shop puts the token in an HttpOnly cookie (`__Host-bookone-preview`, 4 hours) and redirects to the clean address, so the token is not left in the address bar or in Referer headers.
4. The shop sends the token as `X-Storefront-Preview`. The API opens the website named in the token, only when the request's host is one of that website's own addresses (not removed), and never for a closed website. `GET site` then has `preview: true`, and the shop shows a preview band.
5. A preview can read but not order: `checkout` still needs a live website and answers `409 INBOUND_PAUSED`.
6. A bad or expired token is `404` "This preview link has expired". The shop then shows the address as customers see it.

For a live website, **Open website** opens the public address; no token is made.

## Limits

Per web process, per website:

| What | Limit |
|---|---|
| Reads | 600 a minute per shopper |
| Quotes | 60 a minute per shopper |
| Checkouts | 10 per 10 minutes per shopper, 120 a minute per website |
| Track | 20 per 10 minutes per shopper |

Over a limit, the answer is `429` with `Retry-After`.

## Money rules

- Prices, the delivery fee, VAT and the total come only from BookOne's quote. The invoice is posted from the quote, and **CG-C01** checks they match.
- **VAT on delivery** (Tax → VAT settings, default on): the quote charges VAT on goods and delivery fee together (`vatOnDelivery: true`), and the invoice carries the fee as a taxable "Delivery" line on 4050 Delivery charges. Off: the fee is freight, outside VAT. An order keeps the choice of its quote.
- The invoice carries the website's brand and location (**CG-C02**).
- Cash on delivery and bank transfer stay open in receivables. Staff record the money in Sales → Receive Payments.
- **Card (`payhere`)**: `site.payments` lists it only while the website has card payments on, and the customer's email is required. The checkout answer then carries `pay: { url, fields }`: the browser posts exactly these fields to `url`. The order posts when PayHere's signed notice reaches BookOne (`/api/shops/payhere/notify`), never from anything the shop says. `POST track` returns `paid`. Unpaid orders give their stock back after 2 hours.
- **Own web addresses**: send the address the shopper used, as for a BookOne address. `site.primaryHost` is the main one; the shop sends shoppers there.

## Errors

The same body as the Commerce API: `{ ok: false, code, error, requestId, details }`.

| Code | HTTP |
|---|---|
| `UNAUTHENTICATED` | 401 |
| `FORBIDDEN` (robot check) | 403 |
| `NOT_FOUND` | 404 |
| `CONFLICT`, `PRICE_CHANGED`, `INSUFFICIENT_STOCK`, `INBOUND_PAUSED` | 409 |
| `VALIDATION` | 422 |
| `RATE_LIMITED` | 429 |
| Off (`UNSUPPORTED`) | 503 |
