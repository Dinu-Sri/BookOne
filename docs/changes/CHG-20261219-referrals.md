# CHG-20261219-referrals — Referrals, attribution and the commission ledger (P1, second slice)

Status: done, v2.80.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-19. Owner: "ok lets start p0 and p1 together and push. we will finsih parter program and come back to rest of the parts in roadmap." P0 and P1 ship in three releases; this is the second (docs/PARTNER_PROGRAMME_DESIGN.md 9.3, 9.4, 9.7, 9.10, 28).
- Product version: 2.79.0 → 2.80.0, base f3d2b6b. Migration 103. CoreGuard 2.28.0 → 2.29.0.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What changed

- **Migration 103** (`103_referrals.sql`): `referral_codes`, `referral_clicks`, `referral_leads` (registration number and phone encrypted, with hashes for uniqueness), `referral_attributions`, `referral_disputes`, `partner_commission_entries`; `platform_payment_commissionable` (a payment's share of licence and add-on lines, before VAT; AI credits earn nothing); `partner_is_live_referrer`, `partner_shares_member`; `referral_attribute_code` (attributes a new company to a code or link, never raises); `referral_run_once` (locks or voids self-referrals at the first cleared payment, accrues, releases, claws back, expires leads, deletes link visits older than 120 days). Row-level security on every table: the Hub reads its own partner's rows, a company reads only its own attribution.
- **Sign-up and links:** `/r/CODE` records a visit (one per visitor per day), sets a 90-day `link:` cookie (never over a typed code) and opens sign-up with the code filled in. The sign-up form has **Referral code (optional)**. The company is attributed in the same transaction that creates it (`ensureBookOneUser`); a bad code never blocks sign-up.
- **Partner Hub → Referrals** (`/hub/referrals`): Overview (visits, sign-ups, paying, leads, held and released commission, how it works), Codes and links (default code, up to 20, turn off), Leads (register, renew once, withdraw; first partner keeps it), Companies (hidden names shown as "A company"), Earnings (owners, admins and finance). Writes need two-factor sign-in.
- **Settings → Subscription** (licence companies, not complimentary): **Referral code** before the first payment; once attributed, "You joined through …", **Not right?** within 30 days of the first payment, **Hide our name / Show our name**. Partners are told of new sign-ups by email and in the Hub.
- **Control Room → Partners**: Attributions (filter, **Record a referral** with reason and evidence, **Approve** by another operator, **Void** before the first payment or **End** after it, with a reason) and Disputes (**Uphold** voids or ends the attribution, **Reject** keeps it). A partner's page has a **Commission** tab (totals and entries). Every operator action is in `platform_audit_events`.
- **Job:** the billing housekeeping (daily) also matches leads by exact registration number, announces new attributions and runs `referral_run_once`.

## Deviations from the design (recorded in docs/PARTNER_PROGRAMME_DESIGN.md 28)

- Phone numbers of leads are stored (encrypted) and shown masked, but only registration numbers match automatically; a phone match waits for an operator.
- CG-R03 (payouts beyond the released balance) moves to v2.81.0 with the payout runs. The adjust entry is guarded (reason, second operator) but has no screen until then.
- Before the first payment the customer can already raise **Not right?**; after it, for 30 days.

## CoreGuard impact

- Financial surface: migration 103, the harness list, the new tests, the manifest, the lock and the ratchet (70 checks).
- G26 part 3 (`trg_g26_referral_attributions`): one live attribution per company, to a live referrer at its terms' rate; manual ones with reason, evidence and a second operator; never the billing company, a partner who shares a member (by sign-in email) or the registration number; company, partner, source, rate and terms never change; locks only at the first cleared payment; ended and void are final.
- G26 part 2 (`trg_g26_commission_entries`): append-only ledger. Accrual on a cleared payment while the attribution is in force, basis = commissionable amount, amount = basis × rate half a cent up, release after the hold; a release never early or beyond what is left; a clawback names a refund or chargeback of the paid invoice and never exceeds what was earned; an adjustment needs a reason and a second operator.
- New checks CG-R01 (commission missing, wrong or outside the attribution), CG-R02 (refund or chargeback without its clawback), CG-R06 (self-referral or two live attributions); high, area platform, tenant scope, full cadence; detector tests 11/11.
- `referrals.postgres.test.ts` 18/18 (commissionable amount; codes and leads rules; G26 parts 2 and 3; `referral_attribute_code`; lock, accrue, release, clawback; a yearly payment released monthly; self-referral void; a company login can do nothing with either function).
- Platform login allowlist: `apps/web/src/lib/referrals.ts | 1`.
- Archives: the new tables are platform rows (no company archive includes them; a company's attribution is read through RLS only).

## Tests and checks run

- See the Results section below for lint, typecheck, the full test run, the CoreGuard Postgres suite, the lab and the gate.
- **Local browser run** (localhost, bookone_test; the local test partner, a new local test account and the local pilot operator):
  - Hub → Referrals: the default code shown; **Add code** made `LAUNCH-2027`; a lead registered (registration number shown, phone masked, valid 90 days).
  - `/r/LAUNCH-2027` while signed out: the visit was recorded and sign-up opened with the code filled in; the new account's company was attributed (pending, code, 15 %).
  - Settings → Subscription of that company: "You joined through Nimal Partner"; **Hide our name** switched to "Your name is hidden from them"; **Not right?** sent a dispute ("BookOne is looking into it").
  - Control Room → Partners → Disputes: **Uphold** voided the attribution ("Dispute upheld"). Attributions: **Record a referral** for the same company created a manual one waiting for approval, with **Approve** disabled for the operator who proposed it. The partner's Commission tab showed empty totals.
  - Found and fixed in the run: lead and attribution form fields indented by the tab-panel padding inside cards; the attributions table too wide (Source and Rate folded into Referrer and Earned; shorter status labels); raw end reasons; "1 total" on empty tables (empty states instead); the commission cards touching the panel edges.
  - Layout at phone (375) and tablet (768): nothing wider than the screen outside tables and the tab strip on every Hub Referrals tab, Control Room Attributions and Disputes, and the partner Commission tab.
  - Not exercised in the browser: a cleared payment producing commission (no payment recorded locally); the job is covered by the Postgres tests.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Screens with sections use `ScreenTabs` with `?tab=` (Hub Referrals; Control Room Partners gains Attributions and Disputes; the partner page gains Commission); tables are `PagedTable` (10 rows); empty lists show `.ux-empty`; cards use the `.ux-card` kit.
- Registry `SelectField`, `TextField`, `TextAreaField`, `SearchField`; no native select or date input. The login field reuses the existing `AuthField`.
- Writes go through `withFormPending` with status toasts; reasons and disputes through `askText`; buttons are the shared `Button` (primary, secondary, ghost).
- New CSS extends the existing `.hub-*` classes and CSS variables; responsive at 375/768.

## Results

- `pnpm lint` 7/7, `pnpm typecheck` 15/15.
- `pnpm turbo run test --continue --force`: 10 of 13 packages passed at once; commerce (storefront VAT quote), storefront (isolation) and agent-bridge (OAuth workflow) each had one test time out at 5 s under load. Rerun on their own: 169/169, 22/22 and 194/194. This change touches none of them.
- CoreGuard Postgres suite: 103 files, 720 tests passed (including `referrals.postgres.test.ts` 18/18, detectors CG-R01, CG-R02, CG-R06, the registry, lock and ratchet).
- Lab (`COREGUARD_PILOT=1`): migrate passed (fresh schema, migrated twice, platform checks clean); guards 50, flows 32, detectors 206, pilot, golden 12 and restore-agreement 12 passed. Browser and properties are blocked locally; they run in the image workflow.
- Gate `--base f3d2b6b`: run after the commit (see the commit's push).

## Follow-ups

- v2.81.0 (migration 104): monthly runs, payouts with withholding, journals in the platform billing company, bank file, statements, fraud flags and review, commission adjustments screen; CG-R03, CG-R04, G26 part 4.
- Lawyer and accountant: final Referral Terms text (publish as version 2).
