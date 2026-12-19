# CHG-20261219-partner-registry — Partner registry, Partner Hub and notifications (P0 registry slice)

Status: done, v2.79.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-19. Owner: "ok lets start p0 and p1 together and push. we will finsih parter program and come back to rest of the parts in roadmap." P0 and P1 ship in three releases; this is the first (docs/PARTNER_PROGRAMME_DESIGN.md 28).
- Product version: 2.78.0 → 2.79.0, base b47fac0. Migration 102. CoreGuard 2.27.0 → 2.28.0.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What changed

- **Notifications** (`apps/web/src/lib/notify.ts`, migration 102 `notification_outbox`, `user_notifications`): one outbox for BookOne's own emails. Messages are queued with a dedupe key, sent by the web process every minute (claimed with `SKIP LOCKED`, retried with back-off, failed after six tries, a stuck send requeued) through the existing mail sender (Resend). Without a mail provider they are marked skipped. In-app notifications for the bell. Sent and skipped messages and their content never change; nothing is deleted.
- **Partner registry** (migration 102, `packages/partners`, `apps/web/src/lib/partners.ts`): partner organisations (individual or business), members with Hub roles (owner, admin, agent, finance), roles (referrer now; support, reseller and provider later), documents, payout accounts, programme terms with versions, acceptances, history and settings (applications open, wait after a bank change: 7 days). NIC, registration and account numbers are encrypted (AES-256-GCM, key `PARTNER_DATA_KEY` or derived from the auth secret) with a hash for uniqueness; screens show only the last digits to partners. Seeds: Partner Agreement v1 and Referral Terms v1 (15 % commission, 45-day hold, LKR 5,000 minimum payout, payout day 10), effective 2026-12-01, placeholder texts until the lawyer approves.
- **Partner Hub** at `/hub` (own shell "BookOne Partners", same sign-in, no company needed): apply (accept both agreements, the referrer role is requested), overview with the approval checklist, roles and notifications; Profile (Organisation, Documents, Bank account, Agreements); Team; Security (the same two-factor screen as the ERP). Every write except applying, switching partner and marking notifications read needs two-factor sign-in. Bank account changes are told to every owner and admin. Documents are downloaded only by operators or members with two-factor (`/api/partners/documents/[id]`, no-store).
- **Control Room → Partners:** To review, Partners, Terms (publish a new version; never edited), Emails (the outbox), Settings. One partner: Details, Roles (make live, suspend, end), Documents and Bank account (view, verify, reject with a reason the partner sees), People and agreements, History; decisions approve, ask for information, refuse, suspend, end, with reasons. Every operator action is in `platform_audit_events` and the partner is told by email and in the Hub.
- **ERP:** a handshake button "Invite and earn" in the top bar opens the Hub.
- **Shared CSS:** `.stack` had no rule, so the gaps that Control Room billing, the company form and the subscription panel set on it did nothing; it is now a flex column, so those gaps apply.

## Deviations from the design (recorded in docs/PARTNER_PROGRAMME_DESIGN.md 5.1 and 28)

- The Hub is served by `apps/web` under `/hub`, not a separate `apps/partners` image, while it has few screens. It uses only its own routes and components, so it can move unchanged.
- Hub reads and writes use the platform login in one module (`lib/partners.ts`, on the platform allowlist) with explicit membership and Hub-role checks. The `app.current_partner_id` RLS policies exist for when the Hub gets its own login.
- Migration numbers: P0/P1 use 102–104 (090–101 went to billing).
- Two-factor stays optional for ordinary users, so a partner member may turn it off; the Hub then refuses writes, and a role cannot go live without an owner with two-factor.

## CoreGuard impact

- Financial surface: migration 102 (terms that commission will rest on), the harness list, the new test, the manifest and lock.
- G26 part 6 (new, manifest `cg_g26_programme_terms`, `cg_g26_terms_acceptances`): terms versions immutable with a SHA-256 of their text and sequential dates; acceptances immutable, hash-matched, by an owner or admin. No money moves yet; commission and payouts come in v2.80.0 and v2.81.0 (G26 parts 2–4 and the referral checks of design section 21).
- `partner-registry.postgres.test.ts` 10/10 (seeds; G26 terms; acceptances; status moves and history; owner kept; role go-live prerequisites; documents; payout accounts; outbox; RLS for the company login and the Hub). CG-P02 covers 102 on every start (idempotent; the harness runs it twice).
- Archives: partner tables carry no company id, so company archives never include them.

