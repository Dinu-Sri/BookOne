# GC-012 Lanka Land & Homes (Pvt) Ltd

**Status: DRAFT answer key, pending chartered accountant validation.**

VAT-registered property company: buys land and sells it as plots (exempt), buys and resells a condominium unit (taxable), booking advances, a cancelled booking, VAT that can't be claimed added to land cost, shared VAT apportioned, stamp duty on purchases.

- Period: 01 Apr 2026 to 30 Jun 2026 (financial year 1 April - 31 March)
- Events: 26 (1 must be rejected: E16x)
- Questions for the CA: 7 (Assumptions sheet)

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
| property sales (units, bookings, deeds of transfer) | E02, E03, E08, E09, E10, E13, E14, E16a, E16b, E16x, E17, E19a, E19b |
| input VAT apportionment | E06a, E06b, E12, E18 |

## Regenerating

The answer key is produced by the independent model in `../_model` (never by running BookOne). After the CA's corrections, change the model, run `python3 build_all.py` with `ONLY=GC-012`, and commit with the trailer `CoreGuard-Expected-Change: <rule change id>`. Once signed, a changed answer is a new version (`*.v2.*`).
