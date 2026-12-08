# GC-010 Gampaha Hardware & Building Supplies (Pvt) Ltd

**Status: DRAFT answer key, pending chartered accountant validation.**

VAT-registered hardware store: steel bought per tonne and sold per kg, volume and settlement discounts, a contractor paying by post-dated cheque that bounces, damaged cement.

- Period: 01 Apr 2026 to 30 Jun 2026 (financial year 1 April - 31 March)
- Events: 23 (1 must be rejected: E14x)
- Questions for the CA: 4 (Assumptions sheet)

## Files

| File | What it is |
|---|---|
| `scenario.v1.json` | Company setup and the events, in order, as a user would enter them. The replay adapter drives BookOne with it. |
| `expected.v1.json` | The answer key in integer cents: journal per event, rejections, month-end trial balance, statements, cash flow, aging, stock layers, VAT, advances. |
| `expected.v1.xlsx` | The same answer key as a workbook for the chartered accountant (formulas, checks, sign-off box). |

## Cheque management

E07, E11, E12 and E13b needed cheque management (post-dated cheques register, dishonour). It was built in BookOne v2.48.0 (`docs/CHEQUE_MANAGEMENT_DESIGN.md`); the events no longer carry `requiresModule`. The answer key values did not change.

## Regenerating

The answer key is produced by the independent model in `../_model` (never by running BookOne). After the CA's corrections, change the model, run `python3 build_all.py` with `ONLY=GC-010`, and commit with the trailer `CoreGuard-Expected-Change: <rule change id>`. Once signed, a changed answer is a new version (`*.v2.*`).