## Tests and checks run

- CoreGuard Postgres suite: the first run had 99 files, 688 passed and 3 failed. `run-tenant` and `sentinel-cli` showed that CG-P01 could not find the two G26 guard functions, because they were created in `public`. They now live in the `coreguard` schema like every guard, and the migration drops any old `public` copies. A rerun of those files with the partner registry test passed 20/20.
- Lab (`COREGUARD_PILOT=1`, on the fixed migration): migrate passed (fresh schema, migrated twice, platform checks clean); guards 50, flows 32, detectors 195, pilot, golden 12 and restore-agreement 12 all passed. Browser and properties are blocked locally; they run in the image workflow.
- `packages/partners` 4/4; `partner-registry.postgres.test.ts` 10/10; full CoreGuard Postgres suite; lab (`COREGUARD_PILOT=1`); `pnpm lint`, `pnpm typecheck`, `pnpm turbo run test --continue --force`; gate `--base b47fac0`. Results: lint 7/7, typecheck 15/15. The full test run found two things this change missed: the new tables were not excluded from `drizzle-kit push` (`packages/db/drizzle.config.ts`), and the Partners menu item had no tooltip (`nav-hints.ts`). Both are fixed, and those tests now pass. `storefront-quote.test.ts` (VAT quote) timed out at 10 s twice while the CoreGuard lab ran at the same time. On its own, `@bookone/commerce` passed 169/169; this change does not touch that code.
- **Local browser run** (localhost, bookone_test; a new local test account and the local pilot operator):
  - Hub with no company: join page; applying (Send stays disabled until both agreements are ticked) created the partner, the owner, both acceptances and the referrer role, and queued the confirmation email.
  - Security: two-factor turned on from the Hub (recovery codes shown). Documents: NIC and bank letter uploaded; payout account added after a confirmation (stored encrypted; only the last four digits readable); the bank-change email queued.
  - Control Room → Partners: To review showed the partner with 3 documents and 1 bank account waiting. Verified the NIC and one letter, rejected a duplicate with a reason, verified the account (usable from today, the first account), approved the partner, made the referrer role live. Each step audited; emails queued (skipped locally: no mail provider); the Hub then showed Active, Referrer Live and the notifications.
  - Found and fixed in the run: client screens pulled the server-only encryption code (split to `@bookone/partners/crypto`); a React key warning on the partner page (the screen is now one client component); `?tab=` ignored on the partner page; the two-factor banner badge stretched; the active partner still saw "Getting approved"; form rows touched the card edges and the Upload button was misaligned; `.stack` gaps did nothing.
  - Layout at phone (375) and tablet (768) width: nothing wider than the screen outside tables and the tab strip, on the Hub overview, Profile tabs, Team, Control Room list, partner page and Terms form.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Screens with sections use `ScreenTabs` (Hub profile, Control Room list and partner page, `?tab=` supported); tables are `PagedTable` (10 rows); cards use the `.ux-card` kit.
- Registry `SelectField`, `DateField`, `TextField`, `TextAreaField`, `SearchField`; no native select or date input. The agreement ticks reuse the existing `.asset-check` checkbox style; file pick is a hidden input behind a shared `Button`.
- Writes go through `withFormPending` with status toasts; confirmations and reasons through `askConfirm` / `askText`.
- Hub shell is new (`.hub*` classes) in the same CSS variables, responsive at 375/768.

## Follow-ups

- v2.80.0: referral codes, links, leads, attribution and the commission ledger. v2.81.0: monthly runs, payouts, statements, fraud review.
- Lawyer and accountant: final Partner Agreement and Referral Terms texts (publish as version 2 in Control Room → Partners → Terms).
- Set `PARTNER_DATA_KEY` in Portainer before the first real partner applies (optional; derived from the auth secret when unset).
