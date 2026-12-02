# GC-009 Spice Route Restaurant (Pvt) Ltd

**Status: DRAFT answer key, pending chartered accountant validation.**

VAT-registered Colombo restaurant: dine-in with 10 % service charge, takeaway, delivery-platform orders net of commission, kitchen stock costed by month-end count, wastage and a cash shortage. Not SLTDA-registered, so no TDL.

- Period: 01 Apr 2026 to 30 Jun 2026 (financial year 1 April - 31 March)
- Events: 31 (1 must be rejected: E14x)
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
| restaurant (service charge, delivery-platform settlement, stock-count costing) | E04a, E05, E06, E09, E11, E14a, E15a, E15b, E16, E14x, E20, E21, E23 |

## Regenerating

The answer key is produced by the independent model in `../_model` (never by running BookOne). After the CA's corrections, change the model, run `python3 build_all.py` with `ONLY=GC-009`, and commit with the trailer `CoreGuard-Expected-Change: <rule change id>`. Once signed, a changed answer is a new version (`*.v2.*`).
