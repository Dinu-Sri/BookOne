# CHG-20261219-two-factor-skip — Operator two-factor setting and "Skip for now"

Status: done, v2.78.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-19. Owner: "make sure we have option for two factor authentication skip ability as well if needed for users"; owner chose "Both (Recommended)": a Control Room setting (on by default) plus a "Skip for now" for 7 days after an operator is first asked.
- Product version: 2.77.2 → 2.78.0. Migration 101. CoreGuard version unchanged (2.27.0): no money, stock, tax, ledger or period rule changed. Financial surface: the harness list and the new test (`packages/coreguard/**`).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What changed

- **Ordinary users** were already never asked: two-factor stays optional for them (Security → turn on or off). Unchanged.
- **Migration 101:** `auth_mfa_policy` (one row: `operators_required`, default true; `grace_days`, default 7, 0 to 30; never deleted), `auth_mfa_prompts` (when an operator was first asked; never changed, so the grace period never restarts), `auth_session_mfa_skips` (a session whose operator chose Skip for now; the database refuses a skip for someone else's session, for someone who has an authenticator, or after the grace period while the requirement is on; it goes with the session). Row-level security with no policy.
- **Gate (`two-factor.ts`, `session.ts`):** an operator without an authenticator gets in when the requirement is off, or when this session skipped inside the grace period; otherwise the setup screen. `requiresTwoFactor` follows the setting, so with the requirement off an operator may also turn two-factor off in Security.
- **Login setup screen:** says how many days are left and shows **Skip for now** (this session only; every new sign-in asks again until the days run out, then setup is required).
- **Control Room → Access:** a "Two-factor sign-in for operators" card: Operators must use two-factor (recommended) / May sign in without it, and Days they may skip. Saved changes go to the platform history (`platform.two_factor_policy`, before and after). The "Not set up" badge shows only while the requirement is on.

## CoreGuard impact

- No guard or catalog entry changed. CG-P02 (the latest start had a failed migration) covers 101 on every start: it is idempotent and the harness runs it twice. `two-factor-policy.postgres.test.ts` 6/6: one policy row with defaults, never deleted, at most 30 days; the first prompt never changes; a skip only for your own session, inside the grace period, once; refused after the grace period unless the requirement is off; never for someone with an authenticator; goes with its session; invisible to a company connection.

## Tests and checks run

- `two-factor-policy.postgres.test.ts` 6/6 with `two-factor.postgres.test.ts` 9/9; full CoreGuard Postgres suite; lab (`COREGUARD_PILOT=1`, browser lane); `pnpm lint`, `pnpm typecheck`, `pnpm turbo run test --continue --force`; gate `--base 11fb1af`.
- **Local browser run** (localhost, bookone_test, the local pilot operator without an authenticator):
  - Sign-in showed "Set up two-factor sign-in … You can skip it for now: 7 days left" with **Skip for now**; skipping opened the app and Control Room.
  - Access showed the card (Required). Switching to "May sign in without it" and saving: toast, badge "Not required", days field disabled, one platform history entry. Signing out and in again went straight to the app with no two-factor step.
  - Switching back to "Must use two-factor": saved and audited; the operator's own session (which had not skipped) went to the setup screen straight away, with Skip for now.
  - Layout: the Access card at phone and tablet width has nothing wider than the screen; the form stacks on phones.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Settings card in the existing `.ux-card` kit above the Access list; registry `SelectField` and `TextField`, shared `Button`, `Badge`; writes through `withFormPending` with a status toast; Save disabled until something changes.
- Login step reuses `.auth-card` and the secondary full-width button style.

## Follow-ups

- Turning the requirement on applies to the operator's own session at once (setup screen with Skip for now). A warning on the card before saving could make that clearer.
