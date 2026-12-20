# CHG-20261220-referrals-colombo-date — Referrals: one Colombo "today", and the help page build (fix)

Status: done, v2.80.1.

- Author/agent and date: Claude (Opus 5.5), 2026-12-20. Owner: "action build failed in github".
- Product version: 2.80.0 → 2.80.1, base b9d45ee. Migration 103 changed in place (idempotent; not yet deployed, because the v2.80.0 image never built). CoreGuard 2.29.0 → 2.29.1; lock refreshed.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What failed

- **Web build** (Production Check and Docker web image): `content/docs/getting-started/subscription.mdx` had `{partner}` in its text; MDX evaluates braces as code, so prerendering the page failed with "partner is not defined".
- **CoreGuard tests** (Tests, AgentBridge CoreGuard): six tests in `referrals.postgres.test.ts` failed with "the payment cleared while the attribution was not in force". CI ran at 19:28 UTC, already the next day in Colombo. The attribution's start is compared as a Colombo date, but the tests (and the job's release checks) took "today" from the database's `current_date`, which follows the server's time zone. A payment cleared "today" on a UTC server therefore looked older than an attribution started minutes before. The same edge would have hit production on a UTC database between 18:30 and 00:00 UTC.

## What changed

- Migration 103, CG-R01, CG-R02 and the referral tests and fixtures use `(now() AT TIME ZONE 'Asia/Colombo')::date` for "today" everywhere (release day, monthly release of yearly payments, the checks' one-day grace, test dates), so the database time zone no longer matters.
- The help page says "**You joined through** and the partner's name".

## CoreGuard impact

- Financial surface: migration 103 (G26 part 2 release-day checks and `referral_run_once` now use the Colombo date; no rule changed), CG-R01 and CG-R02 grace (same rule, Colombo date), tests, lock.
- `referrals.postgres.test.ts` and the CG-R01, CG-R02, CG-R06 detectors: 29/29 with the test database's time zone set to Pacific/Pago_Pago (database date a day behind Colombo, as on CI) and to Pacific/Kiritimati (ahead); the database setting was reset afterwards. Registry, lock and ratchet 10/10.

## Tests and checks run

- `pnpm turbo run build --filter=@bookone/web`: passed (the help page prerenders).
- `pnpm lint`, `pnpm typecheck`, the referral tests above; gate `--base b9d45ee`.
- No UI changed apart from one sentence of the help page.
