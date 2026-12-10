# CHG-20261210-fixed-assets — Fixed assets module, phase A: register, depreciation, disposals (roadmap item 4)

Status: implemented; database tests and the GC-003 golden replay run locally on Postgres 16; screens to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instruction: "can we do everything upto asset module stage at once including the fix for the stock levels valuation too" (2026-12-10).
- Product version: 2.52.0 → 2.53.0; base c60ddf0. CoreGuard 2.12.0 → 2.13.0 (guard G17, checks CG-F01 to CG-F06).
- Design: [ASSETS_MODULE_DESIGN.md](../ASSETS_MODULE_DESIGN.md) phase A. Owner decision from section 12 taken as the GC-003 default: depreciation starts the month after purchase (a company can choose the month of purchase). Golden GC-003 events E02, E08b, E14, E19.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Area | Now |
|---|---|
| Module | New switchable module **Fixed assets** (`modules.assets`), off for every plan and existing company until support turns it on (Control room → Modules). Permission `assets.register` (read/write); the Accountant job template gets it |
| Categories (`/assets/categories`) | Name, kind, straight line / reducing balance / not depreciated, life in months, yearly rate, cost, accumulated depreciation, expense and gain-or-loss accounts (type checked). A category with assets keeps its cost and accumulated accounts. Company rules: depreciation start (month after purchase, default; or month of purchase) and tag prefix |
| Register (`/assets`) | In use / Disposed / All tabs; tag, name, category, bought, units, cost, depreciation, book value, status; side panel with totals. **Bought, not yet in the register**: posted purchases with a debit on a category cost account and what is not yet added |
| Add from a purchase (`/assets/new?tx=…`) | Category, name, units, cost (≤ what is left on that entry), residual, life, serial. Nothing is posted (the purchase already is) |
| Owned before BookOne (`/assets/new?opening=1`) | Cost, bought on, depreciation to date and the month it covers; **in the opening balances** registers only, otherwise posts Dr cost / Cr accumulated / Cr equity (3000 first) |
| Depreciation (`/assets/depreciation?month=`) | Preview per asset, then one entry for the month dated its last day, Dr expense / Cr accumulated grouped by account. Months in order (an earlier due month is named), once per asset and month |
| Asset (`/assets/[id]`) | Posted months and the next 12 to come with book value; disposals with gain or loss; **Dispose** (write-off, sale with proceeds and paid-into account, scrap, loss, donation; part of the units); details (name, serial, note); remove only an asset added by mistake (no history, not an opening entry) |
| Month close | Refused while depreciation for that month is due: "Run depreciation for 2026-05 in Fixed assets first; then close 2026-05." |
| Undo | Reversing a depreciation entry, a disposal, an opening asset entry or a purchase that has assets is refused with a plain message (`assetReversalProblem`) |
| AgentBridge | Read tool `list_assets` (base `read` capability, optional status): tag, name, category, dates, units, cost, accumulated depreciation and book value in cents. No tool adds, depreciates or disposes |
| ERP docs | New `accounting/fixed-assets.mdx`; `developers/agentbridge.mdx` and `docs/AGENT_BRIDGE.md` sections |
| Navigation | Accounting → **Fixed assets** (hidden when the module is off), with a menu hint |

Not in phase A (design phases B to F): locations, custodians, tags/QR labels, verification rounds, maintenance, licences, CSV import, separate asset reports beyond the register and the per-asset schedule, revaluation and the tax book.

## v2.52.0 fix in this release

The v2.52.0 commit (c60ddf0) left out `packages/db/src/schema/withholding.ts`, which `schema/index.ts` exports, so its CI (Production Check and Docker web image) failed and no v2.52.0 image was published. The file is in this release, so v2.53.0 is the first image with withholding tax.

Production starts run the Drizzle schema push before the SQL migrations. The push created `withholding_deductions` from the Drizzle schema, so the `CREATE TABLE IF NOT EXISTS` in 077 was skipped and its two CHECK constraints (`withholding_amounts_ck`, `withholding_dates_ck`) never reached databases started that way. 077 now adds them when they are missing. New database test "adds its checks when the schema push made the table first, as production starts do" (failed first: 2 failures). The asset tables are SQL-only (`drizzle.config.ts` excludes `assets` and `asset_*`), so their checks and guard always come with the tables.

## Effect on existing data

Additive migration `078_fixed_assets.sql`: six new tables (`asset_settings`, `asset_categories`, `assets`, `asset_depreciation_runs`, `asset_depreciation_lines`, `asset_disposals`) with row-level security. The module is off everywhere, so no existing screen or posting changes until it is turned on. Purchases already posted to an asset account appear under "Bought, not yet in the register" once categories exist.

## UI/UX impact

