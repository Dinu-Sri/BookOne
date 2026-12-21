# CHG-20261221-partner-payouts — Partner slice 3a: monthly booking, payout runs, withholding, statements

Status: done, v2.83.0, migration 104.

- Author/agent and date: Claude (Opus 5.5), 2026-12-21. Owner: "Start slice 3" (docs/HANDOFF.md section 2).
- Design: docs/PARTNER_PROGRAMME_DESIGN.md 9.5, 9.6, 9.7, 13.1, 15.2, 18.1 part 4, 18.2 (CG-R03, CG-R04).
- Product version: 2.82.0 → 2.83.0, base 4e0acca. Migration 104. CoreGuard 2.31.0 → 2.32.0 (74 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Split

Slice 3 is split in two:
- **3a (this change, v2.83.0, migration 104):** booking per partner per month in the platform billing company, payout runs (draft, approve with four eyes above the limit, bank file, mark paid, returned transfers), withholding through the existing feature, the partner balance fix, Hub Payouts with CSV statements; G26 part 4, CG-R03, CG-R04.
- **3b (next, v2.84.0):** fraud review queue and holds (9.8), commission adjustments screen, PDF statements, VAT-registered partners' commission invoices (9.6), welcome discount (owner: yes, 2026-12-21).

## Design as built (differences from the design)

1. **Booking is a supplier bill, not a journal.** Each month, each partner's net commission (accruals − clawbacks + adjustments of that Colombo month) is posted in the platform billing company as an ordinary purchase bill to the partner's supplier party (Dr partner commission expense, Cr payables), or, when negative, a purchase return (debit note: Dr payables, Cr expense). Reason: BookOne's withholding tax is kept per bill when a bill is paid (WITHHOLDING_TAX_DESIGN.md), with its register and certificates; a journal on a payable account would have no bill for withholding to attach to. The partners' payable is the payables control account, by party. Bills are commercial (no input VAT); VAT-registered partners come in 3b.
2. **The payout is an ordinary supplier payment** of those bills (oldest first), with withholding worked out by the existing feature from the rate and threshold on the partner's supplier party (company data). Dr payables, Cr bank, Cr withholding tax payable.
3. **Ledger kinds `payout` and `payout_return`** (gross amounts) are added to `partner_commission_entries`; withholding is on the payout line, not a ledger kind.
4. **Balance fix:** the partner's payable balance was released + adjusted − all clawbacks, so a clawback taken before release was subtracted from both held and payable. Now per accrual: clawback first reduces what is not yet released; only the part beyond it reduces payable. `public.partner_payable_balance(partner)`.
5. **CG-R03's 180-day negative balance** is a kind of the high check, not a separate warning (a check has one severity).
6. **Bank file** is a plain CSV (beneficiary, bank, branch, account number, net amount, reference) for a bulk CEFTS/SLIPS upload; a bank's own layout is a follow-up if needed.

## What changed

- **Migration 104** (`104_partner_payouts.sql`): payout settings (smallest payout 5,000, second approval above 1,000,000, commission expense account 6050, bank account 1100); `partner_billing_parties`, `partner_payout_holds`, `partner_commission_bookings`, `partner_payout_runs` (one open at a time), `partner_payout_lines`, `partner_payout_line_payments`; ledger kinds `payout`, `payout_return`; `partner_payable_balance(_at)`, `partner_held_balance`, `partner_month_commission`; Hub row-level security on holds, bookings, runs and lines.
- **Booking** (`lib/partner-payouts.ts`, run by the billing housekeeping every 10 minutes and by **Book ended months**): a purchase bill (or purchase return) per partner per ended month in the billing company, idempotent by key and reference; a bill held for approval is reported as waiting.
- **Payouts:** `payablePartners` (balance capped by open bills, and why a partner cannot be paid), draft, remove a line, approve, second approval, cancel, bank file (`/api/partners/payouts/[id]/bank-file`, audited), mark paid (`payPartnerCommissionBills` in `actions/documents.ts`: ordinary supplier payments with withholding, each once by operation key), returned transfer (reverses the payment, returns the money to the balance, opens a hold), holds, settings. Every operator action is in `platform_audit_events`.
- **Control Room → Partners → Payouts**: Who can be paid, Payout runs, Partners in the run, Holds, Payout settings.
- **Partner Hub → Payouts** (`/hub/payouts`): Payouts (payable now, in the hold, every payout with withholding and net) and Statements (month CSV, `/api/partners/statement`, two-factor sign-in; a company that asked to stay unnamed is shown without its name). Referrals and the partner Commission tab show **Paid out** and **Payable now**.
- Docs: `getting-started/partners` (Get paid), `getting-started/subscription` (operators: Payouts), design section 28 as built.
- Pilot cleanup removes payout rows of the billing company; the browser lane gains `coreguard-partner-payouts.spec.ts` (its partner has its own sign-in, as partner members and terms acceptances are never deleted).

## CoreGuard impact

- **G26 part 4** (migration 104), triggers `trg_g26_partner_billing_parties`, `trg_g26_payout_holds`, `trg_g26_commission_bookings`, `trg_g26_payout_runs`, `trg_g26_payout_lines`, `trg_g26_payout_line_payments`; `trg_g26_commission_entries` replaced (103's rules plus payout and payout_return). Manifest, `IMPLEMENTATION_GUIDE.md` and `CHANGELOG.md` 2.32.0.
- **CG-R03** (high) and **CG-R04** (critical), area platform, run on the billing company; registry, ratchet (74), `ruleset.lock.json` regenerated.
- Tests written first: `partner-payouts.postgres.test.ts` (14), detectors `CG-R03.test.ts` (3) and `CG-R04.test.ts` (5).
- CI-6: no new direct writer of ledger tables; the bills and payments go through the existing document and payment paths. CI-12: `lib/partner-payouts.ts` is in `PLATFORM_DB_ALLOWLIST.md`.

## Tests and checks run

- `pnpm lint`: 7/7 passed.
- `pnpm typecheck`: passed.
- `pnpm turbo run test --continue --force`: 12 of 13 passed. `@bookone/commerce` had one timeout under load (`storefront-quote.test.ts`, VAT sweep, 5 s limit); run alone it passed 191/191.
- CoreGuard Postgres suite (`COREGUARD_REQUIRE_POSTGRES=1`): 108 files, 753 tests passed, including the 14 new payout tests and the CG-R03/CG-R04 detectors.
- `pnpm coreguard:lab`: migrate, guards 50, flows 32, detectors 225, pilot, golden 12 and restore-agreement 12 all passed. browser and properties are blocked locally; they run in the image workflow.
- `pnpm coreguard:pilot` with `COREGUARD_PILOT_BROWSER=1`: 11/11 browser specs passed, including the new `coreguard-partner-payouts.spec.ts` (book, draft, approve, bank file, mark paid, Hub statement CSV, returned by bank) with layout checks at 1920, 1366 and 768. Seed cleanup was clean.
- Gate `scripts/coreguard/gate.ts --base 4e0acca`: run on this commit before the push; all 12 CI items must pass.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- [x] Purpose sentence and one primary action per view: Payouts tab's blue button is **Draft a run** while no run is open and **Mark paid** while one is approved (never both); settings Save is secondary. Hub Payouts has no write action.
- [x] No jargon, ids or enums on the main surface: run and line statuses as words with Badge tones; reasons a partner cannot be paid in plain sentences.
- [x] Sentence case; money with 2 decimals (`LKR 9,500.00`); sums as statements (Payable now, Waiting for the hold, Paid out).
- [x] Only applicable actions: Approve only on a draft, Second approval disabled for the operator who approved, Leave out only in a draft, Returned by bank only on a paid line.
- [x] Empty states say what happens next ("No payout runs yet.", "No open holds.", Hub "No payouts yet.").
- [x] Nothing paid without a person: booking is automatic (bills only); every run is drafted, approved (four eyes above the limit) and marked paid by operators.
- [x] No browser pop-ups: reasons through `askText`; writes through `withFormPending` with status toasts.
- [x] Checked at 1920, 1366×768 and 768×1024 by the browser spec (`checkLayout`): Control Room Payouts with an approved run and with a paid run, Hub Payouts and Statements. Finding fixed: at 768 a long status toast widened the header 182 px past the screen on every screen; on screens up to 1024 px the toast now floats under the header. Tables scroll in their cards.
- [x] Registry controls only (`DateField`, `TextField`, `SelectField`, `PagedTable`, `ScreenTabs`, `Badge`, shared `Button` with variants); `design-system.test.ts` passes.
- [x] New menu item: Hub → Payouts (Hub nav has no hints); Control Room gains a Payouts tab on Partners.
- [x] Also fixed: the run's partners did not show after **Draft a run** until a reload (the open run now follows the data).

## Follow-ups

- Slice 3b (v2.84.0): fraud review and its holds (9.8), commission adjustments screen, PDF statements, VAT-registered partners' invoices (9.6), welcome discount (owner: yes, 2026-12-21).
- A month is booked once (unique per partner and month): months booked before the billing company is changed stay in the earlier company; Who can be paid says so. Changing the billing company with unpaid commission needs a procedure if it ever happens.
- Lawyer and accountant: withholding on partner commission (rate and threshold set on each partner's supplier record in the billing company).
