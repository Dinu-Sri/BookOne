# CHG-20261219-website-base-domain — Move websites' BookOne addresses to the current base domain

Status: done, v2.75.2.

- Author/agent and date: Claude (Opus 5.5), 2026-12-19. Owner report: "store front base domain should take from portainer envs right … i have set it to clossyan.com for staging. however inside the system, it is generated as bookone.lk for a store i have created"; owner chose "Yes, fix it here" (move old-domain addresses automatically).
- Product version: 2.75.1 → 2.75.2. CoreGuard unchanged (2.27.0); one G25 test added. No migration. Financial surface: only the new G25 test (`packages/coreguard/**`); the app change carries no money, stock or tax.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Cause

A website's BookOne address (`{name}.{STOREFRONT_BASE_DOMAIN}`) is read from the web service's environment when the website is made, saved once, and never edited (guard G25). The web service only received `STOREFRONT_BASE_DOMAIN` from the stack from v2.71.0 (R2d); before that it fell back to `bookone.lk` whatever the stack said. A website made then, or before any later change of the base domain, keeps an address nothing answers on (Traefik routes only `*.{current base}`).

## What changed

- `moveWebsitesToBaseDomain(tenantId, userId)` in `apps/web/src/lib/storefront-sites.ts`, run when E-commerce → Websites or a website's editor opens, for a company with full access:
  1. adds `{site name}.{current base}` (subdomain, active) when the website has none;
  2. removes the website's other BookOne (subdomain) addresses (status removed, not primary; kept for history);
  3. makes the new address primary when the website has no primary left, so a brand's own domain stays primary.
  Each step can be repeated, so an interrupted move finishes on the next visit; closed websites are left alone; a failure is logged and the page still opens. The move is audit-logged on the website ("BookOne address moved to …", with the removed addresses).
- `websitesAccess` also returns the user's id for the audit entry.
- The design's "Configurable base" line describes the move.

## CoreGuard impact

- No guard changed: G25 already refuses editing or deleting an address and allows adding one and removing another. New test in `brand-websites-g25.postgres.test.ts`: the app login moves an address from `bookone.lk` to `clossyan.com` in the order the app uses, editing it in place is refused, and `storefront_resolve_host` answers only the new address (24/24).

## Tests and checks run

- `brand-websites-g25.postgres.test.ts` 24/24; app typecheck; `pnpm lint`, `pnpm typecheck`, `pnpm turbo run test --continue`; gate `--base 40860dc`.
- **Local browser run** (localhost, bookone_test, the P0b sign-up test account):
  - Local setup: e-commerce turned on for the test company in Control Room → Modules; Inventory turned on by SQL (local only); brand "Lanka Tea Test" and location "Colombo Shop" added in Company settings.
  - With `STOREFRONT_BASE_DOMAIN=bookone.lk` the new-website form said "Your shop address: lanka-tea-test.bookone.lk" and the website was saved with that primary address (reproducing staging).
  - Restarted with `STOREFRONT_BASE_DOMAIN=clossyan.com`: Websites listed `lanka-tea-test.clossyan.com`; the rows are `lanka-tea-test.bookone.lk` removed and `lanka-tea-test.clossyan.com` active and primary; one audit entry. Opening the editor showed only the new address and changed nothing more (still 2 rows, 1 audit entry).

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- No screen or control changed; the list and editor show the primary address as before.

## Follow-ups

- On staging, opening E-commerce → Websites after the deploy moves the existing website to `{name}.clossyan.com`.
