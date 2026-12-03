# CHG-20261203-coreguard-step-12 — The web app stops using the database superuser

Status: implemented. Pushed directly to master (owner decision 2026-12-02). The owner still has to make the logins on staging and production.

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-03. Owner instruction: "lets finish rest of the remaining steps all at once" (2026-12-03).
- Product version and base: 2.43.0 → 2.44.0; base `6808b23`.
- QA repository: no rule or case changed.
- Codebase Memory MCP: not available in this session; discovery used grep and a TypeScript scan of every database call that can run without a company.

## What

- **Logins:** section 6 of `scripts/coreguard/create-db-logins.sql` makes `bookone_owner`, `bookone_app` and `bookone_platform`. How to switch over, check and go back: `docs/coreguard/DATABASE_LOGINS.md`.
- **Settings:** `PLATFORM_DATABASE_URL` and `MIGRATION_DATABASE_URL` in both compose files. Both empty = everything works as before on `DATABASE_URL`. The entrypoint removes the owner URL before it starts the web app.
- **`platformDb()`** (`packages/db/src/platform-db.ts`): the second connection for code that works across companies. Its uses are listed in `docs/coreguard/PLATFORM_DB_ALLOWLIST.md`. Gate rule CI-12 fails on an unlisted use.
- **Migration `071_app_login_policies.sql`:** see the next section.
- **Tests:** the pilot and the lab run the schema updates a second time on the owner login, then everything else, with the browser lane, on the restricted login.

## Faults found and fixed

| Fault | Effect on a login that is not a superuser |
|---|---|
| The eight bank reconciliation tables compared with a setting that nobody sets (024) | Bank reconciliation fails or is empty |
| `ops_idempotency` could not read an empty setting (039) | Reads outside a company fail |
| `health_check_runs`, `inventory_settings`, `purchase_settings` had no row-level security | Readable across companies |
| `users` showed only people whose home is this company | Invited members missing in Team and history |
| Saving a Simple Entry, the accounts list, the backup screen and the cashbook upgrades read without a company | Empty results or "not found" |
| A failed sign-in lookup counted as "no such person" | A second workspace for an existing person. Now the sign-in fails |
| Adding a team member looked for the email only in the own company | A duplicate person. Now the same message as before appears |

## The red CI of v2.43.0

The lab of `6808b23` failed: CG-P03 is new in Step 11, and the lab's own migration test ran the web app as a superuser and found the
three tables above. The finding was right, so nothing is excluded; this step is the fix. v2.43.0 has **no published image**.

## Decisions and differences from the guide

- The app login also has `USAGE` on the sequences in `public`, and the owner login's future tables also go to the monitor, maintenance and platform logins.
- `bookone_platform` is in `coreguard_reader`, because Control Room calls `coreguard.list_tenants()` and reads the results.
- Better Auth's own tables have no row-level security. Better Auth uses the platform login, as the guide asks for sign-in lookups.
- The test roles have their own names (`cg_web_*`), so a test on a shared server never changes the real logins.

## Limits

- CG-P03 on staging is **not verified**: the owner makes the logins first.
- The worker's email and the archive restore were not run on the new logins beyond their existing tests.

## UI/UX impact

None: no screen, text or layout changed.

## CoreGuard impact (required)

- Guards/checks: CG-P03, CG-P01, CG-P02, G04. No check or guard changed, so the ruleset lock and the CoreGuard version stay.
- Ledger: `recordEntry` reads the account ids inside the company context; what it posts is unchanged (writer snapshots).
- Golden keys: not changed. Ratchet: not changed.
- CI-12 is active.

## Evidence

- Tests first: the platform paths had 8 of 9 tests red on the restricted login before the code changed; the login tests had 4 of 7 red before migration 071.
- `packages/auth/test/coreguard-app-login-postgres.test.ts` (7), `packages/auth/test/coreguard-platform-paths-postgres.test.ts` (9), `packages/coreguard/test/gate.test.ts` CI-12.
- All CoreGuard auth tests (85) and the ledger-core tests (23) pass on the restricted login.
- Full pilot with the browser lane on the restricted login: 0 Sentinel findings, package tests 6, 67, 23 and 78 passed, browser 10 of 10 passed.
- Lab (local): migrate, guards (50), flows (32), detectors (104) and pilot passed. The 6 `CG-P03` findings that stopped the CI of v2.43.0 are gone.
- Package tests: ledger-core 23, accounting 320, db 5, agent-bridge 167, worker 28, auth 331 passed. The only failing auth file in that run was the golden replay of Step 9, which is not finished and not in this commit. Type checks are clean.
- Codebase Memory MCP was not available; call paths were found with a text search.
- Gate and CI of this commit: see the next CoreGuard record.
