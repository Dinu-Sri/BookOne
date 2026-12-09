# CHG-20261209-product-form-scroll — Add product: long tabs scroll; descriptions in their own tab

Status: ready-for-QA.

- Author/agent and date: Claude (Opus 5.5), 2026-12-09.
- Product version: 2.48.3; base d724b32..7c965ed (v2.48.2) on master.
- QA repository revision and companion PR/change ID: none; no external QA ref for this screen.
- Intended before/after behaviour: Inventory → Products → Add product, Identity tab at 1920×911 on staging. Before: the tab content was 952px tall in a 661px area, did not scroll, and Short and Long description ran under the Cancel / Save bar and could not be reached. After: Short and Long description are on a new **Description** tab (after Identity), and any tab taller than the form scrolls inside the form above the Save bar.
- Existing behaviour that must remain correct: every field still submits with the form (hidden tab panels stay in the form, as before); view-only users still get every field disabled through the `<fieldset disabled>`; Edit product uses the same form.
- Changed paths: `apps/web/src/app/globals.css` (`.product-form-fields` → `display: contents`), `apps/web/src/components/inventory/product-form.tsx` (TABS gains `description`; the two RichTextEditor fields move to that panel), `apps/web/e2e/ui-product-form.spec.ts` (new), `.github/workflows/docker-web.yml` (spec added to the UI browser step).
- Cause: a `<fieldset>` does not pass a height limit to its children, so `.party-tab-panel { overflow: auto; flex: 1; min-height: 0 }` never got a height and never scrolled. `overflow: auto` on the fieldset did not help on staging (scrollTop stayed 0); `display: contents` did (panel 661px tall, scrolls 291px, ends at the Save bar).
- Accounting, stock/rental, tenant/access and customer-data effects: none. Field names (`description`, `longDescription`) unchanged.
- Migrations: none.
- Checks executed:
  - Red: `pnpm --dir apps/web exec playwright test e2e/ui-product-form.spec.ts` failed at 1920×911 and 1366×768 ("the tab is held to the shell height and scrolls": scrollHeight 950 = clientHeight 950) before the CSS change.
  - Green: 3/3 after (two sizes plus "a view-only fieldset still disables every field").
  - Staging preview: same CSS injected on https://bookone.clossyan.com/inventory/products/new (v2.48.2): panel scrolls and ends at the footer top (823px).
  - Full workspace `pnpm lint && pnpm typecheck && pnpm test`; CoreGuard gate against the previous commit.
- Not run: the Description tab itself on staging (needs the new image); check after deploy at 1920, 1366×768 and 768.
- Documentation updated: this record, TASK_LOG, PROJECT_STATUS.

## UI/UX impact and existing-design compatibility

- Reuses the existing party-form shell, `party-tabs` and `RichTextEditor`; no new design system. The screen still has native selects (legacy, not touched by this change).
- Direct screens: Add product, Edit product. Shared consumers of `.product-form-fields`: none (product form only). Commerce forms use their own fieldsets and rules.
- Desktop and narrow: below 720px the shell already drops its height limit and the page scrolls as before.

Review checklist:
- [x] Purpose sentence and exactly one primary action per view (unchanged: Save product)
- [x] No jargon on the main surface
- [x] Sentence case
- [x] Only applicable actions shown
- [x] Status words plus Badge tone (n/a)
- [x] Sums as a statement (n/a)
- [x] Empty, finished and error states (unchanged)
- [x] Nothing posted without a person
- [x] No browser pop-ups; long forms keep Save visible — this is the fix
- [ ] Checked at 1920, 1366×768 and 768 on staging — fixture test at 1920 and 1366; staging after deploy
- [x] Layout looked at: the cut-off fields under the Save bar were the finding, fixed here
- [x] Registry controls only for new controls (none added); accessible names kept

## CoreGuard impact

None: no file on the financial surface; gate run on the commit.
