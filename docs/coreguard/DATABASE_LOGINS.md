# Separate database logins (guide Step 12)

The web app used to connect as the PostgreSQL superuser. A superuser passes row-level security and can switch the CoreGuard guards
off. With this change the stack has four logins, each with only what it needs.

| Login | Setting in the stack | Used for |
|---|---|---|
| `bookone_app` | `DATABASE_URL` | The web app. Sees one company at a time; cannot change tables or guards. |
| `bookone_platform` | `PLATFORM_DATABASE_URL` | Control Room, sign-in, creating companies ([every use](PLATFORM_DB_ALLOWLIST.md)). |
| `bookone_owner` | `MIGRATION_DATABASE_URL` | Owns the tables. Only for the schema updates at start; the web app never gets it. |
| `bookone_maintenance` | `MAINTENANCE_DATABASE_URL` | Archive restore only (made earlier, section 1 of the script). |

Until the new settings are filled in, everything keeps running on `DATABASE_URL` as before, and `CG-P03` stays red.

## Switch over (the owner, about 15 minutes)

Do staging first. Take a database backup before you start.

1. Update the stack to v2.44.0 or newer and let the web container start once. The start installs migration `071`.
2. Open a console in the postgres container in Portainer and start `psql` on the BookOne database as the superuser.
3. Open `scripts/coreguard/create-db-logins.sql`. If sections 1 and 2 were never run, run them first.
4. Run **section 6**. Replace `<DB_NAME>`, and replace each `<password>` with a new long password (letters and digits only, so it
   needs no escaping inside a URL). Keep the passwords in your password manager.
5. In Portainer, edit the stack's variables. Keep the host and database name of the present `DATABASE_URL`:
   - `DATABASE_URL` = `postgres://bookone_app:<password>@postgres:5432/<DB_NAME>`
   - `PLATFORM_DATABASE_URL` = `postgres://bookone_platform:<password>@postgres:5432/<DB_NAME>`
   - `MIGRATION_DATABASE_URL` = `postgres://bookone_owner:<password>@postgres:5432/<DB_NAME>`
   Leave `DB_USER` and `DB_PASSWORD` as they are: the postgres container itself uses them.
6. Redeploy the stack.

## Check

- The web container log shows `Migrations complete` and no `FAILED`.
- Sign in, open an invoice, the bank reconciliation, Team, and Control Room → Companies.
- Control Room → Health check → Check all now: `CG-P03` is gone.
- This must fail with "must be owner of table journal_lines":

  ```
  psql -U bookone_app -d <DB_NAME> -c 'ALTER TABLE journal_lines DISABLE TRIGGER ALL'
  ```

## Go back

Put the old `DATABASE_URL` back, empty the two new settings and redeploy. The superuser can still do everything, so nothing needs to be
undone in the database. `CG-P03` turns red again.

## For developers and tests

- `scripts/coreguard/app-logins.ts` runs section 6 on a disposable test database with test names (`cg_web_*`). `pnpm coreguard:pilot`
  does this itself, then runs its tests and the browser lane on the restricted login. `COREGUARD_ADMIN_DATABASE_URL` is the superuser
  URL for the seed and for direct SQL in tests.
- A query outside `withTenantContext()` returns no rows on `bookone_app`, without an error. Wrap it. `platformDb()` is only for code
  that works across companies, and each use is listed in [PLATFORM_DB_ALLOWLIST.md](PLATFORM_DB_ALLOWLIST.md) (gate CI-12).
- Every new table with a `tenant_id` needs row-level security and a policy in its migration; `CG-P03` fails without it.
