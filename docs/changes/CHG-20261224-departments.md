# CHG-20261224-departments — Departments, first release (DP1)

Status: done, v2.99.0, migration 115.

- Author/agent and date: Claude (Opus 5.6), 2026-12-24. Owner: "once pushed, start departments". Roadmap items 14 and 19 (a).
- Design: docs/DEPARTMENTS_DESIGN.md; section 12 says what differs.
- Product version: 2.98.0 → 2.99.0, base fc5b193. Migration 115. CoreGuard 2.42.0 → 2.43.0 (83 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What changed

- **Company → Departments**: List (one level of sub-departments, archive and restore, a first list from Fixed assets), Settings (off, optional, ask when empty, always needed), Usual departments (of a location or person), Accounts (that always need one). Off until a company turns it on.
- **A Department field** on sales and purchase documents, in Simple Entry, and on each income or expense line of a journal entry. Shown only while departments are on.
- **Brand and location on the ledger**: each new income and expense line carries them from its entry, with departments off too. Reports by brand, location and department (DP2) read them. Posted lines are not changed.
- **Fixed:** approving a purchase bill posted it without its brand and location. An invoice made from several orders did not pass them on.
- **Fixed:** the dashboard of a person limited to some shops filtered single ledger lines; it now filters whole entries, so money and income agree.
- New permissions `company.departments.read` and `company.departments.write` (Owner, Admin).

## CoreGuard impact

- Rules and tests were written first. Guard **G32**, checks **CG-D02** (warning) and **CG-D03** (high): docs/coreguard/CHANGELOG.md 2.43.0.
- Posting: `packages/ledger-core/src/tags.ts` is the one place that fills brand, location and department. No amount, account or side changes. The snapshot of every ledger writer changed only in `location`: on income and expense lines, and on the entry of an approved purchase bill (the fix above).
- `departmentRule` stops an entry only where a person enters it. It is not part of the operation key's hash.
- Backup format: `departments` and `department_settings` are saved and restored. A new test compares the saved tables with the restored ones.
- AgentBridge and the Commerce API: no new field yet (DP3).

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- `ScreenTabs`, `PagedTable` (10 rows), registry `SelectField` and `TextField`; one primary button per card; writes run under `withFormPending`; archiving asks first.
- Shared consumers: `BrandLocationFields` (invoice, quotation, order, return and purchase forms), `bookone-shell.tsx` (hands the choices to the forms), `journal-entry-form.tsx`, `simple-entry-screen.tsx`. With departments off they are unchanged.
- Layout checked at 1920, 1366 and 768 px. Found and fixed: at 768 px a journal line was squeezed until its account could not be read; the spec now measures the width of the fields too.

## Tests and checks run

- CoreGuard: the full suite in two halves, every test passing. `CG-F04` could not connect to the overloaded test database at first, and passed when run again.
- New: `departments-g32.postgres.test.ts` (10), `CG-D02.test.ts` and `CG-D03.test.ts` (7), `ledger-core/test/tags.test.ts` (9), a posting test with a reversal in `post.postgres.test.ts`, two backup tests.
- Pilot, by stage: ledger-core (33) and commerce (191) pass. In the auth stage every test passes except as follows. The computer was fully used by another program, so several tests ran past their 60 second limit and passed when run again; "assigning unassigned stock to a location" passed here only with a longer limit (it loads the whole app first). CI runs it at the normal limit.
- Browser, on a production build: `coreguard-departments` passes. It is in the CI browser job. The other browser specs were not run here; CI runs them.
- Accounting (415) and auth unit tests pass; type checks of every package; production build of the web app.
- Lab: a fresh database with every migration run twice (the second time on the owner login), the 12 golden companies and their restores pass. Guards, flows and detectors are in the full suite above.

## Deviations and what is left

- One department per document; per document line waits for DP2 (design section 12, item 8).
- The till, cashbook, reconciliation, statement import and documents made from another one never stop for a department. CG-D02 lists entries without one.
- **Found, not fixed here:** on a real installation the schema push creates the tables before the migrations run, so `CHECK` rules written inside `CREATE TABLE IF NOT EXISTS` are never made. Migration 115 adds its own by name. Missing today on real installations: rules of `cheques`, `stocktake_lines`, `stocktake_baselines`, `stocktake_count_attempts`, `stocktake_write_downs`, `party_advances`, `party_advance_allocations`, `opening_balance_runs`, `rental_kit_components` and part of `stocktake_sessions` (migrations 027, 049, 074 to 076). The app checks these values itself; the database rule behind it is missing. Existing rows must be checked before the rules are added: roadmap item 21.
- **First CI run failed, tests corrected:** it ran at 00:00 to 05:30 Sri Lanka time, when opening stock takes the Sri Lankan day and the tests dated later documents by the UTC day, one day earlier. `coreguard-ledger-writers` and `coreguard-stock-documents` now use the Sri Lankan day. No expected amount was changed. The app has the same mix of days in its defaults, from before this release: roadmap item 22.
- Not yet: reports by department, brand and location (DP2); moving amounts between departments, imports and the APIs (DP3).
