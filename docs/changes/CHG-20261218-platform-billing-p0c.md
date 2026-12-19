# CHG-20261218-platform-billing-p0c — BookOne invoices, payments and dunning (P0c)

Status: done, v2.74.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-18. Owner instruction: "Start P0c" (the second billing slice agreed for P0b: platform billing company, invoices, payments, dunning).
- Product version: 2.73.0 → 2.74.0. CoreGuard 2.25.0 → 2.26.0 (guard G26 part 2 for migration 097, check CG-R10 revision 3).
- Design: docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.3, 6.4 and the new **6.12 "What P0c built"**.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Financial surface: migration 097, `apps/web/src/app/actions/documents.ts` (already on it) and the new `apps/web/src/lib/platform-invoices.ts` (added to `surface.ts` and FINANCIAL_SURFACE.md; ratchet 86 → 87 entries).

## What it is

- **Billing company** (Control Room → Billing → Settings → Invoicing): the BookOne company whose books hold every BookOne invoice and payment. It must be a full company with the income account (default 4000, revenue) and the bank account (default 1100, asset). Also: days to pay (7), reminders (3, 7, 14 days overdue), past due / read-only / suspended after 14 / 30 / 60 days (kept in that order), and the **How to pay** text customers see.
- **Invoices:** each is an ordinary posted sales invoice of the billing company (its numbering; a tax invoice when it is VAT-registered): the licence and every open add-on at the public price on the first day of the period. Journal: Dr receivable, Cr income, Cr VAT.
  - A customer on trial, active, or read-only after the trial chooses **monthly or yearly** in Settings → Subscription and gets the first invoice at once; a running trial's paid period starts when the trial ends.
  - The 10-minute billing job issues renewals within the days to pay before a period ends.
  - Control Room → Companies → Subscription → **Issue invoice now** bills the next period not yet invoiced (never before today).
- **Payments** (Control Room → Billing → Invoices → Record a payment): bank transfer, card, cheque or cash, posted as an ordinary receipt allocated to the invoice (Dr bank 1100, card 1200 or cash 1000; Cr receivable). Cheques and cards stay uncleared until **Mark cleared**. Paying in full makes the invoice paid; the database then moves the subscription's period to the invoice's and makes a trial, past-due, or read-only / suspended-for-billing (or ended-trial) company **active** again once nothing else is overdue.
- **Void:** only an unpaid invoice; the billing company posts a sales return against it (Dr sales returns and VAT, Cr receivable), and the BookOne invoice stays on record as void with its reason.
- **Dunning** (billing job, `platform_run_dunning`): records the latest due reminder and moves an overdue subscription forward only (past due → read-only → suspended, reason "Unpaid BookOne invoice", note naming the invoice). Never touches complimentary, paused or cancelled subscriptions or ones an operator restricted for another reason.
- **Screens:** Control Room → Billing gains **Invoices** (record a payment; invoices with View / Pay / Void, filter and search; payments with Mark cleared); the company Subscription tab lists the company's BookOne invoices; ERP Settings → Subscription shows **Paying BookOne** (choose a plan, open invoices, how to pay) and **Invoices**; a printable invoice page for operators and for the company's owners and admins (**Print or save PDF**); the suspended page lists what is unpaid and how to pay. Status labels: Unpaid, Part paid, Overdue n days, Paid, Void.
- The access banner now says how to get out: "Choose a plan in Subscription and pay the invoice" after a trial, "Pay the open BookOne invoice (Subscription)" for billing.

## CoreGuard impact (required)

- Rules and tests were written before the code (Rule Zero).
- **Migration 097_platform_invoices.sql** (idempotent; constraint added in a `DO` block; triggers dropped and created; the harness runs it twice).
- **Guard G26 part 2 (097):** `trg_g26_platform_invoice`, constraint trigger `cg_g26_platform_invoice_lines_sum` (deferred: lines add up to the subtotal at commit), `trg_g26_platform_invoice_lines`, `trg_g26_platform_payment`, `trg_g26_dunning_events`. An invoice must be a posted, not voided sales invoice of the billing company with equal subtotal, VAT and total; never to the billing company itself, a complimentary or cancelled subscription or another company; starts open and unpaid; afterwards only `paid_amount` (equal to the sum of its payments) and the derived status change; a void needs a reason and nothing paid, and is final. A payment needs a receipt of the billing company allocated to the invoice's transaction for the same amount, never more than is due; a refund or chargeback never above what was paid; payments are never deleted and only the cleared date is set, once, not before receipt. Dunning history is never changed. Functions `platform_invoice_paid`, `platform_overdue_invoices`, `platform_run_dunning`, `platform_due_renewals`; trigger `trg_platform_invoice_paid` (`AFTER UPDATE … WHEN (OLD.status IS DISTINCT FROM NEW.status)`).
- **Check CG-R10 revision 3:** also finds an open invoice more than read-only-after-days + 1 overdue whose subscription is still active or past due (dunning did not run).
- Tests: `platform-invoices-g26.postgres.test.ts` (35 tests, including GC-014 events 1 and 11), `detectors/CG-R10.test.ts` (+1 case, 6/6), registry, manifest and lock (67 checks, 10 guard migrations), ratchet (financial surface 87).
- Row-level security: a company reads only its own invoices, lines, payments and dunning events; all writes go through the platform login (`platform-invoices.ts`, one use, in PLATFORM_DB_ALLOWLIST.md) and, for the billing company's documents, the ordinary posting code inside that company's tenant context.
- `documents.ts`: `allocateDocumentPaymentBody` takes `alreadyAuthorized`, and the new server action `receivePaymentForPlatformInvoice` requires a signed-in BookOne operator acting as themselves before it posts the receipt in the billing company.
- `scripts/coreguard/seed.ts`: the pilot clean-up removes BookOne invoices, lines, payments and dunning events to or from a pilot company and clears it as the billing company.

