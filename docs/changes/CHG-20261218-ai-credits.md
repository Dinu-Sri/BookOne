# CHG-20261218-ai-credits — AI credits

Status: done, v2.75.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-18. Owner instruction: "once you successfully commit and push, you can start the next phase as well" (after P0c; the next phase is AI credits, docs/PARTNER_PROGRAMME_DESIGN.md 6.7).
- Product version: 2.74.0 → 2.75.0. CoreGuard 2.26.0 → 2.27.0 (guard G24 part 2 and a G26 rule for migration 098, CG-X03 revision 2, CG-R10 revision 4).
- Design: docs/PARTNER_PROGRAMME_DESIGN.md 6.7 and the new **6.13 "What AI credits built"**.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Financial surface: migration 098 and `apps/web/src/lib/platform-invoices.ts` (already on it). No new file joins the surface: `lib/ai-credits.ts` only reads balances; charging is the database function `ai_credit_charge`.

## What it is

- **1 credit = LKR 1.** A finished AI run is charged provider cost × markup (setting, default 1.5) credits and paid from the company's lots: the month's allowance (1,000) or the trial's (300, once) first, then bought and given credits by expiry, oldest first. What no lot can pay is **owed** and the next lot pays it first. With nothing left the next run is refused with "You've used this month's AI credits. Buy more in Settings → Subscription, or wait until {date}."; a run in progress finishes; the rest of BookOne is untouched.
- **Allowance:** given when the company next uses AI or opens its AI or Subscription screens, for each calendar month in Sri Lanka time, only with full access. *Deviation from 6.7:* the calendar month, not the billing day (the AI screens already count use per calendar month).
- **Buying** (ERP Settings → Subscription → AI credits): pack and quantity, **Buy credits** → an `ai_credits` invoice from the billing company at once (Dr 1300 receivable, Cr 2420 AI credits not yet used, Cr 2200 VAT). One open AI credits invoice at a time. Recording its payment adds a purchase lot of exactly its credits, valid 12 months. It never changes access and is never dunned. Extra companies and complimentary companies can buy for themselves.
- **Control Room:** AI → Defaults → AI credits (markup, allowances, validity, low-credit warning); AI → Companies shows credits left (allowance · bought) and **Give credits** (amount, then a reason; audit `ai.company.credits`); Billing → Settings → AI credits account (must be a liability of the billing company). The per-plan AI budget and the per-company budget override are gone.
- **ERP screens:** Company → AI settings gets an **AI credits** card (left, allowance, bought, owed, link to Subscription) before "Use in month"; the owner's monthly limit stays, optional and unbounded. The AI panel's badge and banner show credits.

## CoreGuard impact (required)

