# CHG-20261225: partner marketplace (roadmap 12, P4, with quotes from P5)

Status: done, v2.103.0. Design: `docs/PARTNER_PROGRAMME_DESIGN.md` section 12 (as built: 12.13).

## What

Companies find and order services from approved providers. The customer pays the provider directly. BookOne never holds the money and invoices the provider only for its fee.

- **Hub → Services:** set-up (own company, accounts, payment gateway), listings, orders, quotes, reviews, disputes. **Hub → Payouts → Fee statements.**
- **ERP → Services:** browse, listing, order, orders. An owner can hide the menu.
- **Control Room → Marketplace:** listing review, categories, orders, disputes, providers, fee statements, settings.
- **The marketplace starts closed.** Companies see nothing until an operator opens it, after the lawyer and the accountant have confirmed design section 20.

## CoreGuard impact (Rule Zero)

- **New guard G28** (migration 120), rules before code:
  1. Approved listing versions and category fee terms never change.
  2. An order names the live version of a listing, from a provider that may sell, in an open marketplace.
  3. A charge equals its source: the version's price, or the accepted quote. An accepted quote never changes.
  4. Orders move only along the state machine. "Paid" and "refunded" follow from payments and refunds, never from a click.
  5. A payment's payee is the provider's own verified gateway or bank account. A gateway payment id is used once. A bank transfer is confirmed by the provider's owner, admin or finance.
  6. The fee is fixed when the order is placed. Statement lines never change and add up. A refund gives its share of the fee back.
  7. One review per accepted order, by the ordering company, never by the provider's people.
- **New check CG-R07** (high, tenant scope): works the same out again from the rows; also provider invoices that differ from the order.
- **Postings:** no new posting path. The provider's invoice, receipt and credit note, and BookOne's fee invoice, are ordinary documents through `createCommercialDocumentWithUser` and the ordinary receipt. The customer gets a purchase bill draft in the Document Inbox; nothing posts without the customer.
- **Access:** an order can carry an access grant (G27, purpose `order`), only for a job the listing named. It ends 7 days after acceptance.
- **Secrets:** gateway secrets are encrypted (AES-256-GCM, bound to the partner) and never shown again. Legal messages and files are encrypted with their own key.

## Differences from the design

- An order has **charges**: the price, each month of a monthly service, each extra quote. Payment, invoice, refund and fee belong to a charge.
- `accepted_quote`, `disputed` and `partly_refunded` are not order statuses. Accepting a quote makes the charge at once; an open dispute and part refunds are shown beside the status and stop automatic acceptance.
- Review state belongs to the listing version, so a live listing stays live while a change is reviewed.
- Fee credits for refunds are lines on the next statement. A statement with nothing to pay waits for the next month.

## Not built

- M3 (on account). Payment gateways other than PayHere.
- A purchase credit draft: the Document Inbox takes bills only. The customer is told the credit note number.
- Performance ranking beyond the shown figures, public directory, partner API (rest of P5).

## Found while testing

- With the Document Inbox off (the default), "Add the bill to our books" led nowhere. The order now says which invoice to enter in Purchases and where to turn the inbox on.
- Opening and answering a dispute failed on a date value the database driver does not take. Fixed.
- Links to `/hub/payouts?tab=…` opened the first tab; they open the named one now.
- After an owner took Services out of the menu, the company could not open its orders. It can now.
- A credit note for a part refund may differ by a cent or two from the refund, because it works its VAT out from its own subtotal. The guard and the check allow LKR 0.02.
- An invoice or credit note that was voided can be replaced by the one issued instead.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Screens use `ScreenTabs`, `PagedTable` (10 rows), registry fields (`TextField`, `TextAreaField`, `SelectField`, `DateField`) and `FormBackLink`; one primary button per card; writes run under `withFormPending`; approvals, refunds, removals and opening the marketplace ask first.
- New classes `service-*` in `globals.css` use the existing colours and spacing; the order screen stands on the support ticket kit.
- Shared consumers: `payouts-screen.tsx` (a fourth tab for providers only), `hub-shell.tsx` (Services), `nav-suites.ts` (Services, Marketplace), Company → Support partner (a link while the marketplace is open). A company sees no change while the marketplace is closed.
- Layout checked at 1920, 1366 and 768 px in `coreguard-marketplace.spec.ts`, and the screenshots were looked at.
- UX refs: none; QA baseline: `design-system-baseline.json` and `ui-02-baseline.json` unchanged.

## Tests and checks run

- CoreGuard: full suite, 996 tests pass. New: `market-g28.postgres.test.ts` (25), `CG-R07.test.ts`.
- Posting tests, golden companies, restricted login: pass. One file stopped on a database deadlock with another test file running beside it, and passed alone.
- All package suites, type checks, lint and the production build: pass. Two house rules caught slips first: today's date from the shared Sri Lanka helper, and the access rule of the new menu item.
- Property tests: P01 and P03 to P10 and P12, 200 rounds each: pass.
- Browser, production build, restricted login, fresh company: 18 of 23 passed in one run, the marketplace included. Five stopped on 5-second waits while other programs held every processor core; the same tests passed with 30-second waits and unchanged checks. GitHub's run with the normal waits is the reference.
- `payhere.test.ts` follows PayHere's published signature rules. No real PayHere account was used.
- Mail was not sent through a real mail server.