## Tests and checks run

- `pnpm lint` (6/6), app typecheck, and `pnpm turbo run test --continue`. The first run failed `registry.test.ts` → ratchet (financial surface 86 → 87 after adding `platform-invoices.ts`); the ratchet was updated and the registry test passes.
- CoreGuard Postgres suite and `pnpm coreguard:lab` with `COREGUARD_PILOT=1`: results below under **Release checks**.
- **Local browser run** (localhost, bookone_test; the seeded operator and the P0b sign-up test account):
  - **Settings → Invoicing:** chose the billing company (a VAT-registered pilot company), saved how to pay.
  - **Customer, read-only after trial:** chose Yearly → INV-20261218-0001 for LKR 88,500.00 (75,000 + 18 % VAT), 18 Dec 2026 to 17 Dec 2027, due 25 Dec 2026, posted as a tax invoice (Dr 1300 88,500 / Cr 4000 75,000 / Cr 2200 13,500). Invoice page and how to pay shown.
  - **Payments:** a cheque of 50,000 (uncleared; Void disappeared once money was paid), then a bank transfer of 38,500 (cleared the same day). Too much was refused. Paid in full → invoice Paid, the company **active** with the period 18 Dec 2026 – 18 Dec 2027; receipts Dr 1100 / Cr 1300 88,500; Mark cleared set the cheque's date.
  - **Issue invoice now** billed the next period (18 Dec 2027 – 17 Dec 2028); **Void** with a reason posted SR-20261218-0001 (Dr 4100 75,000, Dr 2200 13,500 / Cr 1300 88,500) and the invoice shows Void. A sales return with lines that have no product works.
  - **Suspended for billing** with an open invoice: the owner's suspended page lists the invoice, period and how to pay.
- **Found and fixed in the browser run:**
  - "Issue invoice now" billed from today, which collided with a paid period; it now bills the next period not yet invoiced. The first version of that fix dated the invoice on the period start, which the guard refused ("not due before it is issued") — **after** the billing company had posted the sales invoice, leaving it unlinked. Fixed twice: the issue date is today again, and every posted document now carries a reference for its subscription, period and attempt, so a retry links an unlinked document instead of posting another (or refuses with a clear message if prices changed). The one unlinked test document stays in the local test database.
  - A part-paid invoice said "Unpaid"; it now says **Part paid**.
  - Invoice page head: back link, title and text were crowded on one row and the title wrapped; the back link now sits on its own row.
  - Invoice tables wrapped amounts and numbers onto two lines; they stay on one line now.
  - On phones the invoice card was 720 px wide (the lines table set the grid column); tables now scroll in `.table-wrap` and the card fits 375 px.
  - The suspended page's last paragraph was larger than the rest; sizes now match.
  - The banner said "Contact BookOne to subscribe" after a trial; it now points to Subscription.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Control Room → Billing keeps its ScreenTabs overview; the new **Invoices** tab follows the Subscriptions tab (card head with count, `SearchField` and one-line `SelectField` filter, `PagedTable` 10 rows, empty state says how to clear the filter).
- Forms use registry `SelectField`, `DateField`, `AmountField`, `TextField`, `TextAreaField`; no native select or date input.
- Writes go through `withFormPending` with shared `Button` variants and `ConfirmDialog` (void asks for a reason; mark cleared asks for the date; issue invoice explains what is billed); status toasts for results; guard refusals shown in plain words.
- Amount columns use `th-num` / `td-num`; billing amounts, numbers and dates don't wrap (`billing-nowrap`).
- Invoice pages: `FormBackLink` on its own row, `ux-head` with the print button; the printable card hides the shell, banner and actions when printed.
- New CSS: `.cr-billing-note`, `.cr-billing-row-actions`, `.billing-invoice*`, `.billing-how-to-pay`, `.billing-nowrap`, `.access-suspended-billing`, `.subscription-plan-choice`, print rules.
- Shared consumers: `allocateDocumentPaymentBody` (all Receive Payments; behaviour unchanged unless `alreadyAuthorized` is passed by the platform path), `createCommercialDocumentWithUser` (unchanged), the billing job, the shell banner, the suspended page, the subscription panel and page.
- **Layout checked:** Control Room → Billing (Invoices, Settings), the company Subscription tab with its dialogs, the invoice page, Settings → Subscription at 1366 × 768; Billing and the company tab at 768 × 1024; Billing, the company tab, the invoice page and the suspended page at 375 × 812 with a script finding no element wider than the screen outside a scrolling table.
- **Seen, not changed:** on phones the menu opens above the page (existing behaviour). The company tab's "Billing" line says "Yearly · licence LKR 7,500.00 a month + VAT" (P0b wording).