- Rules and tests were written before the code (Rule Zero).
- **Migration 098_ai_credits.sql** (idempotent; the harness runs it twice). Tables `ai_credit_lots`, `ai_credit_usage`, `ai_credit_draws` with row-level security (a company reads only its own; no write policy). Functions `ai_credit_invoice_credits`, `ai_credit_cover`, `ai_credit_charge`, `ai_credit_balance`, `ai_credit_grant_allowance`, `ai_credit_adjust` (refused unless the session is the platform login, superuser or table owner). `trg_platform_invoice_paid` adds the purchase lot for AI credits invoices; `platform_overdue_invoices` and `platform_run_dunning` only consider subscription invoices. 097's `trg_g26_platform_invoice` is patched so an AI credits invoice may go to an extra company of the subscription.
- **Guard G24 part 2:** `trg_g24_credit_lots` (allowance only with full access and of the set size; trial allowance only on a trial, once; purchase only from a paid AI credits invoice of the same company for exactly its credits; never deleted; only `used` changes and equals the draws), `trg_g24_credit_usage` (finished run of the same company; credits = round(cost × markup, 2); only `covered` changes and equals the draws), `trg_g24_credit_draws` (insert only; same company; lot valid; never over what is left or owed). **G26:** `trg_g26_ai_credit_invoice_lines` (an AI credits invoice has only pack lines; a subscription invoice has none).
- **CG-X03 revision 2:** kinds `no_steps`, `over_limit` (owner's limit), `no_credits` (run started with a balance of zero or less, after the company's first lot), `unmetered` (finished run with cost, over an hour old, never charged), `lot_mismatch`, `usage_mismatch`, `unsettled`. **CG-R10 revision 4:** its dunning query only looks at subscription invoices.
- Tests: `ai-credits-g24.postgres.test.ts` (21), `detectors/CG-X03.test.ts` (4 cases, 2 new), `detectors/CG-R10.test.ts`, manifest and lock (67 checks, 10 guard migrations), `pg-harness.ts` (098).
- `packages/db/src/archive/format.ts`: the three credit tables are excluded from company archives (platform ledger, like platform invoices).
- `scripts/coreguard/seed.ts`: the pilot clean-up removes credit draws, usage and lots (including lots from the billing company's invoices) before platform invoices.

## Tests and checks run

- Postgres: `ai-credits-g24` 21/21; with `platform-invoices-g26` and `ai-g24` 63/63; CG-X03 detector 4/4; CG-R10 detector passes. App `tsc --noEmit` clean.
- Full lint, typecheck, `pnpm turbo run test --continue`, the CoreGuard suite and the lab: see **Release checks**.
- **Local browser run** (localhost, bookone_test; the seeded operator and the P0b sign-up test account):
  - Control Room → Billing → Settings refused saving until the billing company had a liability account 2420 ("The billing company has no liability account 2420 …"). For this local run account 2420 "AI credits not yet used" was added to the billing company by SQL (the operator is not a member of that company); then the settings saved.
  - Control Room → AI → Defaults showed 1.5 / 1,000 / 300 / 12 / 100; a markup of 0.5 was refused ("The markup is from 1 to 10 …"), 1.5 saved.
  - Customer (active again after its suspended invoice INV-20261218-0003 was paid): Subscription showed 1,000 credits left (allowance). Bought 2 × Small → INV-20261218-0004, LKR 2,360.00 (2,000 + 18 % VAT), toast "Invoice INV-20261218-0004 is ready. The credits are added when it is paid."; posted Dr 1300 2,360 / Cr 2420 2,000 / Cr 2200 360. While it was open the buy controls were disabled with "Invoice INV-20261218-0004 for AI credits is waiting to be paid." (the server refuses a second one too).
  - Operator recorded the payment → the invoice Paid, a purchase lot of 2,000 valid to 18 Dec 2027, the company's status unchanged (active).
  - Control Room → AI → Companies: 3,000 (1,000 allowance · 2,000 bought); **Give credits** 500 with a reason → 3,500.
  - Company → AI settings (after turning the AI module on for the test company in Control Room → Modules): AI credits 3,500, December allowance 1,000 of 1,000, bought 2,500.
- **Found and fixed in the browser run:**
  - The first payment of INV-20261218-0004 failed with "permission denied for table ai_credit_lots": migration 098 had been applied locally as the database superuser, so the app's test logins had no grants on the new tables. Re-running `scripts/coreguard/app-logins.ts` (which re-owns objects and grants, as the production migration owner does) fixed it; production migrations run as the owner whose default privileges grant the app logins.
  - That failure left the billing company's receipt posted and allocated but no BookOne payment row, so a retry would have posted a second receipt. `recordPlatformPayment` now links such a receipt (same invoice, same amount, not voided, not reversed, not linked) instead of posting another. The retry linked it: one receipt, one payment, invoice paid. Guard G26 part 2 still checks the linked receipt (allocated to this invoice for the same amount), so the new path cannot attach a wrong one.
  - The open AI credits invoice showed the subscription text "Pay by the due date to keep everything working"; it now says the credits are added once BookOne records the payment.
  - The reason a second buy is blocked showed twice (under both fields); it now shows once.
  - "Valid until" showed the next day (the lot's exclusive end); it now shows the last day the credits can be used.
  - The lots list could miss this month's allowance on the first visit (read before the allowance was given); it is read after.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- New cards follow the existing settings and subscription cards (`ux-card`, card head, short explanation); no new screen type.
- Forms use registry `SelectField` and `TextField`; no native select or date input. Writes use `withFormPending` with shared `Button` variants; Give credits uses the shared `askText` dialogs; results are status toasts.
- Amount and credit columns use `th-num` / `td-num`; the lots table scrolls in `.table-wrap`.
- Shared consumers: `recordPlatformPayment` (all BookOne payments; the new branch only runs for an unlinked receipt), `loadAiState` / `finishRun` (every AI run), the AI panel, the subscription page, the billing console and subscription panel (period column shows "AI credits").
- **Layout checked:** Settings → Subscription and Company → AI settings at desktop width, 768 × 1024 and 375 × 812 with a script finding no element wider than the screen outside a scrolling table; Control Room → AI and Billing at desktop width.

## Not in this slice (follow-ups)

- Revenue recognition from 2420 as credits are used or expire (Q11, deferred revenue design); expired lots have no journal yet.
- A credit limit before payment; card payment.
- Permission `billing.ai_credits.buy` (owners and admins buy for now) and keeping partner members from buying (no partner registry yet).
- Warnings at 80 %/100 % and low credits by email and in the app (notifications slice); the screens show the meter now.
- The owner's cap on purchased credits only (the existing monthly limit caps all AI use).
- A versioned AI price list; the markup applies to the provider cost already recorded per run.
- AI for read-only companies that still have bought credits (AI stays off when the company is not fully active).

## Files

- `packages/db/migrations/098_ai_credits.sql`
- `packages/coreguard/src/checks/agents/CG-X03.ts`, `src/checks/partners/CG-R10.ts`, `src/guards/manifest.ts`, `src/version.ts`, `package.json`, `ruleset.lock.json`; tests `ai-credits-g24.postgres.test.ts`, `detectors/CG-X03.test.ts`, `pg-harness.ts`
- `packages/db/src/archive/format.ts`, `scripts/coreguard/seed.ts`
- `apps/web/src/lib/ai-credits.ts` (new), `ai-budget.ts`, `ai-runtime.ts`, `ai-reconcile.ts`, `platform-invoices.ts`
- `apps/web/src/app/actions/ai-sessions.ts`, `ai-settings.ts`, `platform-ai.ts`, `platform-billing.ts`; `app/api/ai/sessions/[id]/messages/route.ts`; `app/company/subscription/page.tsx`
- `apps/web/src/components/company/buy-ai-credits.tsx` (new), `components/ai/{ai-panel,ai-settings-form}.tsx`, `components/control-room/{ai-console,billing-console,subscription-panel}.tsx`
- Help: `content/docs/getting-started/subscription.mdx`
- Docs: PARTNER_PROGRAMME_DESIGN.md 6.13, ROADMAP_REMAINING, TASK_LOG, PROJECT_STATUS; coreguard CHANGELOG, IMPLEMENTATION_GUIDE, KNOWN_ERRORS

## Release checks

- `pnpm lint` (6/6), `pnpm typecheck` (14/14) and `pnpm turbo run test --continue` (12/12) passed.
- CoreGuard Postgres suite on bookone_test (`COREGUARD_REQUIRE_POSTGRES=1`): 95 files, 660 of 660 tests passed.
- `pnpm coreguard:lab` on bookone_test with `COREGUARD_PILOT=1`: migrate passed (migrations twice, the second on the owner login; platform checks clean), guards 50, flows 32, detectors 195, pilot, golden 12 and restore-agreement 12 all passed. Browser and properties are blocked locally; they run in the image workflow.
- Gate: `npx tsx scripts/coreguard/gate.ts --base 9401617` on the commit.
