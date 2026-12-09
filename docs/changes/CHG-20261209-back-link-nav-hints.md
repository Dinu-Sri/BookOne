# CHG-20261209-back-link-nav-hints — Back link stays compact; every menu icon has its tooltip

Status: ready-for-QA.

- Author/agent and date: Claude (Opus 5.5), 2026-12-09.
- Product version: 2.50.1; base eac8187 (v2.50.0) on master.
- QA repository revision and companion PR/change ID: none yet.
- Owner report (2026-12-09): the Back button is too long on the stocktake screens and the expert review pages; sub-menu icon tooltips are missing.
- Cause 1: `FormBackLink` (`.party-back-btn`, `display: inline-flex`) placed as a direct child of the `.workspace.ux-page` grid is stretched by the grid to the page width. Affected every `ux-page` screen using it: stocktakes, cheques, debit notes, Control Room expert reviews. `.review-body` had a local fix; the form top bars (flex) were fine.
- Fix 1: `.party-back-btn` sets `justify-self: start; align-self: start; width: max-content; max-width: 100%`; `.workspace.ux-page > .party-back-btn, .review-body > .party-back-btn` keep the 132px minimum (the shared `min-width: 0` for grid children removed it). The local `.review-body` rule is removed (now global).
- Cause 2: the dark menu tooltip (`NavIconHint`) shows only for labels with a sentence in `apps/web/src/lib/nav-hints.ts`. Stocktakes (v2.50.0), Modules, Access and ERP Health Check had none.
- Fix 2: hints added; `packages/auth/test/nav-hints.test.ts` fails when any suite or menu item has no hint.
- Global record: `docs/UI_DESIGN_RULEBOOK.md` sections "Back link" and "Menu icon tooltips", checklist line; `docs/UI_CONTROL_REGISTRY.md` note.
- Changed paths: `apps/web/src/app/globals.css`, `apps/web/src/lib/nav-hints.ts`, `apps/web/e2e/ui-back-link.spec.ts` (new, in CI), `packages/auth/test/nav-hints.test.ts` (new), docs above, CI workflow list.
- Checks executed: `nav-hints.test.ts` failed (Stocktakes, Modules, Access, ERP Health Check) then passed; `ui-back-link.spec.ts` failed on `ux-page` at 1920, 1366 and 768 then 9/9; `ui-stocktake`, `ui-product-form`, `ui-02` still pass; full lint, typecheck and test; CoreGuard gate.
- Not run: staging check (after deploy).

## UI/UX impact

- Consumers: every screen with `FormBackLink` or `.party-back-btn` (cheques, debit notes, stocktakes, expert reviews, golden company review, party, product and document forms, Control Room company form); the sidebar menu.
- Behaviour, history and access unchanged; only width and tooltip text.

Review checklist:
- [x] Purpose sentence and one primary action (unchanged)
- [x] No jargon in the new hints
- [x] Sentence case
- [x] Only applicable controls
- [x] Status words (n/a)
- [x] Money (n/a)
- [x] Empty states (n/a)
- [x] Nothing posted
- [x] No browser pop-ups
- [x] Layout test: Back link compact in ux-page, review body and form top bar at 1920, 1366 and 768
- [ ] Checked on staging — after deploy
- [x] Registry controls only; Back link: `FormBackLink` first, top left, compact

## CoreGuard impact

- None: no financial surface file changed (CSS, menu hints, tests, docs).