## Not in P0c (follow-ups)

- Refunds and chargebacks: supported by the schema and guards, no screen yet.
- AI credit invoices (kind `ai_credits` is reserved): the AI credits slice.
- Sending reminders by email or in the app: the notifications slice (reminders are recorded now).
- Golden company GC-014 as a replayable scenario: the golden language has no platform billing events yet; guard tests cover its events 1 and 11.
- The invoice prints with BookOne's platform layout, not the billing company's print design.
- Export from the suspended page (the owner can ask BookOne to make the company read-only for a backup).
- Pre-existing risk noted: `createCommercialDocumentWithUser` is an exported server action that takes a user object; it should check the session itself.

## Files

- `packages/db/migrations/097_platform_invoices.sql`
- `packages/coreguard/src/checks/partners/CG-R10.ts`, `src/guards/manifest.ts`, `src/surface.ts`, `src/version.ts`, `package.json`, `ruleset.lock.json`, `ratchet.json`; tests `platform-invoices-g26.postgres.test.ts`, `detectors/CG-R10.test.ts`, `pg-harness.ts`
- `apps/web/src/lib/platform-invoices.ts` (new), `platform-billing.ts`, `billing-words.ts`, `coreguard-labels.ts`
- `apps/web/src/app/actions/platform-billing.ts`, `documents.ts`
- `apps/web/src/app/control-room/billing/page.tsx`, `control-room/billing/invoices/[id]/page.tsx` (new), `control-room/companies/[id]/page.tsx`, `company/subscription/page.tsx`, `company/subscription/invoices/[id]/page.tsx` (new), `company-suspended/page.tsx`
- `apps/web/src/components/control-room/{billing-console,subscription-panel,company-form}.tsx`, `components/billing/{platform-invoice-view,print-button}.tsx` (new), `components/company/choose-plan.tsx` (new), `components/layout/bookone-shell.tsx`, `app/globals.css`
- `scripts/coreguard/seed.ts`
- Help: `content/docs/getting-started/subscription.mdx`, `company-status.mdx`
- Docs: PARTNER_PROGRAMME_DESIGN.md 6.12, ROADMAP_REMAINING, TASK_LOG, PROJECT_STATUS; coreguard CHANGELOG, IMPLEMENTATION_GUIDE, KNOWN_ERRORS, FINANCIAL_SURFACE, PLATFORM_DB_ALLOWLIST

## Release checks

- CoreGuard Postgres suite on bookone_test (`COREGUARD_REQUIRE_POSTGRES=1`): 94 files, 636 of 637 tests passed, including `platform-invoices-g26` (35) and `platform-billing-g26`. The one failure was the ratchet in `registry.test.ts`, which ran before `ratchet.json` was updated; re-run afterwards, the registry test passes (10/10).
- `pnpm coreguard:lab` on bookone_test with `COREGUARD_PILOT=1`: migrate passed (migrations twice, the second on the owner login; platform checks clean), guards 50, flows 32, detectors 193, pilot, golden 12 and restore-agreement 12 all passed. Browser and properties are blocked locally; they run in the image workflow.
- Gate: `npx tsx scripts/coreguard/gate.ts --base 067f0eb` on the commit.

## Follow-up fix (v2.75.1)

- The image and Production Check builds for 9401617 and 08eba5f failed `packages/auth/test/drizzle-push-table-filter.test.ts`: the four P0c tables (`platform_invoices`, `platform_invoice_lines`, `platform_payments`, `platform_dunning_events`) were not excluded from the drizzle-kit push in `packages/db/drizzle.config.ts`, so a push on start could have dropped them. Neither build deployed. They are now excluded (`!platform_invoice*`, `!platform_payments`, `!platform_dunning_events`); the AI credit tables were already covered by `!ai_*`.
- The lock passed locally only because Turbo replayed a cached result: the auth package's test did not depend on files in `packages/db`. `turbo.json` now gives `@bookone/auth#test` the push config, migrations and schema as inputs; with the old filter it fails locally, with the new one it passes.
- Checks: `pnpm turbo run test --continue --force` (12/12), `pnpm lint`, `pnpm typecheck`; gate `--base 08eba5f`.
