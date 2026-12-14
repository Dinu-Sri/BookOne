# CHG-20261214-help-pages-design — Help pages in the BookOne design system

Status: implemented and checked in the dev app at 1920×1080, 1366×768, 768×1024 and 390×844. Not yet on staging.

- Author/agent and date: Claude (Opus 5.5), 2026-12-14. Owner instruction (2026-12-14): the docs design "is not consistant with our system design system. it needs to match with our system".
- Product version: 2.66.1 → 2.66.2. CoreGuard unchanged.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What it does

The in-app help (`/docs`, also what the docs host proxies to) used Fumadocs' grey "neutral" theme: black accents, a system font, a light/dark switch the app does not have, large bold headings and grey tables. It now looks like the app:

1. **Colours from the app's tokens.** Every Fumadocs colour maps to a `globals.css` token: background `--bg`, cards and popovers `--surface`, lines `--line`, text `--ink` / `--ink-muted`, accent `--brand`, active and hover `--brand-soft` / `--brand-ink`, notices `--info`, `--success`, `--warning`, `--danger`. The variables sit on `html:has(#bookone-docs)` so the search dialog (rendered outside the docs root) matches too; that rule sets only `--color-fd-*` variables, which the business screens never read.
2. **Inter** (`--font-sans`), like the app.
3. **One light theme**: the light/dark switch is gone (`themeSwitch` off, theme forced light), as the app has no dark mode.
4. **Header**: the BookOne logo and "Help" instead of the words "BookOne Docs".
5. **Menu like the app's**: white panel, section names in small uppercase (as the app's menu sections), pages 13 px, the open page on the app's light blue. Same on the phone menu.
6. **Page head like the app's**: 22 px title and a muted lead. Every page repeated its title as a first heading in the text (47 of 47 pages), so the title showed twice; the repeat is hidden.
7. **Text**: 14 px body, 17 px section headings, links in brand blue, inline code in a small bordered chip; quoted notes become the app's blue notice instead of grey italics.
8. **Tables like the app's list tables**: white card with a line border, small uppercase grey headers, row lines; wide tables scroll inside their card on a phone.
9. **Buttons**: the help pages skip Tailwind's base reset (so it cannot leak into the business tab), which left the browser's grey 3D button look on the header buttons; a docs-only reset in the base layer fixes that without beating Fumadocs' own button classes.

Content, addresses, search and the static docs site (`apps/docs`) are unchanged.

## Checked in the dev app

`/docs`, Tax overview, Withholding tax, E-commerce, Developers, Getting started and Invoice at 1920×1080, 1366×768, 768×1024 and 390×844, with a script: no sideways page scroll, one visible title per page. By eye: the desktop menu and page, the search dialog, the phone header and the phone menu.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Uses the existing CSS variables from `globals.css`; no new colours or design system
- [x] Fumadocs kept; only its theme variables and a few scoped rules under `#bookone-docs`
- [x] No business screen changed; the html rule only sets `--color-fd-*`
- [x] Checked at 1920, 1366×768, tablet 768×1024 and phone 390×844

Shared consumers: the docs layout (`apps/web/src/app/docs/layout.tsx`), `baseOptions` (`apps/web/src/lib/layout.shared.tsx`), `docs.css`. The theme boundary that restores the app's html classes on leaving the docs is unchanged.

## CoreGuard impact (required)

None. No money, stock, tax, ledger or period code; no financial-surface file changed.

## Tests

- `packages/auth/test/ui-nav-01.test.ts`: the help pages map Fumadocs colours to the app tokens, the html rule sets only `--color-fd-*` variables, the theme is forced light with no switch, the header uses the logo, and the repeated title is hidden. The existing checks (no Tailwind preflight, html classes restored, no whole-app scan) still pass.
