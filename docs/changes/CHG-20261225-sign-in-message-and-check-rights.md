# CHG-20261225: sign-in says "Confirm your email first"; checks can read every table

Status: done, v2.102.1. Both found while testing v2.102.0 on staging (2026-12-25).

## Sign-in message

- **Fault:** with an unconfirmed email and the right password, the sign-in page said "Invalid email or password". The server's answer (`EMAIL_NOT_VERIFIED`) was replaced by the answer of the old-login step.
- **Now:** "Confirm your email first. Open the link in the email from BookOne, then sign in." A wrong password keeps its message, which does not say whether an account exists. The new message is shown only after the right password, so it tells a stranger nothing.
- `apps/web/src/lib/sign-in-message.ts`, used by both attempts in `app/login/page.tsx`. Who may sign in does not change.

## CoreGuard: read rights of the checks

- **Fault:** migration 060 gives `coreguard_reader` the right to read the tables that exist when it runs. Tables that later files add were unreadable until the next start. After a release, checks that read a new table ended with "permission denied" and every company showed "Check failed". On an empty database that was 107 of 249 tables and dozens of checks. Installations whose owner login has the default rights of `create-db-logins.sql` were not affected.
- **Now:** `scripts/init-db.ts` gives the right again after the last migration. Read only, to the login that already reads every table.

## CoreGuard impact

- No rule, posting or amount changes. No check or guard is added or changed.
- All 81 company checks read their tables from the first start on; before, a check such as CG-R06 or CG-D05 could end with "permission denied" until the second start.
- CG-P03 still judges the login the web app uses; the read right goes to the checks' own login only.
- The lab fails when a table is unreadable after the first start, so this cannot come back unseen.

## Tests

- `qa-1126-permission-gates.test.ts`: three new cases for the message.
- Proof on Postgres: as `coreguard_reader`, all 81 company checks run without an error after the grant.
- Lab upgrade test with the new condition.

## UI/UX

One text changes in the existing error line of the sign-in form. No new control, layout or style. UX refs: none; QA baseline: `design-system-baseline.json` and `ui-02-baseline.json` unchanged.
