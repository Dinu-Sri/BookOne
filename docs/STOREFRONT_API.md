# Storefront API v1

The API BookOne's shop app (`apps/storefront`, release R2d) calls to show a BookOne website and take its orders. Built in R2c (v2.69.0). Design: `TAX_ECOMMERCE_WEBSITES_DESIGN.md` sections 5.3, 5.5 and 11.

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

- **When it's off:** with `STOREFRONT_SERVICE_KEY` unset or shorter than 32 characters, every call returns `503`.
- **Which shop:** the host goes through `storefront_resolve_host`. That is the only read across companies, and it finds only active addresses of live or paused websites. Everything after it runs inside that company's row-level security, as the website's own channel.

## Routes

| Method and path | What it does |
|---|---|
| `GET site` | The website: name, template and settings, pages, contact details, delivery choices, ways to pay, currency and VAT, primary address. `status` is `open` or `closed_for_now` (paused). `vat.onDelivery` says whether delivery fees carry VAT (company setting, v2.70.0): the delivery choices list fees before VAT, so show them as "+ VAT" when it is true. |
| `GET products?cursor=&limit=&categoryId=&brandId=` | Products on sale, 24 a page (up to 48), with images, variants, stock and prices. Each price has `priceWithVat` beside it. |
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

## Not yet

- A text search parameter on `products`: R2d, with the shop's search page.
- Draft preview links: R2d.
- Own domains: R3.
- Card payments: R4.
