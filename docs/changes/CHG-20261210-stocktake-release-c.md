# CHG-20261210-stocktake-release-c — Stocktake Release C1: undo, category counts, count sheet search and scan, attempt history

Status: implemented.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner decision: "Core C + D" (stocktake finished in full; counting while selling and batch/serial numbers left out).
- Product version: 2.58.1 → 2.59.0. CoreGuard 2.14.0 → **2.15.0** (G15 extended, CG-I08 revision 2, ruleset lock regenerated).
- QA repository: no rule or case changed yet; external UX/UXW/WB refs: none; pinned QA revision unchanged. Design: `docs/STOCKTAKE_DESIGN.md` section 12.

## Problem

- A posted stocktake could not be undone; a wrong count needed a second count or a hand-made adjustment, and the journal kept both.
- A count covered everything at a place, a hand-picked list, or a spot check. There was no way to count one product category, such as an aisle.
- On a long count sheet the counter scrolled through every line. There was no search, no "still to count" view and no barcode scan.
- Recounts replaced the count on screen, and the earlier attempts could not be seen.
- Posted stocktakes did not appear in any tab of the Stocktakes list.

## Change

- **Undo** (approvers, with a reason, once). It puts back the stock, the FIFO lots and the entry exactly, using reversing documents dated today. It is refused when the counted goods have moved since posting. New state `reversed`, shown as "Undone". The steps are in `undoPostedStocktake` (`lib/stocktake-posting.ts`) and the `undoStocktake` action.
- **Category count**: new start option "A product category", covering the category and its sub-categories. The products are read when counting starts. It is stored as a selected count with the category in `scope`, so the schema did not change.
- **Count sheet**:
  - tabs To count, Counted and All, with counts, 10 lines a page;
  - a Search or scan field matching name, SKU or barcode;
  - Enter on a scanned code focuses that line's Good field.
- **Record card**: tabs History and Count attempts. Count attempts lists every saved count, newest first, with who counted, the round, and which count is in use.
- **Stocktakes list**: the tab "Closed" is now "Finished" and holds closed, posted and undone stocktakes; 10 rows a page.
- **Migrations**:
  - 080 adds the undo columns, the `reversed` state, the `undo_*` posting purposes and G15.
  - 076 is made safe to re-run: it no longer narrows the state check on restart.

## Effect on existing data

None. Existing stocktakes keep their state. Re-running 076 on a restart no longer resets the state check.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Lists and tables:
  - 10 rows a page (`Pager`/`PagedTable`) on the stocktakes list, count sheet and attempts;
  - tabs with counts;
  - `SearchField` for search.
- [x] Registry controls only (SelectField for the category, TextField for the undo reason); the undo runs under `withFormPending` with `askConfirm` (danger tone); one primary per form.
- [x] The count sheet and record switches sit inside one card and change one list. They are `.ux-tabs` view buttons (`aria-pressed`), like the Stocktakes list filter, not screen tabs, so `ScreenTabs` (a whole-screen shell) does not apply. The design-system ratchet first failed on `role="tablist"` and passes now.
- [x] Nothing new on the screen for counters beyond search and tabs (blind count unchanged: barcodes are not sensitive).
- [ ] Layout check on staging at 1920, 1366×768 and tablet 768 after the image is published (no local preview server).

Shared consumers: none changed. `Pager`, `PagedTable` and `SearchField` are used as they are, and `globals.css` gains `.stk-sheet-*` and `.stk-record-tabs` only.

## CoreGuard impact (required)

Rules came before the code and failed first:

- **G15** (migration 080):
  - `posted → reversed` is allowed only with `reversed_at`, `reversed_by`, `reversal_operation_key` and `reversal_reason`;
  - the posting details stay as they were, and nothing else about the stocktake changes;
  - `reversed` is final;
  - the undo fields are refused on insert and in any other state;
  - `undo_*` links in `stocktake_postings` are allowed only while the stocktake is `posted`;
  - postings and write-downs stay append-only.
  - Fixed in the same release: the write-down insert read `NEW.purpose`, a column that table does not have (plpgsql does not short-circuit). A guard test now covers write-downs while awaiting posting.
- **CG-I08 revision 2**: for an undone stocktake, the undo documents must move exactly the inverse of the posting:
  - the difference at the place;
  - the damaged move back from quarantine;
  - the write-down;
  - and every posting entry must be reversed.
- Existing **CG-I01/I02/I03/I06** stay silent after an undo (tested).
- The undo writes no posted row in place. The journal is reversed with `reverseOperation`, the mirror entry, and the stock documents get new mirror documents.

Known gap: no golden answer-key event for an undo. The expected figures need the owner.

## Evidence

- `packages/coreguard/test/stocktake-undo.postgres.test.ts`:
  - 9 guard tests. They failed before migration 080 existed (ENOENT), and pass now.
  - With `stocktake-b`, 24 pass.
- `packages/coreguard/test/detectors/CG-I08.test.ts`:
  - 5 new undo cases (a correct undo, and wrong difference, damaged move, write-down and unreversed entry).
  - They failed before revision 2; 9/9 pass now.
- `packages/auth/test/stocktake-posting-postgres.test.ts` (pilot Postgres, real actions):
  - FIFO undo: levels and lot value go back, the net on 5100 and 6800 is 0.00, it works once only, it needs a reason, and it needs approval.
  - Refused after the goods moved.
  - Average costing with no location.
  - Category count with a sub-category, and an empty category refused.
  - These failed first: "undoStocktake is not a function", then "Choose what to count". 7 pass. Sentinel findings are [] after each.
- `packages/auth/test/stocktake.test.ts`:
  - 3 new tests for search and scan, including two lines with the same barcode, where the scan does not guess.
  - 28 pass.
- The seed cleanup (`scripts/coreguard/seed.ts`) now deletes product categories.
- Web typecheck is clean. Gate, lint, typecheck and tests run before the push.
