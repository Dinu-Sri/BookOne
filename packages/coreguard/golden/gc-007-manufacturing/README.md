# GC-007 Lanka Polymer Products (Pvt) Ltd

**Status: DRAFT answer key, pending chartered accountant validation.**

VAT-registered manufacturer of plastic buckets: raw materials issued to production orders, direct wages and absorbed overhead in WIP, normal and abnormal production loss, under/over-absorbed overhead, finished goods sold FIFO.

- Period: 01 Apr 2026 to 30 Jun 2026 (financial year 1 April - 31 March)
- Events: 30 (1 must be rejected: E11x)
- Questions for the CA: 3 (Assumptions sheet)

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
| manufacturing (production orders, WIP, overhead absorption) | E04, E06, E07, E10, E11x, E13, E14b, E14c, E15c, E20a, E20c, E21b |

## Regenerating

The answer key is produced by the independent model in `../_model` (never by running BookOne). After the CA's corrections, change the model, run `python3 build_all.py` with `ONLY=GC-007`, and commit with the trailer `CoreGuard-Expected-Change: <rule change id>`. Once signed, a changed answer is a new version (`*.v2.*`).
