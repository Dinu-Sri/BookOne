# CHG-20261203-exact-vat-cents — VAT on half a cent, and the last return of an invoice

Status: implemented. Pushed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-03. Owner instruction: "lets finish rest of the remaining steps all at once" (2026-12-03).
- Product version and base: 2.45.0 → 2.45.1; base `8ccf8a1`.
- QA repository: no rule or case changed.
- Codebase Memory MCP: not available in this session; discovery used grep.

## CI of v2.45.0 (Steps 9 and 10)

Production Check was green (gate, lab with the golden replay, tests, build). In the image workflow, property P01 failed on run 146 of 200, so **v2.45.0 has no published image**. All other property jobs passed with 200 runs. The finding was right; this change is the fix.

## Faults found and fixed

| Fault | Example | Now |
|---|---|---|
| VAT that ends on exactly half a cent was sometimes rounded down, because decimals are not exact for the computer | 46.75 at 18 % is 8.415; BookOne posted 8.41 | 8.42. `vatOn()` in `packages/accounting/src/money.ts` works on whole cents and is used by the engine, the documents, POS, the invoice form, linked returns and web orders |
| Each return rounds its own VAT. The last return of an invoice could be refused for 1 cent, or leave 1 cent open | 2 × 2.75 at 18 %: VAT 0.99, two returns of 0.50 | The last return takes exactly the VAT that is left. This also covers invoices from before this version |

## Effect on existing data

None. Posted documents keep their VAT. A new document with such an amount can be 1 cent higher than the same document before.

## Found, not fixed

- The amount of a line (quantity × price) with a fractional quantity can have the same half-cent noise. Document and ledger agree; only the rounding direction can differ.
- The preview of the last return can show a total that differs by 1 cent from what is posted.

## UI/UX impact

No layout or text changed. POS and the invoice form show the same VAT as the posted document.

## CoreGuard impact (required)

- Checks that watch this area: CG-A01, CG-A02, CG-T01, CG-T02; guard G01.
- Tests first: the new VAT tests and the first return tests failed before the code changed. The return test was then widened to a second amount, which was not run against the old code.
- No check, guard, golden key or ratchet value changed. CoreGuard stays 2.6.0.

## Mutation report

First full run of the weekly workflow (run 47102282546, code of v2.45.0, report files attached to the run). Report only.

| Package | Score | Found | Not found | Without a test |
|---|---|---|---|---|
| ledger-core | 62.54 % | 354 | 158 | 54 |
| accounting engine | 65.00 % | 767 | 218 | 195 |
| checks (wording and sorting of findings, not SQL) | 45.79 % | 185 | 212 | 7 |

Weakest: `ledger-core/src/stock.ts` 0 % (tested only through the app, not in its own package), `document-posting.ts` 56.71 %, CG-L14 13.33 %, CG-L09 14.29 %.
This is the first of 4 weeks; after that the owner can set `mutationScore`.

## Evidence

- Failing first: 2 VAT tests and 2 return tests. Now accounting 328 and agent-bridge 167 passed, the 4 return tests pass.
- The failing P01 case of the CI (seed 20261203, path 145) and the runs after it pass. All 200 runs of P01 did not finish on this computer within 20 minutes; CI runs them.
- Golden replay 12 of 12 and the ledger writer snapshots 9 of 9 passed. Web, auth and accounting type checks are clean.
- The full lab and the pilot were not repeated locally after this fix; CI runs both before an image is published.
- New: `COREGUARD_PROPERTY_PATH` repeats exactly the failing run that CI prints.
- Gate and CI of this commit: see the next CoreGuard record.
