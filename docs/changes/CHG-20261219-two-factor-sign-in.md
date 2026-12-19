# CHG-20261219-two-factor-sign-in — Two-factor sign-in (authenticator app, recovery codes, operator requirement)

Status: done, v2.76.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-19. Owner: "deployed. start two-factor sign-in" (next P0 phase of PARTNER_PROGRAMME_DESIGN.md: 19.1, 19.3, 7.13 `user_mfa`, Q12).
- Product version: 2.75.2 → 2.76.0. Migration 099. CoreGuard version unchanged (2.27.0): no money, stock, tax, ledger or period rule changed; the new tables are guarded by their own triggers and tested in `packages/coreguard/test/two-factor.postgres.test.ts` (written before the app code). Financial surface: the harness list and the new test (`packages/coreguard/**`) only.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Decisions

- **Own code, not the Better Auth two-factor plugin:** the plugin skips Google sign-in and keeps its secret key in the database config; ours covers password and Google sessions alike and keeps keys in the environment (19.3). No new dependency (TOTP, AES-GCM and HMAC from `node:crypto`; QR from the existing `qrcode`).
- **Method:** authenticator app (TOTP, RFC 6238: SHA-1, 30 s, 6 digits, one step either side). SMS fallback (Q12) waits for the notifications slice.
- **Who:** required for Control Room operators (platform admin by role or `PLATFORM_ADMIN_EMAIL`); offered to every ERP user. The partner-member requirement comes with the partner registry.
- **Per session:** a session gives its code once; a new sign-in asks again. No "trusted device" yet.

## What changed

- **Migration 099** (`auth_*`, so the schema push skips them): `auth_user_mfa` (one live authenticator per person, secret encrypted `v1.<iv>.<tag>.<ct>`, pending → active → disabled with reason, `last_step` only moves forward so a code is never accepted twice), `auth_mfa_recovery_codes` (HMAC hashes, used once, retired when replaced), `auth_session_mfa` (a session confirmed once, only by its own person's active authenticator; goes with the session), `auth_mfa_attempts` (rate limit). Row-level security with no policy: a company connection sees none of it. Turning an authenticator off ends the sessions it confirmed and retires its unused recovery codes (trigger).
- **`packages/auth/src/totp.ts`:** TOTP, base32, otpauth link, AES-256-GCM bound to the person, recovery codes (`XXXX-XXXX`, no look-alike characters), keys from `MFA_ENCRYPTION_KEY` or derived (HKDF) from the auth secret.
- **`packages/auth/src/two-factor.ts`:** session state (`ok`, `needs_code`, `needs_setup`), set up and confirm, sign-in code, new recovery codes, turn off, operator reset, Control Room lookups; five wrong codes in 15 minutes lock tries for 15 minutes. Listed in `PLATFORM_DB_ALLOWLIST.md` (1 use).
- **Session gate (`session.ts`):** `getSession` and `getAuthIdentity` return nothing for a session that still owes its code, and for an operator without two-factor; `getSignInStep` tells the login page where the sign-in stands. Better Auth's account endpoints (change password or email, sessions, linked accounts, organisations) refuse a session that owes its code (`hooks.before` in `auth.ts`).
- **Login page:** after the password, or on return from Google, asks for the code (or a recovery code), or, for an operator without one, walks through setup; "Sign in as someone else" signs the half session out.
- **Account → Security** (`/account/security`, shield button in the top bar): turn on (QR, key, code, ten recovery codes with Copy and Download), new recovery codes, turn off (with a code; not for operators); a notice after a recovery-code sign-in.
- **Control Room → Access:** a Two-factor column (On / Off / Not set up for operators) and **Reset** with a reason; an operator cannot reset their own; platform history `user.two_factor_reset`.
- **Environment:** optional `MFA_ENCRYPTION_KEY` in both compose files, `.env.example` and the Portainer docs. Unset is fine (derived from the auth secret); changing the key or, when unset, the auth secret makes people set up the authenticator again.
- **Docs:** user page `getting-started/security.mdx`; design 19.1 and 7.13 notes.

## CoreGuard impact

- No guard or catalog entry changed. CG-P02 (the latest start had a failed migration) covers 099 on every start: it is idempotent and the harness and lab run it twice, so CG-P02 stays clean. Migration 099 runs twice in the harness (005, the Better Auth tables it builds on, was added to the harness list too). `two-factor.postgres.test.ts` 9/9: pending start, secret format, one live per person, person/secret/turn-on date never change, never pending again, steps only forward, off needs a reason and stays off, recovery codes once and retired ones never, session confirmation only for own session and active authenticator and never edited, turning off ends sessions and retires codes, goes with its session, invisible and unwritable for a company connection.

## Tests and checks run

- `packages/auth/test/totp.test.ts` 7/7 (RFC 6238 published values, window and replay, otpauth link, keys, encryption tamper/other person, recovery codes).
- `two-factor.postgres.test.ts` 9/9 with `ai-credits-g24` (30/30); full CoreGuard Postgres suite 670/670; `pnpm lint`, `pnpm typecheck`, `pnpm turbo run test --continue --force` (12/12 packages); gate `--base c29b39e`.
- **Lab (`COREGUARD_PILOT=1`), first run:** migrate, guards (50), flows (32), detectors (195) passed; **pilot and golden failed**: the restricted-login, golden and properties tests fake Better Auth's session without the sign-in user and session ids, so the new two-factor check found no session ("No authenticated session with tenant context"). Fixed in the tests (the fake session now carries both ids). The restricted-login test now also proves the operator rule: no session without two-factor, none while the session owes its code, a session once confirmed. Rerun: pilot stage passed (all its suites), golden 12/12; restore-agreement had failed only because golden exported nothing.
- **Local browser run** (localhost, bookone_test, local test accounts; codes computed from the shown key as a phone would):
  - Customer: Security → turn on → QR and key → code → ten recovery codes → On, 10 of 10 left, toast.
  - Sign out and in: code step shown; before the code, `/company/subscription` went to the login page and `change-password` / `list-sessions` answered 403; a wrong code was refused ("not right, or used already"); the right code opened the app.
  - Recovery code typed in lower case with a space signed in and opened Security with "9 left".
  - Operator without two-factor: held at "Set up two-factor sign-in", Control Room went back to the login page; after setup the app and Control Room opened.
  - Control Room → Access showed both On; Reset of the customer with a reason: Off, toast, database shows disabled with "Reset by BookOne: …", 0 unused codes, 0 confirmed sessions, one platform history entry. Reset of the operator's own row refused.
  - Layout: Security page at phone, tablet and desktop: nothing wider than the screen. Fixed during the run: the turn-on button stretched across the card; the intro text on the login card was larger than the line above it.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Settings-type screen with the `.ux-page` / `.ux-head` / `.ux-card` kit; one card, one primary action per state.
- Registry primitives only: `TextField` for codes, shared `Button` variants, `askText` for codes and reasons, `Badge` for state; no native select or date input.
- Writes show **Working… please wait** through `withFormPending`; outcomes as status toasts or inline field errors.
- Access table keeps the existing table, search and column style; the new column stays inside `.table-wrap`.
- Login step reuses `.auth-card`; text and spacing match the sign-in card.

## Follow-ups

- SMS fallback (notifications slice); re-confirmation with the code for sensitive actions (19.1, with the Hub); partner-member requirement (partner registry); optional company setting to require two-factor for a company's users; trusted devices; a CoreGuard detector for operators without two-factor.
- On staging after the deploy, the operator account is asked to set up two-factor at its next sign-in.
