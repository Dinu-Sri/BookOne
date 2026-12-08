# CHG-20261208-golden-gaps — the 9 open golden differences are built

Status: implemented. Pushed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-08. Owner instruction: "build all and push to master . so i can pull and let you know for testing and validation" (2026-12-08).
- Product version and base: 2.45.1 → 2.46.0; base `cc1527f`. CoreGuard 2.6.0 → 2.7.0.
- QA repository: no rule or case changed. External UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## CI of v2.45.1

Production Check and the image workflow were green (runs 47102229019, 47109434613 and 47109434633, all 13 properties with 200 runs). Web and worker images of v2.45.1 are published. v2.42.0, v2.43.0 and v2.45.0 have no image.

## What changed

| Golden difference | Now in BookOne | Where |
|---|---|---|
| VAT on customer advances (GC-001 E15a, E15c, E25e2; GC-003 E03a, E07, E15; GC-006 E02, E08) | A customer advance of a VAT-registered company can include VAT at the company rate. Receiving it posts cash D gross / 2410 C net / 2200 C VAT. Applying it moves the VAT back (2410 D, 2200 D, 1300 C gross). Refunds take the VAT back too. The advance keeps net and VAT apart (`vat_amount`, migration `072_advance_vat.sql`), so CG-A06 and CG-A08 still compare 2410 with net amounts | Advances screen: "The amount includes VAT at X %" or "No VAT on this advance" |
| VAT on a supplier's delivery charge (GC-001 E10) | Freight and other charges on a purchase, cash purchase or bill get input VAT with the goods when input VAT applies. Bills approved later keep the VAT they were saved with | Purchase screens: a help line under freight |
| A counter sale paid two ways (GC-001 E14, GC-011 E04) | A POS sale can be paid by cash, card and bank at once. Each account is debited with its part in the same entry; the parts must add up to the sale | POS "Mixed" tender now posts card and bank parts to 1200 and 1100 (before: all to cash) |
| A hire deposit used for an invoice that exists (GC-003 E09a) | The deposit of a hire order pays an open invoice of the same customer: 2400 D / 1300 C, allocated to the invoice | Hire panel: "Use for an invoice" |
| A credit note for a settlement discount (GC-010 E18a) | A credit note line with no product can go to an income account the user picks, e.g. 4060 discounts allowed, instead of 4100 sales returns. VAT is reversed as on any credit note. On a credit note for an invoice, such an amount line keeps the price typed and is not counted as goods returned (quantity check and proration skip it) | Sales return form: "Account for lines with no product" |
| A credit note for a supplier rebate (GC-011 E06) | A rebate in % of the goods of a bill: 2100 D gross / input VAT C / the rest lowers cost. FIFO lots of that bill still in stock cost less by the rebate per unit (inventory account C); the part for goods already sold goes to cost of sales (5000), and a line that is not stock to its own account. The rebate is saved as a supplier credit note (a purchase return without goods, PR series, used up at once) and settles the bill by its amount | Bill page: "Supplier rebate" card |

Waiver CGW-0001 is closed. `GOLDEN_GAPS` is empty. Still not performed (`AFTER`): GC-003 E16 cancelling a booking (no screen); GC-011 E13 and E17, because E13 takes its biscuits after E11, a loyalty-points sale that waits for the loyalty module (before this change they waited for E06); and the events of modules that are not built (hotel, manufacturing, cheques, property sales and others).

## Effect on existing data

- Advances posted before this version have `vat_amount` 0 and behave as before.
- A POS "Mixed" sale posts its card and bank parts to their own accounts from now on. Older mixed sales stay all on cash.
- A purchase with freight now claims VAT on the freight; the total of the purchase is higher by that VAT.

## Found, not fixed

- Cancelling a booking with a kept fee (GC-003 E16) has no screen.
- A rebate on a bill paid in full is refused; it would be a supplier refund.
- A rebate under average or last cost goes fully to cost of sales: those methods value stock at the product cost, not per lot.
- The hire panel (`rental-ops-panel.tsx`) keeps its older native inputs around the new controls.

## UI/UX impact

New or changed controls use SelectField, AmountField, TextField and DateField; writes use `withFormPending`.

- [x] Purpose sentence and exactly one primary action per view (the rebate card and the deposit row each have one action)
- [x] No jargon, ids or enums on the main surface
- [x] Sentence case; no uppercase labels
- [x] Only applicable actions shown (deposit use only with an open deposit; rebate only on a posted bill with a balance; VAT choice only for a registered company and a customer advance)
- [x] Status words plus Badge tone: no new status
- [x] Money with 2 decimals
- [x] Empty and error states say what to do next ("This customer has no invoice left to pay", refusals name the amount left)
- [x] Nothing posted without a person
- [x] No browser pop-ups
- [ ] Checked at 1920, 1366×768 and tablet: not checked in a browser in this session. To be checked on staging.
- [x] Registry controls only for new controls; test ids and accessible names of existing controls unchanged

Shared consumers: `buildSalesInvoicePosting`, `buildSalesReturnPosting`, `buildVendorBillPosting` and `buildCashPurchasePosting` (new optional inputs; old callers get the same lines). `loadSalesFormData` returns income accounts as well.

## CoreGuard impact (required)

- Checks that watch this area: CG-T01 (changed), CG-A01, CG-A02, CG-A06, CG-A08, CG-I03, CG-L01; guards G01, G10, G11.
- CG-T01 revision 2: the output VAT of documents includes advance VAT in the month it was received, less what was moved to an invoice. Two new detector cases failed against revision 1 and pass now.
- Tests first: the posting tests for advance VAT, freight VAT, split payment, the discount credit note and the supplier rebate failed before the code.
- Ratchet: goldenScenarios now has all 12 companies; financial surface + `apps/web/src/app/actions/supplier-rebate.ts` (56 entries).
- Ledger writer snapshot: one purchase in the snapshot has freight 12.50 and now also claims 2.25 VAT (7 lines). Nothing else changed.

## Evidence

- Failing first: the CG-T01 detector cases (run against revision 1: 2 failed), and the accounting tests for advance VAT, freight VAT, split payment, the discount credit note and the supplier rebate.
- Golden replay: 12 of 12 companies match their keys, with no open difference and no waiver. The first runs found two more faults, now fixed: the discount line of a credit note was refused by the return quantity check and priced 0 by the proration; the rebate's VAT was only in the ledger, so CG-T02 reported April (the rebate is now a credit note document).
- CoreGuard package 266 passed (detectors 106). Accounting 339, ledger-core 10, db 5. Auth database tests 58 passed: writer snapshots 9, stock, third-party payments, and properties P01 to P13 with 25 runs each (CI runs 200).
- Web, auth and CoreGuard type checks are clean (web lint is the type check).
- Not run locally: the full lab, the browser specs, and the screens at three sizes. CI runs the lab and the 200-run properties before an image is published.
