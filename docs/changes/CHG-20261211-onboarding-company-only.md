# CHG-20261211-onboarding-company-only — Registration: Company only for now, personal and sole prop "Coming soon", icons in place of emoji

Status: implemented; to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-11. Owner instruction: show sole prop and personal finance disabled with a coming-soon tag line, and use professional symbols in place of the emoji.
- Product version: 2.60.2 → 2.60.3. CoreGuard unchanged (2.15.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Before: the first-time screen "What are you using BookOne for?" offered Personal (👤), Business · Sole prop (🏪) and Company (🏢), nothing chosen.
- After:
  - Personal and Business · Sole prop are greyed, dashed, not clickable (`disabled`, `aria-disabled`), with a neutral **Coming soon** badge.
  - Company (Pvt Ltd) is chosen at the start, so Continue and the sector field show at once.
  - The lead line says "Company books are open now. Personal finance and sole proprietor books are coming soon."
  - The emoji are replaced by lucide icons in a 44px rounded badge: Wallet (personal), Store (sole prop), Building2 (company). The chosen tile's badge turns solid blue.
  - The tiles are a `radiogroup` of `radio` buttons for screen readers.
- Server: `completeEntityOnboarding` refuses personal and sole prop with "Personal finance and sole proprietor books are coming soon. Choose Company (Pvt Ltd) for now." A crafted request cannot create them.
- One switch: `apps/web/src/lib/onboarding-availability.ts` (`ONBOARDING_OPEN`). Turning an option back on is one line there plus this test's expectation.
- Existing behaviour kept: tenants already set up as personal or sole prop are untouched; Control Room company creation, the workspace switcher, incorporation and the sole lite/full tiles (still in the code, shown only for sole prop) do not use this switch.

## Changed paths

- `apps/web/src/lib/onboarding-availability.ts` (new)
- `apps/web/src/components/onboarding/onboarding-client.tsx`
- `apps/web/src/app/actions/entity-onboarding.ts`
- `apps/web/src/app/globals.css` (`.onboard-tile-*`, `.is-soon`; `.onboard-tile .emoji` removed)
- `packages/auth/test/onboarding-availability.test.ts` (new)

## Effect on existing data

None. No migration.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Shared `Badge` (neutral) for the status word; no new control. lucide-react is the icon set already used across the app.
- [x] Disabled tiles are grey and not clickable; the one open choice is preselected.
- [x] Only consumer: `/onboarding` (pending tenants only).
- [x] Layout checked at 1366×768, 768 tablet and 375 phone on a static copy of the screen with the real `globals.css` and the real icons:
  - three equal tiles at 1366 and 768, badges 17px inside the tile edge, no sideways scroll;
  - tiles stack on the phone with no overflow.
  - 1920 is the same layout (the page is capped at 880px).
- [ ] Not checked on the live page: there is no local database, and reaching `/onboarding` on staging needs a new, not yet set up account. Check it on staging with a fresh sign-up after the image is published.

## CoreGuard impact

None. No posting, stock, tax, ledger or period code changed. The onboarding action only sets the tenant kind and seeds the chart of accounts as before.

## Tests

- `packages/auth/test/onboarding-availability.test.ts`: only Company open; the server action checks the switch; the tile file has no emoji, uses lucide and shows Coming soon.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, and the CoreGuard gate against the previous commit.
