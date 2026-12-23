# CHG-20261223-designed-emails — one design for every email

Status: ready-for-QA.

- Author/agent and date: Claude, 2026-12-23
- Product version and base: 2.91.0 on `e2dc9ec`, master
- Before/after: account emails were one bare link. Now every email has the logo, a heading, a button with the address beneath it, why the person got it, and the company's legal name, address, Terms, Privacy and contact, in HTML and plain text.
- New messages: welcome (after the address is confirmed, or at once for a Google sign-up) and "Your password was changed" after a reset.
- Fixed: the mail provider reports a refusal in its answer and does not throw, so a refused email was recorded as sent. `sendAuthEmail` now throws; queued messages are retried, account messages are logged.
- Must remain correct: when messages are sent, to whom, their queue, retries and duplicate key; sign-in never waits for or fails on an email; without a provider nothing is sent.
- Safety: all given text is escaped and buttons accept only web addresses. The confirmation email shows no name, because whoever fills the form chooses it.
- A shop's order email carries the shop's name and no BookOne reply address.
- Changed paths: `packages/auth/src/{email,email-template,email-messages,auth,index}.ts`, `apps/web/src/lib/{notify,storefront-api}.ts`, `apps/web/src/app/actions/expert-review-admin.ts`, `scripts/production/new-secrets.ps1`, `docs/PRODUCTION_*.md`
- Accounting, stock, tax, tenant effects: none. Migrations: none. Settings: none.
- Deployment: the logo is served from https://bookone.lk/email/logo.png.
- Not changed: CoreGuard alerts and the backup failure email, which go only to operators and stay plain text.
- Checks: `packages/auth/test/email-template.test.ts` (7), full lint, type check and tests, CoreGuard gate. Six of the seven designs looked at on a wide screen and the welcome email at 375 px.
- Not run: real Outlook, Gmail and Apple Mail; a real message with the new design.
- UI/UX impact: no app screen changed.
- Outstanding: the company registration number for the footer (`EMAIL_COMPANY.registration`); a lawyer's check of Terms and Privacy.
- CoreGuard impact: none. No rule, guard or check changed.