Registry controls only (SelectField, DateField, TextField, AmountField, Button, Badge, FormBackLink); every write uses `withFormPending`; depreciation, disposal and removal confirm with `askConfirm`. Calm-screen `.ux-*` kit (`ux-page`, `ux-head`, `ux-split`, `ux-card`, `ux-tabs`, `ux-guide`, `ux-statement`); new `.asset-*` classes mirror `.wht-*`.

- [x] Purpose sentence and one primary action per view (Run depreciation, Add to the register, Post depreciation, Record the disposal, Save category)
- [x] No codes or enums on the main surface (In use, Disposed, Straight line, Written off…)
- [x] Sentence case; money with 2 decimals; amounts right-aligned in tables
- [x] Only applicable actions (write screens need the module on and a writing job; dispose only for an asset in use; remove only without history)
- [x] Empty and error states say what to do next (no categories → add one; earlier month due → link to it)
- [x] Nothing posted by an assistant
- [ ] Checked at 1920, 1366×768 and tablet with the layout check: on staging after the image is published (the local database has no auth tables or company)

Shared consumers: `createReversingEntry` and `closeMonth` gain asset checks that are silent for companies without assets; `postOperation` gains the kinds `asset_opening`, `asset_depreciation`, `asset_disposal`.

## CoreGuard impact (required)

- **G17** (migration 078; triggers `cg_g17_assets`, `cg_g17_asset_runs`, `cg_g17_asset_lines`, `cg_g17_asset_disposals`; functions `trg_g17_assets`, `trg_g17_asset_history`): runs, lines and disposals never changed or deleted; depreciation only from the first month, after the opening depreciation, while the asset is in use, once a month (`asset_depreciation_once`); no more units leave than it has; once it has history its money facts never change and it is not deleted (nor an asset with an opening entry); disposed only when no units are left, and for good. Manifest, ratchet, registry test, error map, labels, `KNOWN_ERRORS.md`, `IMPLEMENTATION_GUIDE.md` updated.
- **CG-F01** (critical) register cost = each cost account; **CG-F02** (critical) register accumulated depreciation = each accumulated account; **CG-F03** (high) depreciation after disposal, beyond life or below residual; **CG-F04** (high) a closed month without an active asset's depreciation; **CG-F05** (high) asset whose purchase or opening entry was undone, or more added from one entry than it capitalised; **CG-F06** (high) disposed asset with value left, or a disposal entry that does not take the cost off or was reversed. Eleven detector cases (`asset-fixture.ts`, `CG-F01…F06.test.ts`).
- Unchanged checks that now see these entries: CG-L01/L02 (balanced, posted through ledger-core), G05 (closed periods), CG-L13 (operation keys).
- Financial surface: `apps/web/src/lib/{withholding-db,assets,assets-db}.ts`, `apps/web/src/app/actions/{withholding,assets}.ts` (71 entries; the withholding files were missing from v2.52.0). Ruleset lock regenerated.
- Tests first: `assets.test.ts` (14 pure tests incl. GC-003 amounts and a 200-run property: straight line always ends at cost − residual to the cent; failed first: module missing); `assets-g17.postgres.test.ts` (8, failed first: migration missing; one then failed on a NULL comparison, fixed in the CHECK); registry and error-map tests (failed first on G17/CG-F); `asset-tools.test.ts` (failed first: tool missing). The six checks were written before their detector tests; to make up for it each detector test was mutation-checked (breaking the shared register query made three of them fail, then restored).
- Golden: GC-003 E02, E08b, E14, E19 no longer wait for a module (`requiresModule` removed; answer key unchanged). Driver: module on, category per cost account from the key's chart, `asset_purchase` (cash purchase to 1500, then add chairs 200 units and tables 24 units), `asset_write_off` (3 chairs), `depreciation` (May, June). The pilot clean-up deletes the withholding and asset tables before business documents (the replay's exit 1 after v2.52.0 was this FK).

## Evidence

- GC-003 golden replay on a fresh Postgres 16 database (schema push, then init-db with 077/078): 25 passed, 0 gaps, 1 waiting (was 21 passed / 5 waiting); exit 0.
- `assets.test.ts` 14/14; `assets-g17.postgres.test.ts` 8/8; `withholding-g16.postgres.test.ts` 9/9; detector tests CG-F01…F06 11/11; registry 10/10; coreguard-errors 6/6; nav-hints and drizzle-push-table-filter green; `asset-tools.test.ts` 4/4 with `withholding-tools.test.ts` 4/4.
- Workspace `pnpm typecheck` exit 0, `pnpm lint` exit 0, `pnpm test` 10/10 packages green; full CoreGuard Postgres suite 69 files / 406 tests; AgentBridge 37 files / 181 tests.
- CoreGuard gate against the previous commit.

## Known gaps

- Screens not yet checked in a browser (staging, after deploy).
- GC-013 (second asset company: reducing balance, sale with gain, licences) is phase F.
- AgentBridge OAuth/RSA tests can time out at 5 s when the whole workspace runs in parallel on this machine; they pass alone.
