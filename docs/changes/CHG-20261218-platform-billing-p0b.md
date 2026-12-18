# CHG-20261218-platform-billing-p0b — BookOne prices, subscriptions and trials (P0b)

Status: done, v2.73.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-18. Owner instruction: "deployed. start P0 billing". Owner decisions: existing companies, and free companies given to partners for learning and testing, are **complimentary** (a status an operator sets, full access, no invoices, no dunning, no trial end); billing ships in **two slices**: P0b now (prices, subscriptions, trials, statuses that drive the access gate, Control Room → Billing, the company's Subscription page), P0c next (platform billing company GC-014, invoices, payments, dunning).
- Product version: 2.72.1 → 2.73.0. CoreGuard 2.24.0 → 2.25.0 (guard G26 for migration 096, check CG-R10 revision 2).
- Design: docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.3, 6.5, 6.10 and the new **6.11 "What P0b built"**.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Financial surface: migration 096 is on it (prices are `numeric(14,2)`, formatted and parsed as text). The P0b app files post nothing to any company's books and handle prices only as text, so they are not added to the surface.

## What it is

- **Prices** (Control Room → Billing → Prices): licence, extra company, extra website, AI credit packs; public and partner (wholesale); monthly, yearly, once. A price is never edited: a new price starts on a date, not before the current one, and earlier prices are kept and shown. Defaults from 2026-12-01: licence 7,500 / 75,000 (partners 5,000 / 50,000), extra company 3,750 / 37,500 (2,500 / 25,000), extra website 2,500 / 25,000 (1,650 / 16,500), AI packs 1,000 / 5,000 / 10,000, all + VAT.
- **Subscriptions:** one per licence company. Statuses free trial, active, payment due, read-only, paused, suspended, cancelled, complimentary. The access gate now takes the stricter of the company's own status (P0a) and its subscription's; an extra company follows the subscription it is on.
- **Complimentary:** every company that existed when migration 096 first ran was made complimentary (reason "customer from before billing"). Operators can make any company complimentary with a reason (partner learning or demo company, BookOne's own, promotion).
- **Trials:** sign-up starts a trial (14 days, a setting). A company added from Settings becomes an extra company on its parent's subscription; incorporation moves the sole proprietorship's subscription to the new company. Control Room's New company asks: free trial, or complimentary with a reason. A trial that has ended becomes read-only ("The free trial ended"), by a job every 10 minutes (`BILLING_BACKGROUND=off` turns it off) and at once when the company is opened.
- **Control Room → Billing:** Subscriptions (search; filter by status, trials ending within 7 days, no subscription, extra companies), Prices (current, upcoming, earlier; New price), Settings (trial days, VAT rate). Head shows the licence price and counts.
- **Control Room → Companies → (company) → Subscription:** status with its meaning, reason and note; trial end; billing period and licence price; extra companies; history with who changed it. Change status, Extend trial, Billing period; Start free trial / Make complimentary when there is none. An extra company links to the subscription it is on. `#subscription` opens the tab.
- **ERP Settings → Subscription** (owners and admins): status, trial end, what the licence includes, the companies on it, history, and "contact BookOne" until P0c.
- **Banner:** a subscription reason (for example "The free trial ended") with a Subscription link for owners and admins; a calm blue notice in the last seven days of a trial. The suspended page shows the subscription's reason when the subscription suspended the company.
- Every Control Room billing change is in Control Room's audit (`platform_audit_events`); the database writes the subscription history itself.

## CoreGuard impact (required)

- Rules and tests were written before the code (Rule Zero).
- **Migration 096_platform_billing.sql** (idempotent; prices seeded with `WHERE NOT EXISTS` because the guard runs before `ON CONFLICT`; the complimentary backfill runs once, when no subscription exists yet).
- **Guard G26 (096):** `trg_g26_prices`, `trg_g26_subscription`, `trg_g26_subscription_history`, `trg_g26_subscription_events`, `trg_g26_subscription_items` (rules in docs/coreguard/IMPLEMENTATION_GUIDE.md). Functions `platform_subscription_state`, `tenant_subscription_id`, `tenant_access_state` (now company + subscription), `tenant_access_detail`, and the app helpers `platform_start_trial`, `platform_attach_extra_company`, `platform_move_subscription`, `platform_expire_trials`.
- **Check CG-R10 revision 2:** change points come from company and subscription history together; also finds a trial ended over a day ago that is still a trial.
- Tests: `platform-billing-g26.postgres.test.ts` (catalogue, prices, subscriptions, add-ons, gate integration, helpers, row-level security), `detectors/CG-R10.test.ts` (+2 cases), registry, manifest and lock (67 checks, 10 guard migrations).
- Row-level security: a company reads only its own subscription, items and events; all writes go through the platform login (`apps/web/src/lib/platform-billing.ts`, listed in PLATFORM_DB_ALLOWLIST.md) or the security-invoker helpers inside the sign-up and company-creation transactions.

## Tests and checks run

- `pnpm lint` (6/6), `pnpm typecheck` (14/14) and `pnpm turbo run test --continue`. The first run found one failure, `nav-access.test.ts`: the new **Subscription** menu item is BookOne's record, not a company screen. It is now in the test's list of special items, set by `getTenantInfo` for owners and admins.
- `pnpm coreguard:lab` on bookone_test with `COREGUARD_PILOT=1`: migrations ran twice (proving 096 is idempotent), with clean platform checks. Guards 50, flows 32, detectors 192, pilot, golden 12 and restore-agreement 12 all passed. Browser and properties are blocked locally; they run in the image workflow.
- CoreGuard Postgres suite on bookone_test (`COREGUARD_REQUIRE_POSTGRES=1`): 93 files, 601 tests passed, including `platform-billing-g26.postgres.test.ts`, `access-gate-g26` and the registry (manifest and lock).
- **Local browser run** (localhost, bookone_test, a seeded BookOne operator and one new test account):
  - **Billing → Subscriptions:** lists every company with filters and counts.
  - **Billing → Prices, new price:** adding a licence price from 31 Dec 2026 showed it as Upcoming. Adding a second price for the same date was refused with "There is already a price from that date. Choose another date."
  - **Companies → Subscription:** Change status to Read-only with a reason updated the badge and history, and the company read read-only in the database.
  - **Sign-up:** started a 14-day trial at LKR 7,500 with one history event. With the end moved three days ahead, the blue notice said "Your free trial ends in 3 days". With the end moved into the past, the company was read-only at once, with the banner and Settings → Subscription saying the trial ended.
  - **Control Room → New company:** Complimentary with the reason "Partner learning or demo company" was saved as complimentary.
- **Found and fixed in the browser run:**
  - The billing audit write failed after a successful save, because of postgres.js JSON in this client. It now sends JSON text, and the audit row was checked.
  - In tables, amounts are right-aligned with the shared `td-num` / `th-num`, and dates are left as plain text.
  - A complimentary subscription said "Billed monthly"; it now says "Not billed (complimentary)".
  - The backfill note shown to companies said "(P0b)"; it is now "Free of charge until BookOne tells you otherwise".
  - "Paying BookOne" is hidden for complimentary companies.
  - The banner joined the trial note to the next sentence; a note now ends with a full stop, the trial note isn't repeated, and the links are separated.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Control Room → Billing is a ScreenTabs overview like Control Room → AI (h1 for screen readers, head summary, three tabs; the Subscriptions tab count shows trials ending within 7 days plus companies with no subscription).
- Lists use the existing `.table` and shared `PagedTable` (10 rows a page); filter with registry `SearchField` and one-line `SelectField`; empty state says how to clear it.
- Forms use registry `SelectField`, `DateField`, `AmountField`, `TextField`, `TextAreaField`; no native select or date input. Disabled fields carry a `disabledReason`.
- Writes go through `withFormPending` (Working… please wait) with shared `Button` variants (primary for the main action, secondary or ghost for the rest) and the shared `ConfirmDialog`; status toasts for results; guard refusals shown in plain words.
- The company Subscription tab is rendered outside the company form, so Enter in its dialogs never saves the company.
- New CSS: `.cr-billing-*` (grid 3 → 2 → 1 columns), `.subscription-includes`, `.access-banner.is-info` (uses `--info` and `--info-soft`).
- Shared consumers: `tenant_access_state` (every `withTenantContext`, Commerce, AgentBridge, Storefront and the ERP gate), `requireTenantContext`, `loadPermissions`, sign-up, Settings → Company Details (new company), incorporation, Control Room New company, `getTenantInfo` and the shell banner. Full companies behave exactly as before; complimentary and trial companies are full.

- **Layout checked:**
  - Control Room → Billing at 1366 × 768, 768 × 1024 and 375 × 812 (Subscriptions, Prices, Settings).
  - Settings → Subscription at 1366 × 768, 768 × 1024 and 375 × 812.
  - Company Subscription tab and its dialog, and New company → Owner, at 1366 × 768.
  - No page scrolls sideways; wide tables scroll inside their own `.table-wrap`.
- **Found and fixed:** the search box and the Show filter on Subscriptions did not line up (labels aligned, bottoms aligned).
- **Seen, not changed:** on phones the menu opens above the page (existing behaviour); the company record's top-right badge shows the company's own status, not the subscription's.

## Follow-ups

- **P0c:** platform billing company (GC-014), invoices, payments, dunning; until then a trial that ends is read-only and the way out is to contact BookOne.
- One licence with every module is a price only: plans and module ceilings are unchanged.
- Extra website slots are recorded as a product but not enforced.

## Files

- `packages/db/migrations/096_platform_billing.sql`, `packages/db/src/billing.ts`, `packages/db/src/index.ts`, `packages/db/drizzle.config.ts`
- `packages/coreguard/src/checks/partners/CG-R10.ts`, `src/guards/manifest.ts`, `src/version.ts`, `package.json`, `ruleset.lock.json`; tests `platform-billing-g26.postgres.test.ts`, `detectors/CG-R10.test.ts`, `pg-harness.ts`
- `packages/auth/src/session.ts` (trial at sign-up; gate from the database), `packages/auth/src/permissions/load.ts`, `packages/auth/test/nav-access.test.ts`
- `apps/web/src/lib/platform-billing.ts`, `billing-words.ts`, `coreguard-labels.ts`, `nav-suites.ts`, `nav-hints.ts`, `nav-visibility.ts`
- `apps/web/src/app/actions/platform-billing.ts`, `platform.ts`, `company-settings.ts`, `entity-lifecycle.ts`, `workspace.ts`
- `apps/web/src/app/control-room/billing/page.tsx`, `control-room/companies/[id]/page.tsx`, `company/subscription/page.tsx`, `company-suspended/page.tsx`
- `apps/web/src/components/control-room/{billing-console,subscription-panel,company-form}.tsx`, `components/company/subscription-history.tsx`, `components/layout/bookone-shell.tsx`, `app/globals.css`
- Help: `content/docs/getting-started/subscription.mdx` (new), `company-status.mdx`, `meta.json`
- Docs: PARTNER_PROGRAMME_DESIGN.md 6.11, coreguard CHANGELOG, IMPLEMENTATION_GUIDE, KNOWN_ERRORS, PLATFORM_DB_ALLOWLIST; `scripts/coreguard/seed.ts` (pilot clean-up removes subscriptions)
