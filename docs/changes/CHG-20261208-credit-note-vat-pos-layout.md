# CHG-20261208-credit-note-vat-pos-layout — VAT on unlinked credit notes, discounts allowed, POS layout

Status: implemented. Pushed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-08. Owner instruction: "also fix these with best of your judgement" (the three "found, not fixed" items of CHG-20261208-staging-check-v2-46), and "put a note in your testing to note any UI mislaignments or text,buttons are overlapping, very much neart to a edge, then those need fixing as well" (2026-12-08).
- Product version and base: 2.46.1 → 2.46.2; base `4f80ab0`. CoreGuard version unchanged (2.7.0).
- QA repository: no rule or case changed. External UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Item | Before | Now |
|---|---|---|
| POS payment box and status message (F3) | The box sat at the bottom; the status message (bottom centre, above everything) covered its "Complete sale" button and the cart's Clear button | On desktop the box is centred with room below it, and the message sits at the bottom of the catalog column, so it covers neither the cart nor the box. Long messages wrap instead of running under other controls. On narrow screens (≤ 900 px) the message goes to the top and the box stays a bottom sheet |
| Credit note not linked to an invoice | No way to say it was for a tax invoice; it never took back VAT | A VAT-registered company sees "VAT on this credit note": takes back VAT at the company rate (for a tax invoice) or no VAT (for a commercial invoice). Default: the company's default invoice kind. The footer shows "VAT taken back". The server already posted VAT for a sales return marked tax invoice; only the choice was missing |
| Account for lines with no product | Income accounts only; the help named "discounts allowed", which a new chart lacks | "4060 — Discounts allowed" is always offered, second after sales returns. On first use the server adds it to the chart (contra-income, normal side debit), the account the golden companies use (GC-010) |
| UI rule book | — | Checklist line: layout is looked at in every UI test; overlaps, misalignment and controls pressed against an edge are findings and are fixed in the same work |

## Effect on existing data

None. Credit notes already posted keep their entries. A company gets account 4060 only when a credit note line first uses it.

## UI/UX impact

- [x] Purpose sentence and exactly one primary action per view (unchanged)
- [x] No jargon, ids or enums on the main surface
- [x] Sentence case; no uppercase labels
- [x] Only applicable actions shown (VAT choice only on an unlinked credit note of a VAT-registered company)
- [x] Status words plus Badge tone: no new status
- [x] Money with 2 decimals
- [x] Empty, finished and error states say what to do next (help under the VAT choice says to link the invoice for its exact VAT)
- [x] Nothing posted without a person
- [x] No browser pop-ups
- [ ] Checked at 1920, 1366×768 and tablet: to be checked on staging after the image is published (POS at 1920×855 was the failing case)
- [x] Layout looked at: the POS overlap is the fix of this change
- [x] Registry controls only (SelectField); test ids and accessible names of existing controls unchanged

Shared consumers: `pos-toast` and `pos-pay-backdrop` are used only by the POS terminal. `creditNoteAccountOptions` and `creditNoteVatRate` are new; `amountCreditNoteTotal` takes `withVat` (was `linked`, used only by the return form).

## CoreGuard impact (required)

- Posting rules unchanged: `buildSalesReturnPosting` and the VAT rate choice in `createCommercialDocument` are as before. New: the server creates account 4060 on first use (`ensureSystemAccount`, as for 2150), then the same income-or-expense check applies.
- Checks that watch this area: CG-T01 and CG-T02 (output VAT of documents vs ledger), CG-L01, G01. An unlinked tax credit note is a sales return with `tax_invoice`, a case these checks already cover.
- Tests first: 6 new cases in `return-amount-lines.test.ts` (VAT rate of a credit note, discounts allowed option) failed before the code.

## Evidence

- Failing first: `creditNoteVatRate`, `creditNoteAccountOptions` and the `withVat` total (4 failing, then green).
- Accounting 350 passed; accounting and web type checks clean (web `.next` generated types excluded).
- Golden replay: 12 of 12 companies match their keys (run on this change).
