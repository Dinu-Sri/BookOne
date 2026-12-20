# CHG-20261220-commerce-api-intake — Commerce API intake fixes from the Areloo end-to-end test

Status: done, v2.81.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-20. Owner: an end-to-end test from the staging site of Areloo (an online course website, custom connection "areloo") found six problems; "double check and fix any issues and expand if any missing information", before partner slice 3.
- Product version: 2.80.4 → 2.81.0, base d08bb56. No migration. CoreGuard 2.29.1 → 2.30.0. Commerce API spec 1.4.0 → 1.5.0.
- QA repository: bookone-qa at 24625bfbb1dc; no rule or case changed there; external UX/UXW/WB refs: none.
- Staging data looked at: none read or changed. The report names ARL-NQ3DSNAY and ARL-LEUSO1NE in "Dinu Madhusanka's Company"; the owner cancels them before go-live. Their stored data reproduces in the tests below.

## What changed (per reported issue)

1. **Wrong JSON types (bug, high).** Areloo sent `lines[0].quantity` as `1`. `parseQty` called `.trim()` on a number, the TypeError text became the review reason, the line counted 0.00 and the total check held the order ("a.trim is not a function Stated total 23900.00 does not match computed 0.00."). Decision: **refuse, never convert** (option a). `request-shape.ts` checks the JSON types of the whole body against the spec before anything is stored: `POST /orders`, `POST /orders/validate` (same 422), `POST /orders/{id}/events`, `POST /orders/{id}/returns`. Answer: 422 `VALIDATION`, `details.issues[]` = `{ code: 'invalid_field', field: 'lines[0].quantity', message, expected, received }`, every wrong field at once. Unknown fields stay ignored; `null` on an optional field counts as not sent. A body that is not JSON is 422 `invalid_json` (the route used to read it as `{}`). `parseMoney`/`parseQty` no longer call string methods on other types (they say "must be a JSON string"), so an order stored before the fix reads as a plain reason on Retry. The same pattern elsewhere: customers (`PUT /customers`) and reservations already convert with `String()` and never crashed, so they keep accepting what they accepted; returns and events had it and are fixed.
2. **Internal errors as staff text (bug, medium).** Validation messages name the line and field ("Line 1 (ARELOO-COURSE): quantity must be a JSON string…"); an error that is not BookOne's own (TypeError, ReferenceError, …) becomes a plain sentence and goes to the server log (`staffMessage`); the API answers such faults with the new code `INTERNAL` (500) and only a requestId. Reasons are joined with ` | ` (they were joined with a space) and the order screen shows them one per line. A total is no longer compared when a line could not be read (the misleading "computed 0.00").
3. **Refund on a held order (medium).** Before: the event was marked applied, a refund row was written with no credit note and a reason was appended; if the order was posted later the refund was never booked (now CG-C03). After: on an order with no invoice, `refunded` (and `fulfilled`, unless the order is `paid` in preview) **waits**: event status `waiting`, the order is held with "Refunded by the website (23900.00), not posted. Cancel this order instead of confirming it; …". When the order posts (Retry posting, a `paid` event, website confirm), `applyWaitingEvents` applies them in effective order, once each (event id; refund id and the posting idempotency key `commerce-refund:…`). A cancel (website or staff) marks them `superseded`. A refund above the order total is 422 and changes nothing. A refund recorded the old way (event applied, refund row without a document) is booked too when its order posts. The order screen lists every event (kind, time, amount, reason, external id, result) and flags **Refunded by website**; `GET /orders/{externalId}` returns `events`.
4. **Machine-readable reasons (improvement, medium).** `reviewReasons: [{ code, message, field?, stated?, computed?, sku?, amount? }]` on every receipt, `GET /orders/{externalId}`, `GET /orders` and the staff view. Codes come from BookOne's own message texts (`review-reasons.ts`, 23 codes, `other` for anything unknown), so no column was added and old orders read the same way. `posting_preview` tells a normal preview hold from a broken order.
5. **Retry posting and corrected orders (question, low).** Answer: Retry posting re-checks the **stored** order against current products, mappings and settings; it never changes what the website sent. A corrected `POST /orders` with the same `externalId`, a different body and a new `Idempotency-Key` **replaces** an order that is held (`needs_review`), has no invoice and was not dispatched (not for BookOne websites): same order id, new snapshot, total and lines, old stock hold released, events kept, `replaced: true`, activity `order.replaced`, webhook action `replaced`. Otherwise 409 with `details.reason` `order_posted`, `order_not_held`, `order_dispatched` or `website_order`. Same key with another body stays 409.
6. **Docs (low).** Developer guide: all amounts and quantities are strings (the conventions table said quantities could be `"0.5"`; v1 takes whole numbers only), a request and error example, `reviewReasons` table, **Posting preview** (what is stored, never posted, how to switch, what happens to orders received during preview), correcting a held order, events on unposted orders, changelog. API errors page: `invalid_field`, `INTERNAL`, the 409 reasons. Staff help: Online orders (why an order is held, what the shop sent) and Websites (custom websites are under Channels and Developer API). E-commerce → Websites now says so under the list.

Not built: the optional `catalog:write` scope (`PUT /catalog/products/by-sku/{sku}`); Areloo does not need it now. Follow-up if the owner wants it.

