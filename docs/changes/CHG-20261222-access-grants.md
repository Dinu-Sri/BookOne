# CHG-20261222-access-grants — Partner programme P2a: access grants (who can see my books)

Status: done, v2.85.0, migration 106.

- Author/agent and date: Claude (Opus 5.5), 2026-12-21/22. Owner: "can u do p2 and next part together" (P2 and P3, docs/HANDOFF.md section 4).
- Design: docs/PARTNER_PROGRAMME_DESIGN.md section 8 (foundation F3), 16.2 (Hub), 18.
- Product version: 2.84.0 → 2.85.0, base fe0acbe. Migration 106. CoreGuard 2.33.0 → 2.34.0 (77 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Split

P2 and P3 share the CoreGuard version, its lock, the migration numbers and the Hub and subscription code, so they ship one after another, each pushed when green:
- **P2a (this change):** access grants, external memberships re-checked on every request, the banner, the access log, Company → Access, Hub → Clients (section 8).
- **P2b (next):** support partners, tickets with service levels, escalation, client health, the support share, and emergency access (8.6, section 10).
- **P3 (after):** resellers (section 11).

## Design as built

See the "As built, v2.85.0" note in docs/PARTNER_PROGRAMME_DESIGN.md section 28. In short:
- A grant is given by the company (Company → Access → Give access: the partner by its email or referral code, a job, 7 days to 12 months) or asked for by the partner (Hub → Clients → Request access) and approved, narrowed or declined by the company.
- A partner's owner, admin or agent opens the books from Hub → Clients → **Open books**. That makes (or reuses) the person's external membership in the grant's job and switches the person into the company.
- Every request re-checks the grant. When it is no longer live, the person is back in their own company with "Your access to {company} has ended".
- A banner on every screen: "You are in {Company}'s books as {Partner}. Access: {job}, until {date}. Everything you do is recorded."
- Every page opened is written to the company's access log; every change (each `audit_log` row) carries the grant and writes a "Changed" row.
- External members never see the subscription, AI credit purchases or Company → Access, and never manage the team, back up, reset or close the company, whatever the job.
- A sensitive job (team, settings, cashbook, reconciliation, sales or purchase payments, owner) is given or approved only by the owner, who retypes the company name.

Differences from the design (also in section 28): requests decided in place; memberships made on Open books; one membership per person and company (a person on the company's team cannot also be a partner's person there); only `engagement` on the screens; in-app notifications only; no access log filters; emergency access moved to P2b.

## What changed

- **Migration 106** (`packages/db/migrations/106_access_grants.sql`):
  - `access_grant_settings` (maximum days per purpose, the cap of 10 external memberships, 7 days for a request);
  - `access_grants`;
  - `tenant_memberships.kind` (`member` / `external`) and `grant_id`;
  - `external_access_log`;
  - `audit_log.via_grant_id`;
  - functions `access_grant_live`, `access_grant_covers`, `access_grant_can_decide`, `access_grants_sweep`;
  - guard G27 (below);
  - row-level security: the company reads its grants and log, the partner its grants;
  - `partner_shares_member()` and `partner_fraud_scan()` (migration 105) redefined to count only the company's own people, so a partner's person in a referred company is not a fraud finding.
- **Sign-in and permissions** (`packages/auth`):
  - the membership lookups (`session.ts` `andMem`, `permissions/load.ts`) take an external membership only while `access_grant_live`;
  - with no live membership in the active company, the person goes back to their own company (`accessEndedTenantId`);
  - `SessionUser.externalGrantId`;
  - `allows()` refuses `team.*`, `company.backup.*`, `company.lifecycle.*` and `company.reset.*` to external members (`externalDenied`).
- **App** (`apps/web`):
  - `lib/access-grants.ts`: jobs and their risk, grants, the access log, find partner, give, approve or decline, revoke, clients, request, open books, the banner and page log, the sweep;
  - `app/actions/access-grants.ts`: the writes, each checking who is signed in (the company's own people with `team.people.write`; a partner's active owner, admin or agent with two-factor sign-in);
  - **Company → Access** (`app/company/access`, `components/company/access-console.tsx`): Access (give access, current access and requests), Past, Access log; in the Company menu for people who can see the team;
  - **Hub → Clients** (`app/hub/clients`, `components/hub/clients-screen.tsx`): referred companies and companies that gave access, Request access, Open books; a Hub menu item;
  - the shell's banner and "access ended" notice (`bookone-shell.tsx`, `getTenantInfo`);
  - the subscription page, AI credit purchases and Company → Access refuse external members;
  - the company switcher lists an external membership only while its grant is live;
  - the team screens (`actions/team.ts`) list, count and change only the company's own people, so a partner given the owner job never counts as an owner;
  - the billing owner lookups (`lib/partner-payouts.ts`, `lib/platform-invoices.ts`) take only the company's own owner;
  - the billing housekeeping runs `access_grants_sweep()`;
  - G27 wording in `coreguard-error-map.ts` and `coreguard-labels.ts`.
- **Pilot cleanup** (`scripts/coreguard/seed.ts`) removes a pilot company's access log and grants.
- **Help:** new `getting-started/partner-access.mdx` ("Who can see my books"); `partners.mdx` gains "Work in your clients' books".

## CoreGuard impact

- **G27, new (migration 106):** access grants (`trg_g27_access_grants`), their ending (`trg_g27_access_grants_end`), external memberships (`trg_g27_external_memberships`), changes by a partner's person (`trg_g27_audit_via_grant`), the access log (`trg_g27_access_log`) and its settings (`trg_g27_access_settings`). Details in docs/coreguard/CHANGELOG.md 2.34.0.
- **CG-R05 (critical, new):** an external membership live while its grant is not active or over an hour past its end; an active grant over an hour past its end; an access log row outside its grant's live window.
- Tests written first: `access-grants-g27.postgres.test.ts` (7) and detector `CG-R05.test.ts` (4 cases).
- The test harness's base (`base_real.sql`) gains BookOne's real `users.email`, `tenant_roles`, `tenant_role_permissions`, `tenant_memberships` and `audit_log`, which migration 106 builds on.
- CI-12: `lib/access-grants.ts` (1) and `actions/workspace.ts` (1) are added to `PLATFORM_DB_ALLOWLIST.md`; `packages/auth/src/session.ts` goes from 2 to 3 uses (back to the person's own company).

## Tests and checks run

- **Tests first:** `access-grants-g27.postgres.test.ts` (7) and detector `CG-R05.test.ts` (4 cases), registry, ratchet and lock (77 checks).
- **Lint and typecheck:** `pnpm lint` 7/7 (it found a label string broken by an apostrophe, now fixed); `pnpm typecheck` 15/15.
- **Package tests:** `pnpm turbo run test --continue --force --concurrency=2`. The first run found two gaps, now fixed:
  1. `coreguard-errors.test.ts` lists every guard message; G27 is added.
  2. `drizzle-push-table-filter.test.ts`: `drizzle-kit push` would have dropped the three tables that exist only in migration 106. They are added to the filter in `packages/db/drizzle.config.ts`, and `audit_log.via_grant_id` to the Drizzle schema, so a push keeps that column too.
- **CoreGuard Postgres suite:** 113 files, 783 tests, passed. The G27, 3b, CG-R05, CG-R06, CG-R12 and registry files were run again after the fraud functions were redefined in 106: 40/40.
- **`pnpm coreguard:lab`:** migrate, guards (50), flows (32), detectors (236), pilot, golden (12) and restore-agreement (12) passed. Browser and properties are blocked locally (they run in the image workflow).
- **Pilot browser lane** (`COREGUARD_PILOT_BROWSER=1`): 13/13 with the new `coreguard-access-grants.spec.ts`. Earlier runs found five things, now fixed:
  1. The subscription page and Company → Access send a partner's person to the first screen its job opens, not always to `?denied=1`. The test now checks that the person is not on those pages.
  2. **The access-ended notice was lost.** It was shown only on the request that left the company, and that request was a redirect. It now shows while one of the person's external memberships ended in the last 15 minutes.
  3. **A partner with no books of its own lands on the setup page** ("What are you using BookOne for?"), which had no notice. The notice is shown there too, with a link back to the Partner Hub's clients.
  4. **The access log wrote several rows per visit** (the page and its layout, and prefetched links). Prefetches are skipped and a page is written once per person in 30 seconds.
  5. **Leftover pilot partners pushed the payouts spec's partner onto page 2** of Control Room → Partners → Payouts (every run leaves an active test partner with LKR 10,000). "Who can be paid" now lists partners who can be paid first, and open holds are listed newest first, like the payout runs above them.
- **Pilot cleanup:** the cleanup removed the pilot companies with their grants and access log on every run ("Pilot companies cleaned up").
- **Gate:** `scripts/coreguard/gate.ts --base fe0acbe` (result in the commit's checks).

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- [x] **One primary action per view:**
  - Company → Access: **Give access** in the form once a partner is found (Find is secondary); **Approve** (secondary) and **Decline** (ghost) on a request; **Revoke** (ghost, behind a reason) on live access.
  - Hub → Clients: **Open books** (primary) per live client; **Request access** (secondary) where there is none; **Ask for access** in the request form.
- [x] **No jargon:**
  - "Who can see my books", "Give a partner access", "Waiting for you", "Not answered", "Ended";
  - each job says what it can do ("Can only look", "Can add and change entries", "Can change team, settings, banking or payments");
  - the access log says "Opened" and "Changed".
- [x] **Formats:** sentence case; dates as "21 Dec 2026"; the log's times as "21 Dec, 14:05".
- [x] **Only applicable actions:** past access has no actions; a request shows Approve and Decline only to people who manage the team; a client with a request waiting shows "Asked: {job}" and no button.
- [x] **Empty states:** "No partner can see your books…", "Nothing yet.", "No partner has opened your books yet.", "No clients yet…".
- [x] **No browser pop-ups:** reasons and the company name through `askText`, approvals through `askConfirm`; writes through `withFormPending` with status toasts.
- [x] **Layout checked** at 1920, 1366×768 and 768×1024 by the browser spec (`checkLayout`): Company → Access, its access log, Hub → Clients, and the ERP with the external banner.
- [x] **Registry controls only:** `TextField`, `SelectField`, `PagedTable` (10 rows), `ScreenTabs`, `Badge`, `Button` variants. No native select or date input.
- [x] **Navigation:** Company menu → Access (people who can see the team; never a partner's person); Partner Hub → Clients.

## Shared consumers and preserved behaviour

- **Sign-in:** a company's own people are unchanged. The membership lookup adds `kind = 'member' OR access_grant_live(...)`, and every existing membership is a `member`.
- **Permissions:** `allows()` changes only for external members.
- **Team screens:** they list the same people as before, because no external memberships existed.
- **Fraud scan:** finds the same things as before for the same reason.
- **Control Room → Partners → Payouts:** the same rows; partners who can be paid come first, and open holds newest first.
- **Billing owner lookups:** unchanged for companies without external members.
- **Access gate (6.10):** applies to external members as to everyone: a read-only company is read-only for them; a suspended one cannot be opened.

## Follow-ups

- P2b: support partners, tickets, service levels, escalation, client health, the 20 % support share, emergency access; notifications for access ending in 3 days and changes by a partner; email.
- Access log filters (partner, date) and monthly partitioning once it grows.
- Brand and location scopes on a grant.
