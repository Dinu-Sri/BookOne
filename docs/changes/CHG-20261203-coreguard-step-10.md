# CHG-20261203-coreguard-step-10 — Property and mutation tests

Status: implemented. Pushed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-03. Owner instruction: "lets finish rest of the remaining steps all at once" (2026-12-03).
- Product version and base: 2.44.0 → 2.45.0 (with Step 9); base `6077a48`.
- QA repository: no rule or case changed.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What

- `packages/coreguard/src/golden/oracle.ts`: an independent model in integer cents. It imports nothing from BookOne.
- `packages/auth/test/coreguard-properties-postgres.test.ts`: properties P01 to P13. Random commands go through the real actions and through the model. Each run is one transaction that is rolled back.
- `pnpm coreguard:properties`: 200 runs per property, fixed seed. The image workflow runs it in 7 parallel jobs; no image is published without them. The lab lists `properties` as run elsewhere, like the browser lane.
- `.github/workflows/coreguard-mutation.yml`: StrykerJS every week on ledger-core, the accounting engine and the checks. Report only.

## Faults found and fixed

| Property | Fault | Now |
|---|---|---|
| P06 | A purchase with several discounted lines: the shares of the lines were rounded one by one, so the supplier balance in the ledger was 1 cent less than the bill | The rest goes to the largest share, at most 1 cent per line |
| P06 | A sales invoice with quantities of 3 decimals: the document added unrounded lines, the journal rounded lines. They could differ by 1 cent | The document rounds each line first, as printed |

Documents posted before this version are not changed. CG-A checks find a difference if there is one.

## Differences from the guide

- The guide asks for 2,000 runs each night in the staging container. The owner decided that the lab runs on GitHub only, so there are no nightly runs. `COREGUARD_PROPERTY_RUNS` and `COREGUARD_PROPERTY_SEED` make them possible by hand; a failure prints its seed.
- CG-L13 (hash chain) is not in the property runs, because the app's login may not read the chain. The golden replay runs it.
- Stryker changes TypeScript, not SQL. For the checks it can only test the part that words a finding; the detectors test the SQL.
- Lots bought in one database transaction have the same time, so FIFO order between them is not fixed. This can happen for two lines of one product in one document. The property test gives each lot its own time. **Not changed in the product.**

## First mutation report (2026-12-03)

Accounting engine: 1,180 mutants, 767 found, 218 not found, 195 without a test.

| File | Score |
|---|---|
| document-posting.ts | 56.71 % |
| journal-generator.ts | 65.43 % |
| posting.ts | 72.00 % |
| purchase-vat.ts | 87.16 % |
| sales-vat.ts | 85.71 % |
| **All** | **65.00 %** |

This counts the package's own unit tests only; the pilot, golden and property tests are not in it. ledger-core and the checks need the GitHub workflow: results see the next record. `mutationScore` in the ratchet stays empty for 4 weeks.

## UI/UX impact

None: no screen, text or layout changed. A document with 3-decimal quantities can show a total that differs by 1 cent from before.

## CoreGuard impact (required)

- Rules first: P06 failed before each of the two fixes. The first has its own regression test (`coreguard-golden-faults.test.ts`), written together with the fix; the property run before it is the failing evidence.
- The model and the property tests were written together, so most properties did not fail first.
- Checks that watch this area: CG-A01, CG-A02 (documents against the ledger) and CG-L01; guard G01.
- No check, guard or golden key changed. CoreGuard 2.6.0. Ratchet: P01 to P13, 200 runs.

## Evidence

- All 10 property tests (P01 to P13) pass on the restricted login with 40 runs each (local). 200 runs each: in CI.
Package tests: ledger-core 23, accounting 326, db 5, worker 30, agent-bridge 166 of 167, coreguard 263 of 264, auth all but 7. The failures were: the image workflow had other `needs` than the publication tests expect (workflow corrected), the ratchet test still expected empty lists (test now derives them), and one real regression: an advance applied without a date moved to today (old default restored, writer snapshots unchanged). The failing files were run again and pass; the full package run was not repeated.
- Lab (local): migrate, guards 50, flows 32, detectors 104, pilot and the golden replay 12 passed, exit 0.
- Pilot with the browser lane on the restricted login: 0 Sentinel findings, browser 10 of 10. A run before it stopped because two test set-ups took longer than 10 seconds on this computer; their limit is now 120 seconds.
- Gate and CI of this commit: see the next CoreGuard record.