## API compatibility (v1)

All changes are additive (new fields `reviewReasons`, `events`, `replaced`; new error code `INTERNAL`; new `details.issues` and `details.reason`) except one: a client that sends numbers where the spec says string now gets 422 instead of 202. Those orders were already failing (held with a broken reason), so no working client breaks. The WooCommerce plugin sends strings (checked: `class-bookone-orders.php`, `class-bookone-worker.php`). A changed order with a known `externalId` used to be 409 always; a held one is now replaced.

## CoreGuard impact

- Financial surface files touched: `packages/commerce/src/{service,validate,money,order-view,pg-store,memory-store,store,errors,openapi,index}.ts`, new `request-shape.ts`, `review-reasons.ts`; `apps/web/src/app/api/commerce/v1/[...path]/route.ts`.
- Behaviour before → after: Areloo order ARL-LEUSO1NE, LKR 29,900.00, held in preview, refunded by the website. Before: the refund was recorded with no credit note, and posting the order later booked only the invoice (receivables LKR 29,900.00 too high). After: the refund waits; cancelling books nothing; posting books the invoice (Dr receivables 29,900.00) and then the sales return (Cr 29,900.00), once.
- Guards/checks that cover this: the sales invoice and sales return still post through the existing posting port and ledger-core (CG-A and CG-L families, CG-C01 and CG-C02 for website orders, unchanged).
- Checks added: **CG-C03** revision 1, high, area commerce: a refund row of a posted order with no credit note, or a refund event still `waiting` on a posted order, more than an hour old. Seven detector cases (booked; not booked; waiting on a posted order; waiting on an unposted order; superseded; under an hour; voided invoice). Registry, ratchet (71 checks) and lock updated. No guard changed.
- Golden events: none; no posting rule or amount changed (expected values unchanged).
- Red evidence: the CG-C03 detector cases and the check were written together, so no run shows the check failing before it existed; the registry test failed (ratchet count and lock) until CG-C03 was registered. The issue 3 service tests were not run against the old code (they use the new `waiting` status and `events` fields); the old behaviour is described from the code above.
- Green evidence: see Tests and checks run.
- Waivers: none.
- CoreGuard version: 2.29.1 → 2.30.0.

## Tests and checks run

- `pnpm lint`: pass. `pnpm typecheck`: pass (also `tsc --noEmit` in packages/commerce and apps/web).
- `pnpm turbo run test --continue --force`: 12 of 13 packages pass; in commerce one existing test (`storefront-quote.test.ts`, VAT) timed out at 5 s under the full parallel load. Rerun alone: commerce 19 files, **191/191** pass (21 new in `api-intake-areloo.test.ts`: every money and quantity field sent as a number on /orders and /orders/validate, events and returns; text values post; a stored pre-fix order reads "Line 1 (ARELOO-COURSE): quantity …"; several reasons with codes; posting_preview on receipt and GET; an internal posting error kept out; refund waiting, shown, applied once after posting and not again; dropped on cancel; refund above the total refused; a corrected order replaces a held one; a posted one is 409 with the reason; openapi enums match the code).
- CoreGuard suite on Postgres (`bookone-pg-test`, `COREGUARD_REQUIRE_POSTGRES=1`): 104 files, **727/727** pass, including the 7 CG-C03 detector cases and the registry, lock and ratchet tests.
- `pnpm coreguard:lab` (NODE_ENV=test, COREGUARD_PILOT=1): exit 0, every stage passed.
- CoreGuard gate against d08bb56: run after the commit (see Results in TASK_LOG commit message).
- Not run: a browser check. The local development database has no schema and the earlier session's local accounts are gone, so the Online orders and Websites changes are checked by typecheck, lint, `design-system.test.ts` (in the web tests) and the service tests only. Check on staging after deploying 2.81.0 (order ARL-LEUSO1NE shows its waiting refund).

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Online orders (existing list + detail screen, `commerce-web-orders.tsx`): reasons as a list (`.commerce-reason-list`, new, extends the commerce CSS), the **From the website** events table (`commerce-table` in `commerce-table-scroll`, as the order lines), `Badge` tones for event results, a red **Refunded by website** badge in the list and an alert in the detail; Retry posting turns secondary while a refund waits so Cancel is the clear way. No new controls, no native select or date input, no browser pop-ups; cancel keeps its existing `ConfirmDialog`.
- The events table is not paged: an order has a handful of events. Event ids are shown as secondary text because staff match them with the website's admin.
- Websites list: one `party-filter-note` line with links under the list.
- Not yet looked at in a browser at 1920, 1366×768 and 768×1024 (see Tests and checks run); to do on staging after deploy, with the layout check (owner rule 2026-12-08).

## Follow-ups

- Owner: cancel ARL-NQ3DSNAY and ARL-LEUSO1NE on staging before go-live (as planned). After deploying 2.81.0, ARL-LEUSO1NE shows its refund event; ARL-NQ3DSNAY shows "Line 1 (ARELOO-COURSE): quantity must be a JSON string" on Retry posting.
- Tell Areloo's developer: send `"quantity": "1"`; read `reviewReasons`; resend corrected held orders with a new Idempotency-Key.
- Optional `catalog:write` scope, if wanted later.
- Partner slice 3 moves to v2.82.0 (migration 104 is still free).
