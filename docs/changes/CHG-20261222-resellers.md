# CHG-20261222-resellers — Partner programme P3a: resellers and wholesale billing

Status: done, v2.88.0, migration 109.

- Author/agent and date: Claude (Opus 5.6), 2026-12-22. Owner: "start P3 once the images are built". Owner's answers the same day: the wholesale invoice covers the month ahead; a reseller's new client gets the same free trial.
- Design: docs/PARTNER_PROGRAMME_DESIGN.md section 11, rules in 11.9; as-built note in section 28.
- Product version: 2.87.0 → 2.88.0, base b03d3a7. Migration 109. CoreGuard 2.36.0 → 2.37.0 (79 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What changed

- **Migration 109** (`packages/db/migrations/109_resellers.sql`): reseller terms version 1 (placeholder text), links between a reseller and its clients, wholesale invoices with lines, payments, credits, overdue steps, and four settings (14 days to pay; clients may leave after 30 days overdue and are moved after 60; 30 days before a moved client's first BookOne invoice).
- **`lib/resellers.ts`**: invite, answer, withdraw, leave, keep; each change is told once to both sides.
- **`lib/reseller-invoices.ts`**: the month's invoice, the credit for a moved client's unused days, void, payment, reminders, and `runResellersOnce()`, which the hourly billing job runs before BookOne's own renewals. Every step can run again: a document posted but not linked is found by its tag.
- **`lib/platform-invoices.ts`**: BookOne's own subscription invoice and "Get my invoice" are refused before anything is posted while a reseller bills the company. The receipt code is shared by both kinds of invoice (`receiveInBillingCompany`).
- **Partner Hub:** Profile → Reseller (wholesale prices, terms, Apply); Clients → Companies you bill; Payouts → Wholesale invoices, with a printable copy (owner, admin and finance only).
- **Company → Subscription:** the invitation (Accept, Decline), who bills the company, Move to direct billing, Keep. While a reseller bills it, BookOne's licence prices, the plan choice and the referral card are not shown. AI credits stay.
- **Control Room:** Billing → Resellers (record a payment, void, Issue what is due now), Billing → Settings → Resellers, the filter "Billed by a reseller"; Companies → Subscription names the reseller; Partners → Terms publishes reseller terms.
- **Help:** `partners.mdx`, `subscription.mdx`.

## CoreGuard impact

- Money. **G26 part 6** and new check **CG-R13**: docs/coreguard/CHANGELOG.md 2.37.0. Rules and tests were written before the app code.
- CI-12: `lib/resellers.ts` and `lib/reseller-invoices.ts` (1 each) are in `PLATFORM_DB_ALLOWLIST.md`.
- Invoices, receipts and credits use the existing posting paths of the billing company; no posting code changed.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Existing screens gain a tab or a card; lists use `PagedTable` (10 rows); registry fields only; one primary button per card.
- Writes run under `withFormPending`. Accepting asks first; stopping, leaving and voiding ask for the reason.
- Shared consumers: `billing-console.tsx` (`BillingInvoices` serves both kinds of invoice), `platform-invoice-view.tsx`, `clients-screen.tsx`, `payouts-screen.tsx`, `partners-console.tsx`, `subscription-panel.tsx`. Existing behaviour and access are kept.
- Layout is checked at 1920, 1366 and 768 px in `coreguard-resellers.spec.ts`.

## Tests and checks run

- CoreGuard suite: 119 files, 848 tests, all passed. Five files (38 tests) could not start in the first run, because the browser lane was changing the database roles at that moment; they passed on their own afterwards.
- New: `reseller-g26.postgres.test.ts` (22) and `CG-R13.test.ts` (6).
- Package tests (13 packages), lint, typecheck, production web build: passed.
- Browser: `coreguard-resellers.spec.ts` passed. It found two problems, both fixed: the credit for a moved client's unused days was refused by the billing company, and the Hub's printable invoice had no space between its header and the card.
- Full pilot: 15 of 15 browser specs passed. CoreGuard lab: passed. The reseller spec's set-up and clean-up then moved to `scripts/coreguard/reseller-pilot.ts` (gate CI-7), and the spec passed again.

## Deviations and what is left

- Listed in docs/PARTNER_PROGRAMME_DESIGN.md section 28, "As built, v2.88.0".
- **The reseller terms are placeholder text** until the lawyer approves them.
- P3b: creating a client company from the Hub, the reseller's admin access, packages and modules, add-ons, client health and tickets for a reseller's clients.
- Mail was not tested against a real mail server.
