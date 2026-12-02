# CoreGuard golden companies

**Status: all 12 answer keys are DRAFT. A chartered accountant must still validate them (guide §7, B1).**

Each golden company is a fictional Sri Lankan business with a fixed list of events and the exact accounting result each event must produce. BookOne replays the events on staging. CoreGuard then compares BookOne's books with the answer key, to the cent.

| Code | Company | Folder | Events (rejections) | CA questions | BookOne modules not built yet |
|---|---|---|---|---|---|
| GC-001 | Golden Lanka Traders (Pvt) Ltd: VAT trader, FIFO, POS, third-party payments, close | `gc-001-lanka-traders` | 47 (7) | 12 | none (taxable advances are a known gap) |
| GC-002 | Nimal Tailoring: sole proprietor, Simple Entry only | `gc-002-sole-prop` | 23 (1) | 1 | none |
| GC-003 | Lanka Event Hire & Catering: rental + catering | `gc-003-event-hire-catering` | 26 (1) | 6 | fixed assets |
| GC-004 | Ceylon Heritage Hotel: rooms, F&B, service charge, TDL | `gc-004-hotel` | 25 (1) | 5 | hotel |
| GC-005 | Lanka Click & Collect: webstore + store | `gc-005-ecommerce-store` | 23 (1) | 4 | e-commerce settlement |
| GC-006 | Pixel Lanka Digital: web/IT services, SaaS, USD exports | `gc-006-it-services` | 29 (1) | 6 | foreign currency, WHT, deferred revenue |
| GC-007 | Lanka Polymer Products: manufacturer | `gc-007-manufacturing` | 30 (1) | 3 | manufacturing |
| GC-008 | Serendib Apparel Exports: garment exporter | `gc-008-garment-exporter` | 19 (1) | 4 | foreign currency, job costing |
| GC-009 | Spice Route Restaurant | `gc-009-restaurant` | 31 (1) | 4 | restaurant |
| GC-010 | Gampaha Hardware & Building Supplies | `gc-010-hardware-store` | 23 (1) | 4 | cheque management |
| GC-011 | Lanka Fresh Supermarkets: taxable + exempt goods | `gc-011-supermarket` | 32 (0) | 4 | loyalty, VAT apportionment |
| GC-012 | Lanka Land & Homes: land plots + condominium unit | `gc-012-property-developer` | 26 (1) | 7 | property, VAT apportionment |

Every company uses the Sri Lankan financial year (1 April to 31 March) and covers April to June 2026, except GC-002, which covers April to May. The rules applied are VAT at 18 %, exempt and zero-rated supplies, VAT when an advance is received, TDL, WHT, stamp duty, LKAS 2 inventory and SLFRS for SMEs presentation. They are written on each workbook's Assumptions sheet together with their sources. Anything the model wasn't sure of is a numbered question for the CA.

## How the answer keys are used

1. **Replay.** `packages/coreguard/src/golden/replay.ts` reads `scenario.v1.json` and drives BookOne through the same services the UI uses. It runs each event in order.
2. **Compare.** `compare.ts` checks BookOne's results against `expected.v1.json`, to the cent. It compares journals per event, rejections, the month-end trial balance, the statements, the cash flow, aging, FIFO layers, VAT and advances.
3. **Draft vs signed.**
   - While `answerKey.status` is `"draft"`, the golden suite runs as normal. It reports *"passed against DRAFT answer key (pending CA sign-off)"*. A mismatch is still a failure.
   - After the CA signs, set `status: "signed"` with the reviewer's name, membership number and date.
4. **Modules not built yet.** Events with `requiresModule` are reported as *waiting for module X* and are not counted as failures. The PR that builds that module must make those events pass (Rule Zero). A company stays partly "waiting" until all of its modules exist.
5. **Known gaps.** BookOne gaps that already exist (`knownGaps`) need a waiver (guide §6.6). They are reported as *passed with N known gaps*.

## How to validate with a chartered accountant

Give the CA the `expected.v1.xlsx` of one company at a time. The Read Me sheet tells them what to do:

1. Answer the CA questions.
2. Mark each event Agree / Disagree / Query.
3. Log findings in the CA Review Log.
4. Sign.

Every total in the workbook is a formula over the Journal sheet. The Checks sheet proves the key is internally consistent: trial balance, inventory vs FIFO, AR/AP vs GL, VAT vs GL, cash flow direct vs indirect, and the workings. It must show 0 checks not OK.

## Regenerating after the CA's corrections

The answer keys come from the independent integer-cent model in `_model/`. It is never produced by running BookOne, and it must not import BookOne code.

```bash
cd packages/coreguard/golden/_model
python3 build_all.py                 # all companies
ONLY=GC-004 python3 build_all.py     # one company
RECALC_SCRIPT=/path/to/recalc.py python3 build_all.py   # also recalculate the workbooks with LibreOffice and compare workbook vs JSON
```

To apply a correction:

1. Change the company's file (`gcNNN.py`, or `model.py` / `spec_gc001_002.py`).
2. Rebuild.
3. Commit with the trailer `CoreGuard-Expected-Change: <rule change id>` (CI-5).

Once a key is signed, a changed answer is a new version (`scenario.v2.json`, `expected.v2.*`). Don't edit a released version.
