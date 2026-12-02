# CHG-20261202-coreguard-steps-4-5 — CoreGuard worker container and Health check screen

Status: implemented, CI passed. Pushed directly to master (owner decision 2026-12-02). Running on staging since 2026-12-02 19:41. Open "Done when" items are in the table below.

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-02. Owner instruction: "start next step 4 and 5 together and finish them."
- Product version and base: 2.37.3 → **2.38.0** (minor); base `de45835`.
- QA repository revision and companion change: `bookone-qa` `a319fb2` read for the UX references; **no companion change**. The guide asks for a browser journey in `bookone-qa`; that repository is outside the owner's push authorization. The journey is in this repository instead: `apps/web/e2e/coreguard-health.spec.ts`.
- Before/after with an example: before, someone had to run the Sentinel by hand. After, stock on hand changed from 2 to 5 without a movement shows as "Books disagree" on the Health check screen; measured locally 11 seconds after clicking **Run full check now**.
- Must remain correct: no posting code, guard or check changed. The worker reads the books through a read-only login and writes only to the `coreguard` schema. The screen never resolves or deletes a finding.
- Migration: `068_coreguard_housekeeping.sql` (additive, idempotent). Numbered after the guide's reserved 064–067. It adds two functions because the writer login has no DELETE right and worker code must not write findings itself.
- Dependencies: new workspace package `@bookone/coreguard-worker`; `@bookone/web` now depends on `@bookone/coreguard`. No new third-party package. Lockfile entries were added by hand and accepted by a frozen offline install.
- Deployment: new image `ghcr.io/dinu-sri/bookone-coreguard` and a `coreguard` service in both compose files. Waiver files are copied into the web image.
- Codebase Memory MCP: not available in this session; discovery used grep.

## Owner actions before this works on staging (done 2026-12-02)

1. Run `scripts/coreguard/create-db-logins.sql` (B4): monitor, writer and lab logins.
2. Set `COREGUARD_DATABASE_URL`, `COREGUARD_WRITER_DATABASE_URL` and `COREGUARD_LAB_DATABASE_URL` in Portainer.
3. Update the stack with Re-pull.

`bookone-coreguard:latest` can be pulled without a login (checked 2026-12-02 after the first publish).

Without the logins the `coreguard` container stops with a clear message and restarts in a loop. The web container does not depend on it.

## Step 4 — decisions

| Topic | Decision |
| --- | --- |
| Worker id | Fixed (`coreguard`), so a restart does not leave an old heartbeat. A job left running by an earlier boot runs again. |
| Boot | Waits up to 5 minutes for this version's migrations, so a deploy does not report missing guards. |
| Watermark | The database clock before the checks, minus 1 minute. A posting that commits during a check is seen by the next one. |
| CG-P05, CG-RUNTIME-ERROR | Recorded through `record_check_result()` by the freshness job, not in the registry: the guide adds CG-P05 as a registry check in Step 11. |
| Email | Off unless `COREGUARD_NOTIFY_EMAILS` and `RESEND_API_KEY` are set. Compose sets the first from `PLATFORM_ADMIN_EMAIL` (guide §6.9). An email has company names and counts only. |
| Lab runner, certificate import | Step 6. Lab requests stay unpicked until then. |
| Image size | 1.28 GB locally, because pnpm also installs the root manifest's packages. The worker uses about 47 MB of memory. |

## Step 5 — decisions

- "Not checked" means no complete check without errors in 26 hours. A known disagreement stays red when a check is late or fails.
- A waiver must name the check, have a reason, an owner with a date, and run at most 90 days. Invalid files are not offered.
- **Not shown, because the data does not exist yet:** golden replay results ("not run yet"), certificate details (Step 6) and the gate result on the last 20 PRs (Step 6).
- **Different from §6.7:** the history on the finding page shows each check's outcome and number of findings. The Appendix A tables do not keep the difference per run. Expected and actual amounts are in the finding's message, not in separate fields.
- Refusals count only those the web app logs (`ops_request_logs`).

## "Done when"

| Step | Item | Status |
| --- | --- | --- |
| 4 | Staging: runs, beats every 30 s, sweeps within 26 h, survives restarts | **Partly.** Staging: healthy, signs of life 4 and 20 seconds old when read, first full check at start. Not yet seen: the daily check (next 2026-12-03 01:30) and a restart. Locally in the real container: beats, full sweep of 2 companies, container restart and PostgreSQL restart survived. |
| 4 | Refuses a lab URL with a monitor login; lab login gets `permission denied` on the main database | Done locally, tested. |
| 4 | Findings written only through `record_check_result()` | Done, source-scan test. Exceptions by design: the housekeeping functions, and the screen's acknowledge and waiver columns. |
| 4 | Test A5 | Done (`apps/coreguard/test/worker.postgres.test.ts`). |
| 5 | Super admin sees live data on staging | Done 2026-12-02: 7 of 7 companies, all guards in place, lab database ready. |
| 5 | Non-admin is redirected (test) | Done, browser test on all three pages. |
| 5 | Requested run shows its result within 2 minutes | 11 seconds locally with 2 small companies. Staging: under 30 seconds with 7 companies, 2026-12-02 20:05. |
| 5 | UI checklist in the CHG | Below. |
| 5 | Browser journey in `bookone-qa` | **Not done** (see above). |

## Staging result (2026-12-02)

