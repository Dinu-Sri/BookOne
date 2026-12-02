# GC-006 Pixel Lanka Digital (Pvt) Ltd

**Status: DRAFT answer key, pending chartered accountant validation.**

VAT-registered web design and IT company: fixed-price website project with an advance and milestones, annual SaaS billed in advance, theme licences sold online, software exports in USD, a freelance developer with 5 % WHT, cloud hosting bought from abroad.

- Period: 01 Apr 2026 to 30 Jun 2026 (financial year 1 April - 31 March)
- Events: 29 (1 must be rejected: E12x)
- Questions for the CA: 6 (Assumptions sheet)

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
| foreign currency (USD invoices, revaluation) | E04, E14, E15, E18, E19, E23 |
| deferred revenue schedules | E09, E17a, E24a |
| withholding tax on payments | E12x, E12, E20, E22 |

## Regenerating

The answer key is produced by the independent model in `../_model` (never by running BookOne). After the CA's corrections, change the model, run `python3 build_all.py` with `ONLY=GC-006`, and commit with the trailer `CoreGuard-Expected-Change: <rule change id>`. Once signed, a changed answer is a new version (`*.v2.*`).
