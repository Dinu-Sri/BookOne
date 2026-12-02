# GC-011 Lanka Fresh Supermarkets (Pvt) Ltd

**Status: DRAFT answer key, pending chartered accountant validation.**

VAT-registered supermarket selling both exempt goods (rice, loose vegetables, fresh fish, fresh milk) and taxable goods (soap, biscuits): mixed baskets, items sold by weight to the gram, input VAT on shared costs apportioned, loyalty points, supplier rebate, shrinkage.

- Period: 01 Apr 2026 to 30 Jun 2026 (financial year 1 April - 31 March)
- Events: 32 (0 must be rejected: none)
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
| loyalty points | E03b, E04b, E11, E13b, E17b |
| input VAT apportionment | E05a, E05b, E14, E18 |

## Regenerating

The answer key is produced by the independent model in `../_model` (never by running BookOne). After the CA's corrections, change the model, run `python3 build_all.py` with `ONLY=GC-011`, and commit with the trailer `CoreGuard-Expected-Change: <rule change id>`. Once signed, a changed answer is a new version (`*.v2.*`).
