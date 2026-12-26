# CHG-20261226: Card payments and own web addresses for shops (roadmap 11, releases R3 and R4)

Status: done, v2.105.0. Design: `docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md` 5.2 and 5.6. Help: Card payments, Your own web address, Payouts.

## What

- **Card payments** through the brand's own PayHere account (Websites → the website → Delivery and payment). The shopper pays on PayHere's page; BookOne never sees a card.
  - The order waits and holds its stock for 2 hours. Nothing the browser says counts.
  - PayHere's signed notice (`POST /api/shops/payhere/notify`) posts the invoice as paid, dated the day of payment, into the gateway's clearing account, and emails the shopper. Payouts takes it from there.
  - A wrong amount, a second payment and money for a cancelled order are listed for staff and never booked. Test-mode payments never reach the books.
  - A company that is read-only keeps the notice; staff post the order when it is active again.
- **Own web addresses** through Cloudflare for SaaS (Domains tab): the records to copy, a look every few minutes, Check now, main address, remove. Every other address of the shop leads to the main one. An address that stops working stops being the main one at once.

Example: `www.lankalamps.lk` is added. The tab shows a CNAME and a TXT record. Once Cloudflare finds them and has made the certificate, the shop opens there; after *Make main address*, `lanka-lamps.bookone.lk` leads to it.

## CoreGuard impact (Rule Zero)

- **Guard G25** extended, migration `124_shop_domains_and_cards.sql`: a gateway stays with its website and a gateway channel; a signed payment never changes, is recorded once and names an order of its website.
- **New check CG-C04** (high): a posted card order has a real payment of its amount; a payment has its order within an hour; money that fits no order is dealt with within a day.
- CG-C01 and CG-C02 hold for card orders as for others. An unpaid card order cannot be posted by staff.
- New on the financial surface: `lib/shop-cards.ts`, `api/shops/**`.

## Security

- The merchant secret is encrypted with a key of its own field, bound to its website. It is never sent back, printed or written to the audit trail (tested). A new merchant ID, or a change between test and live, needs its secret again.
- The notice route has no session. An unknown, unsigned or wrongly signed notice changes nothing and gets the same answer as a good one.
- The shop may post a form only to itself and to PayHere (content security policy).
- Both new database functions return ids only. Tenant tables have row-level security; both stay out of company archives.
- BookOne's own domains cannot be entered as a brand's address, and one address belongs to one website.

## What the owner has to do

- Own addresses: Cloudflare for SaaS and two keys (`docs/PRODUCTION_SETUP.md` section 8). Until then the tab says it is not switched on.
- Card payments: each shop's PayHere account. Try it in test mode first.
- **Neither was tried against the real service.** PayHere's side was signed in the tests as its documentation says; Cloudflare was a stand-in.

## Not built

- Other gateways, paying from an email link, refunds sent through PayHere (staff give the money back in PayHere), a count of own addresses per company in Control Room.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Two new cards in existing tabs (`website-cards.tsx`, `website-domains.tsx`): registry fields, `PagedTable`, `withFormPending`, confirmations before removing. No new design system; classes `.site-copy`, `.site-row-actions`, `.site-domain-form`.
- Shared consumers: `website-editor.tsx`, `commerce-web-orders.tsx` (refund text), `middleware.ts` (the notice route is public).
- UX refs: none; QA baselines unchanged. Layout checked at 1920, 1366 and 768.

## Tests and checks run

Run on 2026-12-26, all passed:

- **Unit suites:** accounting 456, commerce 213, sign-in and money rules 616, agents 198, the other packages 140, CoreGuard app 18, shop app 24.
- **Posting in the database:** 158, and 7 through the app's own login; platform paths, archive and bank reconciliation 46.
- **CoreGuard:** 1,034 tests, 92 checks each with a planted fault. All 12 golden companies.
- **Properties:** 200 rounds of each property.
- **Browser:** 25 of 25 on the production build, with the new `coreguard-shop-money.spec.ts` (card settings, orders, signed notices, payout from a file, undo, chargeback, addresses) and its layout checks.
- **Shop app by eye** at 375 and 1366 wide: a purchase from the product to *Thank you*. PayHere's page was a stand-in on the same computer.
- Type checks and builds of BookOne and the shop app; migrations 123 and 124 applied twice.

Found and fixed on the way: a money-only refund lost the departments of its sale; *Card money waits in* went empty after saving; the payout page's title touched the edge and its amounts were cut off on a tablet; a field showed under the save bar of a channel.

Not run: PayHere and Cloudflare themselves. Known limit, older than this change: a service cannot be sold on a shop website, because it has no stock.
