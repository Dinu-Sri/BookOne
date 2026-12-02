# CHG-20261202-coreguard-step-3 — CoreGuard Step 3: Sentinel checks and CLI

Status: implementing. Pushed directly to master (owner decision 2026-12-02). Open "Done when" item: the findings report on a copy of the staging database.

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-02 (check code started 2026-11-28).
- Product version and base: 2.36.1 → **2.37.0** (minor); base `b338855`; committed directly to master, no PR (owner decision 2026-12-02).
- QA repository revision and companion change: none. BR-6 (due before Step 2, guide §6.11) was not found in bookone-qa on 2026-12-02 and is still open.
- Before/after with an example: before, a bill whose balance was changed to LKR 450.00 while the ledger still says LKR 500.00 went unnoticed. After, `pnpm coreguard:sentinel` reports CG-A02, difference LKR 50.00.
- Must remain correct: no posting code, guard or migration changed. The backup validator keeps the same document types and statuses; only where they are defined moved.
- Accounting, stock, tenant and customer-data effects: none. Checks run in READ ONLY transactions; the CLI records nothing.
- Migrations: none.
- Dependencies: `@bookone/db` now depends on the workspace package `@bookone/coreguard` (constants only). The `pnpm-lock.yaml` entry was added by hand, because offline pnpm could not resolve the `xlsx` tarball; CI's frozen install confirmed it on `4c41ae0`. `docker/Dockerfile.worker` (unused) copies the new manifest.
- Codebase Memory MCP: not available in this session; discovery used grep.

## Guide Step 3 — what was done

| Guide item | Done |
| --- | --- |
| 18 checks, `types`, `registry`, `live.ts`, `manifest.ts`, `money.ts`, `version.ts` | Done. |
| Detector test per check | `packages/coreguard/test/detectors/` (18 files, 49 cases). Each case has its own clean company posted through the guards, plants one defect and expects exactly that finding; a second company must stay clean. CG-L01 has the `'DEBIT'` and `NaN` detectors. |
| `run-tenant.ts` | Done, tested in `run-tenant.postgres.test.ts`. |
| `constants.ts` shared with `remap.ts` | Done. |
| `allowlist.ts` moved, old path re-exports | Done. |
| `ratchet.json`, `ruleset.lock.json`, `pnpm coreguard:lock` | Done; `registry.test.ts` fails when either is out of date. `ledgerWriterFiles` is **11**, the real count under CI-6, not the guide's example 7. |
| `pnpm coreguard:sentinel` | Done. Exit 0 = no findings, 1 = findings, 2 = a check could not run. |

Addition: `pnpm coreguard:pilot` runs the Sentinel on its freshly seeded companies and fails on any finding.

## Defects the tests found in the unfinished Step 3 code (fixed in the checks, never in the tests)

- CG-A03 accepted a total with the freight, duty and other charges left out.
- CG-I02 skipped products with no FIFO lots at all.
- CG-L14 passed silently when `coreguard.migration_runs` was empty; it now judges every row.
- CG-P01 counted a replica-only trigger as enabled and ignored which table a trigger is on.
- CG-A01 warned about the reversal of a voided invoice.
- `recordRun` encoded the findings twice, so recording would have failed.
- Pilot fixture: commerce stock had no movements (CG-I01). The fixture now inserts opening movements.

## Interpretations for the owner to confirm

- CG-A01: AR without a document is reported as a separate warning, but it is also still part of the critical comparison.
- CG-L14 cannot judge rows written before migration 062 was first recorded as applied, because they have no seal.

## Product gaps seen in the code (reported, not fixed in this PR)

Read from the writers, not yet confirmed by a run on real data:
- `inventory.ts`: adjustments and opening stock change stock at a location, but the movement has no location → CG-I01.
- `documents.ts`: invoices and bills are posted without `posted_at`, so they are not counted as posted → CG-A01/A02.

## Step 3 "Done when"

| Item | Status |
| --- | --- |
| `registry.test.ts` and all detectors pass | Done locally on PostgreSQL 16 and in CI (124/124). |
| CLI on a freshly seeded pilot database: 0 findings | Done locally (real schema from push-additive + init-db). |
| CLI on a copy of staging: findings report attached | **Not done.** Needs the owner's access to staging. |

## Checks executed

Throwaway container `postgres:16-alpine`, Windows 11.

- Red: with every check's SQL forced to return no rows, 46 of 49 detector cases failed. The 3 that passed expect no finding. With the code as found, 7 of 49 failed (the defects above).
- `@bookone/coreguard`: 124/124 (includes the 55 Step 2 cases).
- `pnpm coreguard:pilot` locally: Sentinel step 0 findings, then **failed**: `coreguard-custom-bank-postgres` and `coreguard-bank-recon-postgres` time out at the default 5 s. They also time out with the committed `seed.ts` and `allowlist.ts`, and pass with `--testTimeout=60000` (13/13, twice). Commerce tests 78/78, run separately. Browser lane not run.
- `pnpm typecheck` 10/10, `pnpm lint` 5/5 and the web production build (`pnpm --dir apps/web build`) pass.
- `pnpm test` **failed**: two `@bookone/auth` source-scan tests (`no-browser-popups`, `ui-02-lint`) timed out at 5 s under load, and turbo then stopped the `@bookone/coreguard` run. Rerun alone: 7/7. All of `@bookone/auth` with `--testTimeout=60000`: 252 passed, 5 skipped (no database). The five other packages with tests passed, some from turbo's cache. `@bookone/db` rerun without the cache: 5/5.
- CI on `4c41ae0` (master): Production Check run 46832232256 and Docker web image run 46832237617 passed, including `pnpm test`, the pilot (Sentinel 0 findings) and its Playwright lane. The image was published as `latest` and `sha-4c41ae0`; no redeploy was triggered (no webhook secret).
- Not run: staging.

## CoreGuard impact (required when the diff touches the financial surface)
- Financial surface files touched: `packages/coreguard/**`, `packages/db/src/archive/remap.ts`, `scripts/coreguard/**`.
- Behaviour before → after: see the LKR 500.00 / 450.00 example above.
- Guards/checks that cover this: the 18 checks and their detectors; G01–G07, G09 unchanged.
- Guards/checks added: CG-L01, L02, L03, L05, L10, L14, S01, S03, A01, A02, I01, I02, P01, P02 (critical); L04, L08, A03 (high); L07 (warning); all revision 1.
- Golden events: none. Properties: none.
- Red evidence: above. Part of the check code was written on 28 Nov before its detectors, so the red run was done by disabling the checks.
- Green evidence: local and CI runs above; no certificate yet (Step 6).
- Waivers used: none.
- CoreGuard version: 2.0.0 → 2.0.0 (fixed by the guide for Step 3).

## UI/UX impact

Not applicable: no screen changes.
