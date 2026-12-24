# CHG-20261224-exempt-goods-and-legal-pages — no VAT-exempt goods on a tax invoice, and full legal pages

Status: ready-for-QA.

- Author/agent and date: Claude, 2026-12-24
- Product version and base: 2.93.0 on `64c41ed`, master. CoreGuard 2.39.0. Closes roadmap item 16.
- Source: gazette 2481/22 (27 March 2026), rule 4.2: a tax invoice is for supplies subject to VAT. Owner's decision 2026-12-24: refuse, and explain it to users.

## Exempt goods on a tax invoice

- **Sales invoice:** posting a tax invoice that holds an exempt product is refused, and the message names the product and says what to do: put the exempt goods on a separate commercial invoice, or make the whole invoice commercial when nothing on it carries VAT. A draft may be saved. The form shows a note before saving; quotations and sales orders show it too.
- **POS:** a bill with exempt and taxable goods still sells, with VAT on the taxable goods. It gets no tax invoice number and prints as a sales receipt; the till says so before payment. Reason: a shop sells mixed baskets all day (golden company GC-011), and refusing them would stop it.
- **Exports** at 0 % stay allowed: they are taxable supplies.
- Example: rice LKR 1,400.00 (exempt) and soap LKR 250.00. At the till: VAT 45.00, total 1,695.00, no tax invoice number. As one tax invoice: refused.
- **Fixed on the way:** the till's screen added VAT to exempt goods in its preview (1,947.00 in the example). The posted sale was right.
- Help: Tax (new section with the example), Sales invoice, POS.

## Legal pages

- bookone.lk has five full pages: `/terms/`, `/privacy/`, `/cookies/`, `/refunds/`, `/data-protection/`, in force from 24 December 2026. They are published on the owner's decision; **a lawyer has not checked them**.
- Statements about the product were checked against the code: cookie names and lifetimes, trial and overdue days, backup ages, AI providers and chat retention, emergency access.
- Promises that are new and that the owner and the lawyer should confirm: 30 days' notice of a price or terms change; liability limited to what was paid in the last 12 months; no refund for a period that has started, except for our mistakes, when we stop the service, or by law; the list of providers.
- Links: website footer on every page; sign-in and sign-up (the three links led nowhere before); invitation; partner application; Settings → Subscription; a help page "Terms, privacy and refunds". Emails already link to Terms and Privacy.
- One component holds the addresses: `components/layout/legal-links.tsx`.

## Must remain correct

- Amounts, VAT, ledger and stock of every sale; issued numbers; commercial invoices with exempt goods; POS sales with a mixed basket; restore of old companies.

## CoreGuard impact

- Financial surface files touched: `packages/accounting/src/engine/sales-vat.ts`, `apps/web/src/app/actions/commercial-docs.ts`, `apps/web/src/app/actions/pos-session.ts`.
- Guards/checks added: **G30** (migration 111) and **CG-T06 revision 2**. Written before the application code.
- Golden events: the driver now makes an invoice of only exempt goods a commercial invoice (GC-012 E16a). Expected amounts unchanged. Waivers: none.

## Migration

- `111_tax_invoice_exempt_goods.sql`: function `coreguard.trg_g30_tax_invoice_goods` and trigger `cg_g30_tax_invoice_goods` on `business_document_lines`. Idempotent. Old tax invoices (numbers with a slash) and restores are left alone.
- **Going back to 2.92.0:** works, except that a tax invoice or a POS bill of a VAT-registered company with exempt goods is refused by the database, because the old version gives it a number.

## UI/UX impact

- Screens: sales invoice, sales order, quotation, POS, POS receipt, sales list label, sign-in, invitation, partner application, subscription. Existing kit only.
- UI rulebook: no new control; one-line notes; links open in a new tab so a half-filled form is not lost.
- QA repository: no rule changed.

## Known limit

- **Website orders:** the shop's quote (`packages/commerce/src/storefront-quote.ts`) does not know which goods are exempt. A shop of a VAT-registered company shows and charges VAT on exempt goods, and such an order cannot be posted as a tax invoice; it is held with the explanation. Roadmap item 17. No live shop has this today.

## Server (outside this repository)

- Portainer on the production server was started again without its public ports 9443 and 8000; it answers only on the server's internal address, behind Cloudflare Access. See `docs/PRODUCTION_LAUNCH_PLAN.md` L3.

## Checks

- Lint and type check pass. All package tests pass. CoreGuard suite: 122 files, 867 tests pass. Pilot passes. Lab: guards, flows, detectors, 12 golden companies and restore agreement pass.
- New tests: `packages/coreguard/test/tax-invoice-goods-g30.postgres.test.ts`; more cases in `CG-T06.test.ts`, `packages/accounting/test/sales-vat.test.ts` and `packages/auth/test/tax-invoice-number-postgres.test.ts`. The website has 12 tests, one new: every page links to every legal page.
- By hand on a local copy: a tax invoice with rice and soap refused with its note (1280 and 375 px); the same basket at the till posted at 1,695.00 with VAT 45.00, no tax invoice number, and a sales receipt; sign-in links; subscription and help pages; the five legal pages at both widths, no sideways scroll.
- Server: 9443 and 8000 closed on the public address, checked from the server; Portainer answers through its domain.
- Not run: a real thermal printer; the invitation and partner application screens were type-checked but not opened.
