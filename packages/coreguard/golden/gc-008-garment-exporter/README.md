# GC-008 Serendib Apparel Exports (Pvt) Ltd

**Status: DRAFT answer key, pending chartered accountant validation.**

VAT-registered garment exporter: imports fabric in USD (VAT paid at Customs), buys trims locally, uses a CMT subcontractor, exports shirts FOB in USD (zero-rated) and ends the quarter with a VAT refund position (SVAT ended 1 October 2025).

- Period: 01 Apr 2026 to 30 Jun 2026 (financial year 1 April - 31 March)
- Events: 19 (1 must be rejected: E06x)
- Questions for the CA: 4 (Assumptions sheet)

## Files

| File | What it is |
|---|---|
| `scenario.v1.json` | Company setup and the events, in order, as a user would enter them. The replay adapter drives BookOne with it. |
| `expected.v1.json` | The answer key in integer cents: journal per event, rejections, month-end trial balance, statements, cash flow, aging, stock layers, VAT, advances. |
| `expected.v1.xlsx` | The same answer key as a workbook for the chartered accountant (formulas, checks, sign-off box). |

## Events that need a BookOne module that is not built yet

These events carry `requiresModule`. The golden suite reports them as *waiting for module* until that module exists; the PR that builds the module must make them pass (Rule Zero).

| Module | Events |
|---|---|
| foreign currency (USD invoices and payables, revaluation) | E02, E07, E12, E13, E14, E16 |
| manufacturing / job costing (WIP, subcontract) | E06, E06x, E10, E11 |

## Regenerating

The answer key is produced by the independent model in `../_model` (never by running BookOne). After the CA's corrections, change the model, run `python3 build_all.py` with `ONLY=GC-008`, and commit with the trailer `CoreGuard-Expected-Change: <rule change id>`. Once signed, a changed answer is a new version (`*.v2.*`).