- Web and worker both run v2.38.0 (`009cc7e`). Worker log: "The lab login cannot reach the main database." Email is off, so two alerts were not sent.
- The owner created the logins and set the URLs. The first update did not carry the URLs; the worker stopped with its clear message, as designed, until the second update.
- Full check, twice with the same result: 5 companies OK, 2 with **10 critical CG-I01 findings** (6 and 4).
- Cause, read from the rows: 5 opening-stock movements of 2026-11-26 have no location. Each gives 2 findings, one at the location and one at "no location". Product totals agree. Example: opening 200 without location and 40 transferred out; on hand at the location 160, movements there -40, at no location 200.
- This is the defect fixed in v2.37.1 (CHG-20261202-stock-document-gaps). No later movement of these products is affected. The old rows are **not repaired**: that needs the owner's decision. No staging books were changed.

## Checks executed

Throwaway container `postgres:16-alpine`, Windows 11. Final code unless noted.

- `@bookone/coreguard` 137/137, `@bookone/coreguard-worker` 22/22, `@bookone/auth` 282/282 (with the database, `--testTimeout=60000`).
- Run before the last small edits (Playwright pattern, ruleset lock, browser spec): `@bookone/accounting` 320/320, `@bookone/db` 5/5, `@bookone/agent-bridge` 167/167, browser fixtures 40/40.
- `pnpm coreguard:pilot` with the browser lane, on a freshly created database: PASS. Sentinel 0 findings, browser 8/8, including the two Health check journeys.
- Failed on the way, all resolved or known:
  - Two source-scan tests refused my first change to the Playwright pattern. I changed the config, not the tests.
  - The ruleset lock was out of date after exporting the guard manifest; regenerated.
  - Pilot on a reused scratch database: two commerce specs failed; they passed on a fresh database. Likely cause, not proven: pilot companies left over from earlier seeds.
  - In the same run, the Health check spec signed in too often (login timed out; a sign-in rate limit is likely) and its audit rows blocked the pilot cleanup. Both fixed in the spec.
  - Once, `coreguard-bank-recon-postgres` missed the 5 s limit by 13 ms (known local timeout).
- `pnpm lint` and `pnpm typecheck` **fail locally** on 7 known errors in generated `.next/types`; no error in source files.
- Both images: `docker/Dockerfile.coreguard` builds and runs; for `docker/Dockerfile.web` only the `deps` stage was built, after adding the waiver copy.
- Worker container on real logins made like `create-db-logins.sql` (non-superuser, read-only monitor): full sweep, container restart, PostgreSQL restart, healthcheck, and both refusals (missing URL, shared lab login).
- CI on `009cc7e` (master): Production Check run 46884089223 and Docker web image run 46884089463 passed, including the worker tests, the pilot and both image builds.

## UI/UX impact and existing-design compatibility

- Reused: `.ux-*` kit, `.cr-*` classes, `Badge`, `Button`, `SearchField`, `SelectField`, `TextAreaField`, `askConfirm`, `withFormPending`, `pushStatusToast`. Added to `globals.css`: `.cg-amount`, `.cg-table`, `.cg-aside-head`.
- External QA: commit `a319fb28abc003f618e64966a5f626f6f51cec72`, `ux/workbook.json` SHA256 `c6fb86e2473c7e981051a7e36382841fc1f9bb89515017dc13bb34ee038ae74b`. Rules UX-001, 002, 005, 011, 013, 014, 021, 022, 029, 030; cases UXW-001, 004, 013, 018, 039. WB cases: none found to apply (no business workflow changes). These cases were not run by QA.
- Direct screens: the three Health check pages. Shared consumers changed: `platform-labels.ts` (three new audit words). No shared component changed.
- Sizes checked with screenshots on synthetic data: 1920×860, 1366×768, 768×1024; no sideways scroll. First pass at 768 cut off table columns and pushed the status below the tables; both fixed and rechecked.
- Not checked: screen reader, full keyboard pass, zoom, more than 10 companies on screen (search and paging).
- Revert: remove the pages' content; the data stays.

Rule book checklist:

- [x] Purpose sentence and exactly one primary action per view
- [x] No jargon, ids or enums on the main surface; technical detail folded. Exceptions: finding messages keep shortened record ids (guide §6.7 wants record ids, not names), and guard codes follow the name
- [x] Sentence case; no uppercase labels
- [x] Only applicable actions shown; long text folded
- [x] Status words plus Badge tone; one counting unit across screens
- [x] Sums as a statement; money with 2 decimals
- [x] Empty, finished and error states say what to do next
- [x] Nothing posted, published or approved without a person
- [x] No browser pop-ups
- [x] Checked at 1920, 1366×768 and 768×1024 (overview screens may scroll)
- [x] Registry controls only; test ids: `cg-overall`, `cg-worker`, `cg-company-status` are new

## CoreGuard impact (required when the diff touches the financial surface)

- Financial surface files touched: `packages/coreguard/**`, `packages/db/migrations/068_coreguard_housekeeping.sql`. Not in the surface list but relevant: `apps/coreguard/**`.
- Behaviour before → after: see the stock example above. A bill balance changed from LKR 500.00 to LKR 450.00 turns the company red, stays red when acknowledged, and resolves only after a clean recheck (test A5).
- Guards/checks that cover this: the 18 checks and G01–G07, G09, all unchanged.
- Guards/checks added or changed: none. CG-P01's list of expected database objects has two more functions. CG-P05 and CG-RUNTIME-ERROR (high) are recorded by the worker.
- Golden events: none; expected values unchanged. Properties: none.
- Red evidence: the worker's code was written before its tests, so there is no red run for it. The tests then found a real defect: the incremental sweep failed for every never-checked company, because a `-infinity` watermark was turned into a JavaScript date. Fixed in the worker; the same cast in the period check was rounding to milliseconds.
- Green evidence: above. No certificate yet (Step 6).
- Waivers used: none.
- CoreGuard version: 2.0.0 → 2.1.0.
