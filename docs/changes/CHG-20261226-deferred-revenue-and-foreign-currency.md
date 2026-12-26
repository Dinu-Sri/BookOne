# CHG-20261226: Deferred revenue and foreign currency (roadmap 6 and 9)

Status: ready to release, v2.106.0. Designs: `docs/DEFERRED_REVENUE_DESIGN.md`, `docs/FOREIGN_CURRENCY_DESIGN.md`. Asked by the owner on 2026-12-26 ("once push, you can start next full bundle"). Base: `b940b03`.

## What

- **Income earned over time.** On a sales invoice, *Income earned over time* asks for the first month and the number of months of a line. The amount waits in 2420 Deferred revenue. *Sales → Deferred revenue* releases a month when it has ended, with a button or by itself. A product can carry its months. A credit note takes back what is not earned yet first, or a share of both parts (company setting).
- **Foreign currency.** Off until switched on under *Accounting → Foreign currency → Settings*. Then a sales invoice, a purchase and an import purchase have a Currency and a rate. Payments take the foreign amount with the rate, or the LKR the bank moved, and show the exchange gain or loss before saving. *Month end* values what is open and takes it back on the next day.
- A month cannot be closed before its release and its valuation. The dashboard says when either is due.
- Both screens show the standard they follow (SLFRS 15 or section 23, LKAS 21 or section 30), as do Company → Accounting standard.
- Document pages and prints show the document's currency, the rate and the LKR total.
- Assistants: `list_deferred_revenue` and `list_foreign_currency`, read only.

Example 1: a year of support for 360,000 + VAT 64,800. The customer owes 424,800 now. Each month end, 30,000 becomes income.
Example 2: USD 1,500 invoiced at 303.00 (454,500), valued at 305.00 on 31 May (gain 3,000, taken back on 1 June), paid at 301.00 on 25 June: 451,500 in the bank and a loss of 3,000.

## What does not change

A company that uses neither sees one more menu item in Sales and in Accounting, and a closed section on the invoice form. Its entries, numbers, prints and reports stay the same: the new columns stay empty and the currency field is not shown.

## CoreGuard impact

- **Guard G21**, new, migration `125_deferred_revenue.sql`; **guard G34**, new, migration `126_foreign_currency.sql`.
- **CG-A14** (critical), **CG-A15** (high), **CG-A20** (critical), **CG-A21** (critical), **CG-A22** (high), all new.
- Financial surface: `commercial-docs.ts`, `documents.ts`, `record-entry.ts`, `period-close.ts`, `sales-settings.ts`, `dashboard.ts`, `inventory.ts`; new `lib/deferred-revenue.ts`, `lib/foreign-currency.ts`, their actions and schemas.
- Golden: GC-006 E03, E04, E09, E14, E15, E17a, E18, E19, E23, E24a and GC-008 E02, E07 now run through the real actions. The answer keys were not changed. GC-008 E12, E13, E14 and E16 wait for manufacturing, and E04 for a fee billed after the goods.
- Evidence: the guard tests try each forbidden change and must be refused; the detector tests plant one defect for each check and must find exactly it.
- CoreGuard 2.49.0 → 2.50.0; 97 checks. Waivers: none.

## Migrations and recovery

125 and 126 only add tables, columns, triggers and checks, and can run again at every start. Company archives hold the new tables; an older archive restores as before.

## Not built

Bank accounts, advances, cheques, the till, quotations and orders in another currency; withholding tax on a foreign bill; automatic rates; revenue by milestone.

## Found and not fixed here

Undoing an invoice from Accounting → Transactions takes its entry back but leaves the invoice open in what the customer owes. CG-A01 and CG-A08 report it. It is older than this change and is separate work.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Screen types: overview with `ScreenTabs` (Deferred revenue, Foreign currency), record (schedule). One primary button for each screen; registry fields (`SelectField`, `DateField`, `TextField`); `PagedTable` with 10 rows; `withFormPending`; `askConfirm` before posting.
- New classes `.earn-over*`, `.fx-*` use existing colours. Shared consumers: `document-lines-editor.tsx`, `commercial-doc-screens.tsx`, `paged-table.tsx` (new optional `empty`), `nav-suites.ts`, `nav-hints.ts`, `nav-access-aliases.ts`.
- Found and fixed while looking: a help text under Freight pushed its field out of line on the purchase form (`.doc-form-header` now aligns at the top).
- `coreguard-server.spec.ts` plants its day on a clean history: the page also read the real minutes of the specs before it, so a busy computer changed its answer. Its assertions did not change.
- UX refs: none; QA baselines unchanged. Layout checked at 1920, 1366 and 768 on 20 screens, and each screenshot looked at.

## Tests and checks run

| Check | Result |
|---|---|
| Type check of the web app and the packages, production build | clean |
| Unit suites (auth, assistant tools, accounting, commerce, ledger core, print design and the rest) | pass |
| CoreGuard: guards, flows, detectors, registry | 1,071 of 1,071 |
| Posting tests against Postgres, with both new files (11 tests each) | pass; one file met a connection timeout on a busy computer and passed when run again (8 of 8) |
| Golden companies, 12 | pass; run in three parts, because GC-001 passed its 240 second limit when everything ran at once |
| Properties P01, P03 to P10, P12, 200 rounds each (four seeds) | 40 of 40 pieces pass |
| Browser suite on the production build, 26 specs | pass; `coreguard-server` after the change named above |
| `pnpm coreguard:lock`, gate against `b940b03` | pass |

Not tried: rates of a real bank, and a real company's opening month with foreign invoices already open. An invoice in another currency from before BookOne is an opening balance in LKR.
