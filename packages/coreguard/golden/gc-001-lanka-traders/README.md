# GC-001 Golden Lanka Traders (Pvt) Ltd

**Status: DRAFT answer key, pending chartered accountant validation.**

VAT-registered trader of electrical goods with a Colombo store and a Kandy branch; FIFO stock; sales, purchases, POS, advances, third-party payments, period close and rejected cases.

- Period: 01 Apr 2026 to 30 Jun 2026 (financial year 1 April - 31 March)
- Events: 47 (7 must be rejected: E22, E23, E25a, E25c2, E25d3, E25e1, E26c)
- Questions for the CA: 12 (Assumptions sheet)

## Files

| File | What it is |
|---|---|
| `scenario.v1.json` | Company setup and the events, in order, as a user would enter them. The replay adapter drives BookOne with it. |
| `expected.v1.json` | The answer key in integer cents: journal per event, rejections, month-end trial balance, statements, cash flow, aging, stock layers, VAT, advances. |
| `expected.v1.xlsx` | The same answer key as a workbook for the chartered accountant (formulas, checks, sign-off box). |

## Regenerating

The answer key is produced by the independent model in `../_model` (never by running BookOne). After the CA's corrections, change the model, run `python3 build_all.py` with `ONLY=GC-001`, and commit with the trailer `CoreGuard-Expected-Change: <rule change id>`. Once signed, a changed answer is a new version (`*.v2.*`).
