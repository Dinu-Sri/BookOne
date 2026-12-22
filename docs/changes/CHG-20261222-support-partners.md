# CHG-20261222-support-partners — Partner programme P2b-1: support partners, tickets and emergency access

Status: done, v2.86.0, migration 107.

- Author/agent and date: Claude (Opus 5.6), 2026-12-22. Owner: "can u do p2 and next part together", then "Start P2b-1".
- Design: docs/PARTNER_PROGRAMME_DESIGN.md 8.6, 10.2, 10.4, 10.7, 16.2, 16.3; as-built note in section 28.
- Product version: 2.85.0 → 2.86.0, base 897660b. Migration 107. CoreGuard 2.34.0 → 2.35.0 (77 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Split

P2b is two releases. **P2b-1 (this change)** moves no money. **P2b-2** adds the 20 % support share, its quality gate, client health and the notifications left out of P2a.

## What changed

- **Migration 107** (`packages/db/migrations/107_support.sql`): `support_settings`, `business_holidays`, `support_profiles`, `support_links`, `support_tickets`, `support_ticket_messages`, `support_ticket_files`, `emergency_access_requests`, `emergency_access_acks`; BookOne's own partner organisation; support terms version 1 (placeholder text until the lawyer approves); working-time arithmetic (`support_business_add`); the sweep; guard G27 part 2; row-level security.
- **Company:** Get help (`app/help`), with the button in the sidebar; Company → Support partner; the emergency band for owners and admins (`components/support/emergency-banner.tsx`).
- **Partner Hub:** Tickets; Profile → Support (apply, profile); Clients → Companies you support (invitations, answers, stop).
- **Control Room → Support:** For BookOne, With partners, Resolved, Service levels, Emergency access, Hours.
- **Libraries:** `lib/support-links.ts`, `lib/support-tickets.ts`, `lib/emergency-access.ts`, `lib/support-viewer.ts` (which side the signed-in person is on), `lib/private-files.ts` (the private file storage of partner documents, now shared); `app/actions/support.ts`; files at `app/api/support/files/[id]`, checked on every request.
- **Access grants:** the access a company gives its support partner is purpose `support` and ends with the link; a ticket's access is purpose `ticket` or `bookone_support` and ends with the ticket.
- **Housekeeping** runs `support_sweep()` and sends the notices of links that changed.
- **Pilot cleanup** removes a pilot company's support and emergency rows.
- **Help:** new `getting-started/get-help.mdx`; `partners.mdx` gains "Support the companies you work with".

## Defects of v2.85.0 fixed here

1. Opening a client company from the company menu (`workspace-switch.ts`) stored it as the person's own company. When the access ended they had no company to go back to. An external membership now changes only the company the person is working in.
2. A BookOne operator whose access ended stayed in the customer's books as owner (`session.ts` sent only non-operators home). An operator who was there through a grant now goes home too.
3. The page check let operators open every page of a company (`lib/access.ts`). While an operator is in a company through a grant, its job there decides.

4. The Partner Hub never showed its messages (since 2.79.0): a partner saw neither "saved" nor why something was refused. `hub-shell.tsx` shows them now. Found by the new browser spec.

5. Company → Access had no page padding (its cards touched the window's edge). It has the standard `workspace` padding now.

In 2.85.0, 1 affected anyone who opened a client from the company menu; 2 and 3 only an operator who was also a partner's person.

## CoreGuard impact

- **G27 part 2** (migration 107) and **CG-R05 revision 2**: docs/coreguard/CHANGELOG.md 2.35.0. Rules and tests were written before the app code.
- CI-12: `lib/support-links.ts`, `lib/support-tickets.ts` and `lib/emergency-access.ts` (1 each) are in `PLATFORM_DB_ALLOWLIST.md`.
- No money, stock, tax, ledger or period code changed.

## Holidays

The 2027 dates come from https://www.officeholidays.com/countries/sri-lanka/2027. Seven of them agree with https://www.dailymirror.lk/breaking-news/2027-public-and-bank-holidays-gazetted/108-344844 (gazette 2493/05). The Central Bank's page (https://www.cbsl.gov.lk/en/about/about-the-bank/bank-holidays-2027) refused the request (403). **Not confirmed against the gazette:** an operator checks them in Control Room → Support → Hours.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Screens with sections use `ScreenTabs`; lists use `PagedTable` (10 rows); one primary button per screen area.
- Registry fields only (SelectField, DateField, TextField, TextAreaField, FormBackLink); no native select or date input. The language, working-day and consent boxes are plain checkboxes, as elsewhere.
- Writes run under `withFormPending`; questions use `askConfirm` / `askText`.
- Shared consumers: `bookone-shell.tsx` (help button, emergency band), `nav-suites.ts`, Hub menu, `clients-screen.tsx`, Hub profile. Existing screens keep their behaviour and access.
- Layout is checked at 1920, 1366 and 768 px in the browser spec.

## Tests and checks run

- `pnpm lint`, `pnpm typecheck`: pass. Package tests: 13 of 13 suites pass (the first run failed on missing tooltips for the two new menu items; added).
- CoreGuard suite against Postgres: 115 files, 797 tests pass, among them `support-tickets-g27` (8), `emergency-access-g27` (4) and the CG-R05 detector.
- `coreguard:lab`: pass (migrate, guards 50, flows 32, detectors 238, pilot, golden 12, restore 12; its browser and property parts run in CI).
- `coreguard:pilot` with every browser spec: pass, 14 of 14 specs, companies cleaned up.
- Test isolation: an interrupted pilot leaves its company with the commerce seed's fixed API token, and a later run's requests then reached either company (seen as "not found" for a row just written). `scripts/commerce/seed.ts` retires old copies of the token, and the commerce spec shows the server's answer when a replay fails. Product tokens are random; no product code was involved.
- The pilot cleanup removes a company's default till, and the payouts spec uses its own bank reference: a cleanup that had rolled back (the lab's migrations ran beside the pilot on one database) left a payout that a later run found twice.
- New `e2e/coreguard-support.spec.ts`: apply, invite, accept, ticket with a file, answer, ticket access, pass to BookOne, resolve, rate, emergency access by two operators, the band, revoke, stop. It checks that the file is refused to a person outside the ticket, that the company sees no inside note, that an operator cannot approve its own request, and that it cannot open Access or Subscription.
- Screenshots reviewed at 1366 and 768 px; fixed: page padding of Get help, Support partner and Access, the reply card's top padding, stacked sections in a tab, checkbox text size, the Hub's message place.

## Deviations and what is left

- Listed in docs/PARTNER_PROGRAMME_DESIGN.md section 28, "As built, v2.86.0".
- The lawyer has not approved the support terms (version 1 is placeholder text).
- Mail was not tested against a real mail server.
