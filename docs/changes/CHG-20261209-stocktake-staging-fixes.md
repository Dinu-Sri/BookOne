# CHG-20261209-stocktake-staging-fixes — Stocktake staging check fixes; question dialogs no longer covered; top bar at 768

Status: ready-for-QA.

- Author/agent and date: Claude (Opus 5.5), 2026-12-09.
- Product version: 2.50.2; base 49f01c4 (v2.50.1) on master.
- QA repository revision and companion PR/change ID: none yet.
- Source: staging check of v2.50.1 (owner request "check staging, check UIs properly"), company "Dinu Madhusanka's Company", full stocktake flow at online web: start, count (good + damaged), found item, finish, recount, hand over, second count cancelled; hold tested with a stock adjustment.

## Findings and fixes

1. **Count sheet: Good and Damaged boxes sat at the left of their cells**, far from their right-aligned headings (about 180 px at 1920). `.stk-table td .field { margin: 0 }` beat `.stk-qty-field { margin-left: auto }`. Fixed with `.stk-table td .stk-qty-field { margin: 0 0 0 auto }`. `ui-stocktake.spec.ts` fixture now matches the real markup (Expected column, row form) and checks each box sits under its heading (failed at 1920/1366/768, then passed).
2. **"Working… please wait" covered confirm dialogs** (Finish counting, Recount, Hand over, Cancel; also cheque Mark as returned and every `askConfirm`/`askText` inside `withFormPending`): the overlay appears after 1.5 s while the question waits, and swallowed clicks for 45 s. New pure `lib/form-pending.ts` (`withFormPending`, `emitFormPending`, `pauseFormPending`); `ask.tsx` pauses the busy state while a question is open and resumes it after the answer. `form-busy.tsx` re-exports, so callers are unchanged. Test `packages/auth/test/form-pending.test.ts` (failed: module missing; then passed).
3. **Stock adjustment while a location is counted showed an application error page.** The database hold (G14) refused it correctly, but `createStockDocFromForm` throws and the form had no error state (every error on this form, e.g. "Add at least one line", already crashed the page). New `saveStockDocForm` (form state; redirect on success passed through with `unstable_rethrow`; CoreGuard message via `userMessageForError`) and client `StockDocForm`, used by the adjustment form and the transfer form. The G14 message now shows on the form; entries stay as typed.
4. **Start stocktake listed rental places** (On rent, Repair, Wash / turnaround) although they are not counted. `countableLocation()` (tested) filters the list and `startStocktake` refuses them.
5. **Review said "Difference" on a line whose difference is 0** (4 good + 1 damaged of 5). `lineStatusWord()` (tested) says **Damaged** (warning) for such lines; Difference and Matches unchanged. Damaged lines still need a decision (design section 2), so the counts and blockers are unchanged.
6. **Shared top bar at 768**: company name ran into the date, the bell was squeezed to 18 px, logout stuck out 4 px past the screen (sideways scroll on every page). The company name now gives way (ellipsis); date, bell and logout keep their size. New `ui-topbar.spec.ts` (short and long names at 1920/1366/768; failed at 768, then passed), added to CI.

## Found, not changed (needs a decision)

- **Stock with no location ("Default") cannot be counted.** Documents saved without a location keep stock with `location_id` null; on staging all stock of both test companies is there. Release A counts real locations only (as documented on the start screen). Counting it needs the G14 hold and the stocktake tables to accept "no location" — a CoreGuard change (Rule Zero), not done here.
- Stock adjustments list shows **Lines 0** for posted adjustments (pre-existing).
- The transfer form still uses a native date input and the old Back link markup (pre-existing; registry migration pending).

## Checks executed

- `stocktake.test.ts` 13/13, `form-pending.test.ts` 2/2, `nav-hints.test.ts`; `ui-stocktake`, `ui-back-link`, `ui-topbar` Playwright; full lint, typecheck, test; CoreGuard gate.
- Staging v2.50.1: Back link 132–134 px on stocktake, expert review, product and adjustment screens at 1920/1366/768; menu tooltip on Stocktakes shows (dark bubble); no overlaps or controls outside cards on stocktakes list/new/detail, expert reviews, product form (Description tab), customers and vendors (filters) apart from the top bar issue above.
- Not run: close-with-no-difference path on staging (DB tests cover it); re-check of these fixes on staging after deploy.

## UI/UX impact

- Consumers: stocktake count sheet and review; every `askConfirm`/`askText` used inside a write (cheques, stocktakes, Control Room, POS, settings, bank import); stock adjustment and transfer forms; the top bar on every screen.
- Business, history and access behaviour unchanged; G14 still refuses the write, only the message changes.

Review checklist:
- [x] Purpose sentence and one primary action (unchanged)
- [x] Plain words ("Damaged", the G14 sentence)
- [x] Sentence case
- [x] Only applicable controls (rental places no longer offered)
- [x] Status words: Damaged / Difference / Matches / Not counted / Left out
- [x] Money (n/a)
- [x] Empty states (unchanged)
- [x] Nothing posted
- [x] No browser pop-ups (BookOne dialogs, now clickable)
- [x] Layout test: count sheet boxes under headings; top bar at 768; Back link
- [ ] Checked on staging — after deploy
- [x] Registry controls only; Back link compact

## CoreGuard impact

- No guard, trigger, migration or posting change. `stocktakes.ts` only filters which locations can be started (stricter); the adjustment/transfer action is wrapped to return the existing G14 user message instead of throwing. G14/G15 tests unchanged and passing.
