# GC-002 Nimal Tailoring (sole proprietor)

**Status: DRAFT answer key, pending chartered accountant validation.**

Small tailoring shop, not VAT-registered, recorded with Simple Entry only; includes a reversal and a close / reopen / re-close.

- Period: 01 Apr 2026 to 31 May 2026 (financial year 1 April - 31 March)
- Events: 23 (1 must be rejected: S21)
- Questions for the CA: 1 (Assumptions sheet)

## Files

| File | What it is |
|---|---|
| `scenario.v1.json` | Company setup and the events, in order, as a user would enter them. The replay adapter drives BookOne with it. |
| `expected.v1.json` | The answer key in integer cents: journal per event, rejections, month-end trial balance, statements, cash flow, aging, stock layers, VAT, advances. |
| `expected.v1.xlsx` | The same answer key as a workbook for the chartered accountant (formulas, checks, sign-off box). |

## Regenerating

The answer key is produced by the independent model in `../_model` (never by running BookOne). After the CA's corrections, change the model, run `python3 build_all.py` with `ONLY=GC-002`, and commit with the trailer `CoreGuard-Expected-Change: <rule change id>`. Once signed, a changed answer is a new version (`*.v2.*`).
