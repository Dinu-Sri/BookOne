# CHG-20261221-partner-slice-3b — Partner slice 3b: welcome discount, fraud review, commission adjustments, PDF statements

Status: done, v2.84.0, migration 105.

- Author/agent and date: Claude (Opus 5.5), 2026-12-21. Owner: "Start slice 3b" (docs/HANDOFF.md section 2).
- Design: docs/PARTNER_PROGRAMME_DESIGN.md 9.2 (welcome discount), 9.5 (statements), 9.8 (fraud rules), 9.12 (operator flows), 18.2.
- Product version: 2.83.0 → 2.84.0, base 1907d02. Migration 105. CoreGuard 2.32.0 → 2.33.0 (76 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Split

HANDOFF listed six items for 3b. This change builds four of them; two wait on outside answers:
- **3b (this change):** the welcome discount, fraud review with holds, the commission adjustments screen, and PDF statements.
- **3c (later):** VAT-registered partners' commission invoices (9.6). The accountant must confirm input VAT on partner commission, and the Inland Revenue Department must answer on self-billing (Q7).
- **Bank layouts:** waits until BookOne's bank says whether it accepts the plain CSV.

## Design as built

1. **Welcome discount on the invoice line.** `platform_invoice_lines` gains:
   - `discount`;
   - `discount_kind`: only `referral_welcome` for now;
   - `discount_months`;
   - `discount_attribution_id`.

   A line's amount is quantity × unit price less its discount. The discount is on the licence line of a subscription invoice issued while the company has a live attribution (pending or active), at the rate and for the number of months in the attribution's terms (`welcome_discount_bp` 2000, `welcome_discount_months` 3).
   - A monthly invoice uses one month of the allowance.
   - A yearly invoice uses whatever is left, up to 12: the discount is the yearly licence × rate × months ÷ 12, rounded half up once.
   - Months used on invoices that were later voided return to the allowance.
   - The sales invoice in the billing company carries the same amount as a line discount, so the books and the platform invoice agree.
   - The commissionable amount (`platform_payment_commissionable`) already sums the line amounts, so commission is on what is actually paid, as the design requires.
   - The allowance runs from when the referral is recorded. A code entered after the first invoice was issued, but before it was paid, discounts the next invoices.
   - Coupon stacking (9.8): no other promotion exists yet, so there is nothing to combine.
2. **Fraud review.** `partner_fraud_findings` holds one finding per partner, rule and company, ever. A cleared finding is not raised again.

   | Rule | What it finds | Hold? |
   |---|---|---|
   | `shared_member` | A member of the company is also a member of the partner (people who joined after the attribution) | Yes |
   | `email_domain` | The company's people and the partner share a non-public email domain | Yes |
   | `shell_company` | A paying company with no documents, no transactions and at most one active member, 90 days after its first cleared payment | No: listed for review only |
   | `shell_pattern` | Two or more shell companies of one partner that are not cleared | Yes |

   - `public.partner_fraud_scan()` runs before every payout draft and with the billing housekeeping.
   - A holding finding opens (or joins) a payout hold with the new source `fraud`.
   - An operator **clears** the finding (with a note) or **confirms** it (with a note). Confirming ends the attribution with reason `fraud`, keeps the hold, and points the operator to a negative adjustment (four eyes) to void the commission.
   - A fraud hold is released only when none of its findings are still open.
   - Phone, bank account and card matches are not checked yet: BookOne does not record the paying account or a company phone.
3. **Commission adjustments.** `partner_commission_adjustments` stores proposals:
   - one operator proposes (partner, optional company, amount + or −, reason);
   - another operator approves, which writes the `adjust` ledger entry (maker as `created_by`, approver as `approved_by`) in the same transaction, or rejects it with a note.
   - The adjustment moves the month's net commission, so it lands in that month's booking.
4. **PDF statements.** A printable statement page in the Hub, saved as PDF from the browser (Print → Save as PDF), as BookOne invoices already are. It sits beside the CSV and shows the same rows from one shared query.

## What changed

- **Migration 105** (`105_partner_slice_3b.sql`):
  - `partner_programme_settings.welcome_discount_from`;
  - invoice line discount columns and `welcome_months_used`, `welcome_discount_amount`;
  - `partner_fraud_findings`, `partner_fraud_scan()`, `partner_fraud_hold()`, the hold source `fraud`;
  - `partner_commission_adjustments`;
  - guards as listed under CoreGuard impact.
- **Welcome discount** (`lib/platform-invoices.ts`):
  - `issueSubscriptionInvoice` puts the discount on the licence line and on the billing company's sales invoice line, and checks the posted subtotal against the discounted lines.
  - The invoice view shows a **Welcome discount** row under the licence line.
  - Settings → Subscription → Referred by shows the discount and the months left (`companyReferral`, `ReferralCard`). The line "your price is the same" is gone.
- **Fraud review** (`lib/partner-review.ts`):
  - the scan runs before a payout draft, again before the bank file (a partner held since approval stops the file: cancel and draft again), and with the billing housekeeping;
  - Control Room → Partners → **Fraud review** tab: Run the checks now, Not fraud, Confirm fraud;
  - **Who can be paid** says "on hold for fraud review";
  - the Holds card marks fraud holds and offers no Release for them (they release when cleared).
- **Adjustments:** Control Room → Partners → **Adjustments** tab: propose (partner, optional company, amount, reason); another operator approves or rejects. Your own proposal shows "Another operator decides".
- **Statements:**
  - `partnerStatement` is shared by the CSV and the new printable page `/hub/payouts/statement/[month]` (two-factor sign-in, money roles);
  - the Hub's Statements tab gains **View or print (PDF)**;
  - print hides the Hub's top bar and menu.
- **Actions** (`actions/partner-payouts.ts`): clear, confirm, scan, propose, approve, reject. Each is operator-only and audited.
- **Docs:**
  - `getting-started/partners`: welcome discount, checks, adjustments, PDF statements;
  - `getting-started/subscription`: the welcome discount for customers; Fraud review and Adjustments for operators;
  - design section 28 as built.
- **Browser lane:**
  - `e2e/partner-e2e.ts` holds the shared steps (open, toast, answer, `checkLayout`), and the 3a spec uses it;
  - new `coreguard-partner-slice-3b.spec.ts`.

## CoreGuard impact

- **G26 part 4, continued (migration 105):**
  - `trg_g26_platform_invoice_lines` replaced. It keeps 097's rules and adds: amount = quantity × price − discount; the welcome discount rules in item 1.
  - New `trg_g26_fraud_findings` and `trg_g26_commission_adjustments`.
  - `trg_g26_payout_holds` replaced. It keeps 104's rules and adds: a fraud hold is released only when its findings are decided.
- **CG-R11 (high, new):**
  - a welcome discount that differs from its terms, goes past the allowed months, or names another company's attribution;
  - a subscription invoice issued while the company had months of welcome discount left that has no discount.
- **CG-R12 (high, new):**
  - a payout line paid while a fraud finding of its partner was open;
  - an open holding finding without an open fraud hold;
  - an approved adjustment proposal whose ledger entry differs.
- Tests written first:
  - `partner-slice-3b.postgres.test.ts`;
  - detectors `CG-R11.test.ts` and `CG-R12.test.ts`.
- CI-6: no new direct ledger writer. The discount travels through the existing sales invoice path.
- CI-12: the new `lib/partner-review.ts` is added to `PLATFORM_DB_ALLOWLIST.md`. `lib/partner-payouts.ts` and `lib/platform-invoices.ts` were already listed.

## Tests and checks run

- **Tests first:** `partner-slice-3b.postgres.test.ts` (12) and detector cases for CG-R11 (4) and CG-R12 (3), registry, ratchet and lock (76 checks).
- **Lint and typecheck:**
  - `pnpm lint`: 7/7.
  - `pnpm typecheck`: 15/15. It found one test parameter typed too narrowly (`CG-R11.test.ts`), now fixed.
- **Package tests:** `pnpm turbo run test --continue --force --concurrency=2`: 13/13.
  - At full concurrency the `auth` package's test workers crashed under machine load ("Worker exited unexpectedly"); no test failed.
- **CoreGuard Postgres suite:** 111 files, 772 tests, passed.
- **`pnpm coreguard:lab`:** migrate, guards (50), flows (32), detectors (232), pilot, golden (12) and restore-agreement (12) passed. Browser and properties are blocked locally (they run in the image workflow).
- **Pilot browser lane** (`COREGUARD_PILOT_BROWSER=1`): 12/12, with the new `coreguard-partner-slice-3b.spec.ts`. Earlier runs found three things, now fixed:
  1. **A test selector matched two rows.** The licence line's description also says "welcome discount"; the test now checks the discount row's class.
  2. **The pilot cleanup failed.** Issuing a BookOne invoice from the Control Room writes a `platform_audit_events` row naming the pilot owner. `cleanupPilotSeed` now removes the pilot users' platform audit rows before the users. The failed run's leftover companies were then removed by hand (after deleting the "Main counter" POS registers a later migration run gave them), and the next run passed.
  3. **The Hub statement's print button sat past the card's right edge.** The page is now capped at the card's width (`.hub-statement`).
- **Leftovers:** older leftover pilot companies in the local test database (from 14 December and earlier) also gain a POS register on every migration run. The cleanup does not remove POS registers, because the pilot itself never makes one. This is a follow-up, not part of this change.
- **Gate:** `scripts/coreguard/gate.ts --base 1907d02` (result in the commit's checks).

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- [x] **One primary action per view:**
  - Adjustments: **Propose** in the form; **Approve** only on another operator's proposal.
  - Fraud review: secondary **Run the checks now**; **Not fraud** (secondary) and **Confirm fraud** (ghost, behind a confirm with a note) per open row.
  - Hub statement: **Print or save PDF** only.
- [x] **No jargon:**
  - rules shown as words ("Shared email domain", "Possible shell company");
  - statuses as Badges ("To decide", "Not fraud", "Fraud", "Waiting for approval");
  - the partner's hold reason is neutral ("BookOne is reviewing some referrals before the next payout").
- [x] **Formats:** sentence case; money as `LKR 1,500.00` with 2 decimals; the discount row shows the minus.
- [x] **Only applicable actions:** decided findings and adjustments have none; your own proposal says "Another operator decides"; fraud holds have no Release.
- [x] **Empty states:** "Nothing found.", "No adjustments yet.", "Nothing this month."
- [x] **No browser pop-ups:** notes through `askText`; writes through `withFormPending` with status toasts.
- [x] **Layout checked** at 1920, 1366×768 and 768×1024 by the browser spec (`checkLayout`):
  - the BookOne invoice with the welcome discount;
  - Control Room Fraud review;
  - Control Room Adjustments;
  - the Hub statement.

  Print emulation hides the Hub's top bar and menu and the print button.
- [x] **Registry controls only:** `SelectField`, `AmountField`, `TextField`, `PagedTable` (10 rows), `ScreenTabs`, `Badge`, `Button` variants, `FormBackLink`, `PrintButton`. `design-system.test.ts` passes.
- [x] **Navigation:** Control Room → Partners gains the Fraud review and Adjustments tabs, with counts for open work. No new Hub menu item; the statement page is reached from Payouts → Statements.

## Follow-ups

- Slice 3c: VAT-registered partners (9.6), after the accountant and Q7.
- Bank-specific payout file layouts, if the bank needs them.
- Phone, bank account and card fingerprint fraud matches, once BookOne records how a company paid.
