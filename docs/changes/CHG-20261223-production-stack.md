# CHG-20261223-production-stack — a safe production stack (launch phase L1)

Status: ready-for-QA.

- Author/agent and date: Claude, 2026-12-23
- Product version and base SHA: 2.89.0, base `2fe671d` on master
- QA repository revision and companion change: none; see "New QA assertions"
- Intended before/after behaviour with a concrete example:
  - Before: the production file opened ports 80 and 443, ran every service on one network with the shops beside the books, gave Traefik the
    Docker socket, took `latest`, fell back to empty secrets and to `clossyan.com`, and had no backup. Nobody has run it.
  - After: nothing is open; the database is on a network without internet; the web app holds limited logins only and does not start with a
    missing or unsafe setting; one chosen version; an encrypted backup every night to R2 that the server itself cannot read.
  - Example: `MFA_ENCRYPTION_KEY` left empty → the stack does not start and names it. A failed migration → the new web app does not start.
- Existing behaviour that must remain correct: the testing stack (`docker-compose.staging.yml`) starts as before, schema updates at
  start-up included. `BOOKONE_ENV=production` is what turns the new start-up on; testing sets `staging` or nothing.
- Actual changed paths:
  - `docker/docker-compose.prod.yml` (rewritten), `docker/entrypoint.sh` (production branch), `docker/prepare.sh`, `docker/Dockerfile.web`
  - `scripts/production/` (`settings.ts`, `logins.ts`, `prepare.ts`, `check-web.ts`), `scripts/coreguard/create-db-logins.sql` section 8
  - `docker/Dockerfile.backup`, `docker/backup/`, `.github/workflows/docker-web.yml` (image `bookone-backup`)
  - `apps/web/src/app/layout.tsx` (address of the site from `AUTH_URL`), `.env.example`, `.gitattributes`
- Business rule/profile/scenario IDs: none
- Accounting, stock/rental, tenant/access and customer-data effects: no posting or calculation changes. The backup login reads every
  company's rows and can change nothing.
- Migrations, schema/history compatibility and recovery implications: no migration. In production, migrations run as `bookone_owner` in
  the `prepare` service before the web app starts, and a failure stops the release (testing still starts in spite of one).
- Dependencies, settings/flags, deployment and external-service changes: Redis, MinIO, Let's Encrypt, the docs proxy and the shop app leave the
  production stack. New image `ghcr.io/dinu-sri/bookone-backup` (PostgreSQL 16.16, age, rclone). Settings: `docs/PRODUCTION_SETUP.md` section 4.
- `.env.example` held a real-looking value for `OPS_LOG_SECRET` and this repository is public. It is removed, and production refuses it. Any
  server that uses it must get a new one.
- Independent diff/impact review and uncertainties: R2, Resend, the Cloudflare tunnel and the outside monitor were not used in the
  rehearsal; they are tried in L2 and L3. Memory limits are for an 8 GB server and are not load-tested.
- Checks executed: see "Evidence".
- New QA assertions or outstanding work: L3 checks of the launch plan (restore from R2, going back a version, outside port scan).
- Created staging records/cleanup: none. The rehearsal containers, volumes and keys on the developer's PC were removed.
- Documentation updated: `docs/PRODUCTION_SETUP.md` (new), `PRODUCTION_LAUNCH_PLAN.md`, `DEPLOYMENT_WORKFLOW.md`, `HANDOFF.md`, `TASK_LOG.md`,
  `PROJECT_STATUS.md`
- Next exact action and responsible role: L2, the owner with Claude: accounts, server, R2, keys.

## UI/UX impact

None: no screen changes. `layout.tsx` changes only the base address used for link previews.

## CoreGuard impact

- Financial surface files touched: `docker/entrypoint.sh`, `scripts/coreguard/create-db-logins.sql`
- Behaviour before → after: production web app started with the login it was given, even after a failed migration → it starts only as
  `bookone_app` (no superuser, no bypass, owns nothing) and only after the schema update ended well. No LKR amount changes.
- Guards/checks that cover this: CG-P03 (web login too powerful, table without row-level security)
- Guards/checks added or changed: none — covered by CG-P03 and by `packages/auth/test/production-stack.test.ts` and `production-settings.test.ts`
- Golden events added/changed: none
- Properties added/changed: none
- Red evidence: `production-stack.test.ts` on the old stack file: 14 of 14 failed (2026-12-23), before any file was changed.
- Green evidence: see "Evidence".
- Waivers used: none
- CoreGuard version: 2.37.0 → 2.37.0

## Evidence

Rehearsal on the developer's PC (Docker 29.5.2), 2026-12-23. The published web image of `2fe671d` with this change's scripts laid over it, the
backup and CoreGuard images built here, a small S3 server in place of R2, no Cloudflare tunnel. Random throwaway passwords.

| What | Result |
|---|---|
| Empty database: schema, seven logins, tables handed over | 244 tables owned by `bookone_owner`; `bookone_app` no superuser, no bypass; web healthy |
| `prepare` stopped halfway and run again | Finished normally |
| Published ports | None |
| Database network to the internet; edge network to the database | Both refused |
| Routes | `app` sign-in 200; `/api/storefront` 404; `docs` 200 and its `/login` 404; unknown host 404 |
| Superuser or owner secrets in the web container | None |
| Web with a missing key, `latest`, plain http; web with the superuser login | Stopped, each reason named, no value printed |
| Encrypted backup at first start, copy of new files | Stored, size checked |
| Backup with a wrong storage key | `BACKUP FAILED while sending the daily copy` |
| Backup login, UPDATE | Permission denied |
| Restore of a database with 150 test companies | Counts equal: 150 companies, 227 journal lines, 76 transactions, 47 parties |
| CoreGuard sentinel, source and restored copy | Same 12 findings of the test data in both; the copy adds `CG-P03 web login unknown`, right for a server without logins |
| Restore over a full database | Refused, nothing changed |
| Lost server: restore into a new one, then `prepare` | Ready; 150 companies; `bookone_app` sees none without a company chosen |
| Deploy of a version without schema changes | 28 seconds in all, `prepare` 18; with a schema change about two minutes |
| A migration that fails | `prepare` ends with 1; the web app does not start |

Found by the rehearsal and changed: a read-only Docker proxy still shows every container's secrets, so Traefik now has its routes in the stack
file and no Docker access; the schema comparison took five minutes as `bookone_owner` (now about two, and skipped when nothing changed); Compose
removes the old web app before `prepare` runs, so a deploy closes BookOne for that time (written in the guide).

Not done: a full local build of the web image. It ran out of its memory limit after 17 minutes on this PC and was stopped; CI builds it.

Engineering checks: `pnpm lint` 7/7; `pnpm typecheck` 15/15; tests of all 13 packages passed, `agent-bridge` 193 of 194 in the full run (one
5-second timeout under load) and 10 of 10 when that file ran alone; login tests on PostgreSQL 7/7 and worker tests 16/16.
No migration, guard or check changed, so the CoreGuard lab was not run here; CI runs it.
