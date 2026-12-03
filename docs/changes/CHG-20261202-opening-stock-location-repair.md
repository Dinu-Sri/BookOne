# CHG-20261202-opening-stock-location-repair — old opening stock gets its location

Status: implemented. CI passed on `924dce1` (Production Check 46908386437, Docker web image 46908386319). Staging recheck not done. Pushed directly to master. Version: 2.38.1.

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-02. Owner decision: "yes prepare the repair and ship it", after the staging check found 10 CG-I01 findings.
- Product version and base: 2.38.0 → **2.38.1** (patch); base `65e041b`.
- Versioning slip: commit `25baac0` is titled v2.38.1 but left `VERSION` at 2.38.0, because `pnpm version:bump -- patch` failed and the failure was missed (pnpm passes the `--` to the script). The next commit sets `VERSION` to 2.38.1. An image built from `25baac0` shows `v2.38.0 · 25baac0`. The documented command is not fixed here; use `node scripts/bump-version.mjs patch`.
- QA repository revision and companion change: none (no rule changes; data repair).
- Before/after with an example: before, opening 200 has no location, 40 were transferred out, on hand there is 160 and movements there are -40. After one added transfer of 200 (no location → the location), movements there are 160.
- Must remain correct: quantity on hand, lots, journals, amounts. No row is changed or deleted.
- Migration: `069_repair_opening_stock_location.sql` (a data repair; runs on every start, adds nothing the second time).
- Conditions, all required: exactly two differences for the product, +q at one location and -q at no location; q equals its opening movements without a location; those were made before 2026-12-03 (a later defect stays visible); the month is not locked. Anything else is left for the Sentinel.
- The movement carries the date and user of the original opening; the audit row says it is a system repair.
- It runs for every company in the database, not only the two on staging.
- Revert: remove the file; the added movements (memo "Repair: opening stock given its location") stay and are correct.

## Checks executed (throwaway `postgres:16-alpine`, Windows 11)

- `packages/coreguard/test/repair-opening-location.postgres.test.ts`, 7 cases. Without the migration: the 2 repair cases fail. With it: 7/7. The other 5 check that it leaves books alone, so they pass either way.
- Real schema: `push-additive`, then `init-db` twice: 069 applied both times, no failure.
- `@bookone/coreguard` 144/144.

## UI/UX impact

Not applicable: no screen changes.

## CoreGuard impact (required when the diff touches the financial surface)

- Financial surface files touched: `packages/db/migrations/**`, `packages/coreguard/test/**`.
- Guards/checks that cover this: CG-I01 (finds the defect and confirms the repair), CG-I02, G05 and G06 on the added movement. None changed or added.
- Golden events: none. Tolerances: none. Waivers used: none. Maintenance bypass: not used.
- Red and green evidence: above.
- CoreGuard version: 2.1.0 (unchanged).
