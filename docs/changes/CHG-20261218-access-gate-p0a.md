# CHG-20261218-access-gate-p0a — The access gate: active, read-only or suspended (P0a)

Status: done, v2.72.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-18. Owner instruction: "Start P0a access gate … shall we finalize the item 12. i need that for start giving the system to my partners for learning and testing." Owner then chose "Start full P0 now": P0a first, then the rest of P0 (platform billing, licence, AI credits, partner registry, Hub shell).
- Product version: 2.71.0 → 2.72.0. CoreGuard 2.23.0 → 2.24.0 (guard G26 parts 7–8, check CG-R10). Financial surface unchanged.
- Design: docs/PARTNER_PROGRAMME_DESIGN.md 6.10, with a new "What P0a built" table recording where P0a differs until billing exists.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What it is

A company is **active**, **read-only** or **suspended**. One database function, `public.tenant_access_state(uuid)`, decides it from the company's status (P0a has no subscriptions yet). An unknown company is suspended (fail closed); an archived company stays full, as before.

- **Control Room → Companies → Status:** current state with its reason and note, **Make read-only**, **Suspend**, **Make active**. Each asks for a reason (BookOne decision, unpaid BookOne invoice, owner's request, breach of the terms of use; registry `SelectField`) and an optional note the owner reads. A history table shows every change. Archived companies keep their status. Suspending no longer voids the company (old suspensions are un-voided by migration 090), so its people reach the page that says why.
- **Every connection** opened by `withTenantContext` for a non-full company is made read-only (`default_transaction_read_only`), in the same round trip that sets the company. Any write through it fails with PostgreSQL 25006, whichever screen, server action, API, agent or job asked. `{ ignoreAccessState: true }` keeps one connection writable for Control Room writes and the owner's backup. The connection is put back (company cleared, read-only off) before it returns to the pool.
- **Permissions:** a read-only company makes `isReadOnlyJob` true, so everyone, the owner and BookOne staff included, acts as a Viewer. `assertPermission` and the module write probe say "This company is read-only for now…", and 25006 errors are shown in the same words.
- **ERP:** a banner on every screen says the company is read-only, why, the note, and the way out, with "Download a backup" for the owner. The AI assistant is off while read-only.
- **Suspended:** every ERP screen redirects to `/company-suspended`, which names the company and the reason, and offers the company switcher and sign out. Control Room stays open to BookOne operators, also when their own current company is suspended (`requireTenantContext` lets a super admin through; the books stay closed to them because the connection is read-only and the screens redirect). Company switching now works from a suspended company (`workspace-switch.ts` uses the session, membership still checked).
- **Backup:** the owner can make and download a backup while the company is read-only (`requireArchiveOwner({ export: true })` needs only `company.backup.read`). A suspended company cannot export in P0a; an operator makes it read-only first.
- **Commerce API:** keys of a non-full company are refused, 403 `ACCOUNT_BLOCKED` with `details.state` (new error code, `docs/commerce/openapi.yaml`, help "API errors").
- **AgentBridge:** MCP and v1 calls of a non-full company are refused, 403 `ACCOUNT_BLOCKED`.
- **Storefront:** a non-full company's live website is served as paused: "Back soon", checkout 409 `INBOUND_PAUSED`.
- **Commerce background sync** skips non-full companies.

## CoreGuard impact (required)

- Rules and tests were written before the code (Rule Zero).
- **Migration 090_access_gate.sql** (idempotent): tenants gain `access_reason`, `access_note`, `access_changed_at`, `access_changed_by`; table `tenant_access_events` (row-level security); function `tenant_access_state`.
- **Guard G26 part 7** (`trg_g26_tenant_status`, `trg_g26_tenant_history`, `trg_g26_access_events`): status must be active, read_only, suspended or archived; read-only or suspended needs a reason from the list; every change is written to `tenant_access_events` by the database; those events cannot be changed or deleted outside maintenance.
- **Guard G26 part 8** (`cg_g00_gate_*`, named to fire first): no transaction, journal entry, stock movement, settlement allocation or business document can be inserted in a read-only or suspended company, from any connection, worker or bug.
- **Check CG-R10** (critical): finds journal entries, documents, stock movements and allocations created while a company was blocked, from the event history.
- Tests: `access-gate-g26.postgres.test.ts` (19), `detectors/CG-R10.test.ts` (3), registry, ratchet and lock updated (67 checks); auth `access-gate-permissions.test.ts` (4); G26 wording in `coreguard-errors.test.ts`.
- Known limit: writes to shared platform tables through `platformDb()` (users, memberships, Control Room audit) are not locked by the connection gate; G26 part 8 and permissions cover the company's books.

## Tests and checks run

- CoreGuard on Postgres (bookone_test): G26 19/19, CG-R10 3/3, registry; then the full suite (see below).
- Connection lock probe against bookone_test with a read-only company: a raw `pgClient()` update and a Drizzle update inside `withTenantContext` were both refused with 25006; the same update with `ignoreAccessState` passed; the pooled connection afterwards showed `default_transaction_read_only = off`.
- **Local browser run** (localhost, bookone_test, seeded pilot owner "Pilot Alpha bef02f44", a BookOne admin):
  - Control Room Status tab: Make read-only with reason "Unpaid BookOne invoice" and a note → state, reason, note and the history row shown; banner on every screen.
  - New customer page refused for the owner ("Your job can view customers but cannot save them").
  - Backup while read-only: 200, data file made. (With the local `.env` storage settings the backup fails with an empty error in every state, active included, because the dev box cannot reach that bucket; the run without them proved the read-only path.)
  - Suspend → every ERP screen goes to the suspended page; the company switcher lists the owner's other company; Control Room still opens for the operator; Make active → normal again. The local company was left active.
- Full `pnpm lint`, `pnpm typecheck` and `pnpm turbo run test --continue`. The first test run found two guard-rail failures in `@bookone/auth`, both fixed: the drizzle push filter must list the new SQL-only table `tenant_access_events`, and the source-text test expects `withTenantContext(id` in the status action.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Status tab: registry `SelectField` for the reason and `TextAreaField` for the note, inside the shared `ConfirmDialog`; shared `Button` variants (primary for Make active, secondary for the others); existing `.table` for history. No native select or date input.
- Calm wording: one line per state saying what still works; the dialog says what happens and that nothing is deleted.
- Banner `.access-banner` uses the warning variables like the AI banner; suspended page `.access-suspended` is a single `ux-card`.
- **Layout, checked at 1366 × 768, 768 × 1024, 390 × 844 and 375 × 812. Found and fixed:**
  - the company switcher's list was clipped by the suspended card (`overflow: visible`);
  - an operator viewing a suspended company saw "read-only" in the banner (it now says suspended).
- Seen, not changed: Escape does not close the company switcher (existing behaviour).
- Shared consumers: `withTenantContext` (every company query), `isReadOnlyJob`, `assertPermission`, `requireTenantContext`, workspace switch, the backup page, Commerce, AgentBridge and Storefront routes. Full companies behave exactly as before (accessState 'full' changes nothing).

## Files

- `packages/db/migrations/090_access_gate.sql`, `packages/db/src/{helpers,db}.ts`, `packages/db/src/schema/tenants.ts`, `packages/db/drizzle.config.ts`
- `packages/coreguard/src/checks/partners/CG-R10.ts`, `src/checks/index.ts`, `src/guards/manifest.ts`, `src/version.ts`, `package.json`, `ratchet.json`, `ruleset.lock.json`; tests `access-gate-g26.postgres.test.ts`, `detectors/CG-R10.test.ts`, `pg-harness.ts`, `registry.test.ts`
- `packages/auth/src/permissions/{resolve,load}.ts`, `packages/auth/src/session.ts`; tests `access-gate-permissions.test.ts`, `coreguard-errors.test.ts`
- `packages/commerce/src/errors.ts`
- `apps/web/src/app/actions/{platform,workspace,workspace-switch}.ts`, `apps/web/src/app/company-suspended/page.tsx`, `apps/web/src/app/company/backup/page.tsx`, `apps/web/src/components/control-room/company-form.tsx`, `apps/web/src/components/layout/bookone-shell.tsx`, `apps/web/src/app/globals.css`
- `apps/web/src/lib/{access,access-state,module-access,coreguard-errors,coreguard-error-map,coreguard-labels,tenant-archive,commerce-runtime,commerce-background,agent-bridge-runtime}.ts`, routes `api/agent-bridge/mcp`, `api/agent-bridge/v1/[...path]`, `api/storefront/v1/[...path]`
- Docs: `docs/PARTNER_PROGRAMME_DESIGN.md` 6.10, `docs/coreguard/{CHANGELOG,IMPLEMENTATION_GUIDE}.md`, `docs/KNOWN_ERRORS.md`, `docs/commerce/openapi.yaml`, help `getting-started/company-status.mdx` (new), `getting-started/accuracy.mdx`, `developers/errors.mdx`; this CHG, TASK_LOG, PROJECT_STATUS, ROADMAP_REMAINING.

## Follow-up fix (v2.72.1)

The CoreGuard lab failed in CI on 3c663fd (Production Check and Docker web image). Two causes, both found by `coreguard-platform-paths-postgres` and `coreguard-ledger-writers-postgres` with `COREGUARD_PILOT=1`, which the local run before the push had skipped:

- **Control Room → new company was refused.** `createPlatformCompanyFromForm` opens `withTenantContext` on the new company's id before its row exists. An unknown company reads as suspended, so the connection was read-only and the `INSERT INTO tenants` failed. That one call now passes `{ ignoreAccessState: true }`. The other ways to create a company (sign-up, Company settings → new company, sole trader → company) insert through `platformDb()` and were not affected.
- **The pilot clean-up could not delete its companies.** Every new company now has an access history row (G26 part 7), and `cleanupPilotSeed` did not delete it, so `DELETE FROM tenants` hit the foreign key. The clean-up already runs with the maintenance reason, which the G26 history guard lets through; it now deletes `tenant_access_events` for each pilot company.

The pilot test's clean-up hook now has the same 120-second limit as its set-up hook (it timed out at the default 10 seconds on a slower machine).

Checks: the 12 lab auth files pass locally with `COREGUARD_PILOT=1` (79 tests); lint, typecheck, `pnpm turbo run test`; `pnpm coreguard:lab` migrate, guards (50), flows (32), detectors (190), golden and restore-agreement passed, and the pilot step passed after the hook limit.
