# CHG-20261221-fifo-default-onboarding-decisions — New companies start on FIFO; onboarding decisions; departments design

Status: done, v2.82.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-21. Owner decisions on `docs/ONBOARDING_DESIGN.md` D1–D8: "fifo default. puts a small lable which says last cost feature have near it isnt complience with national according standed including its number and reference"; departments to be built "like in sage or quickbooks"; computer voice from a paid TTS; Bunny Stream; VAT, WHT, CIT; experts check the facts through the golden certification.
- Product version: 2.81.1 → 2.82.0 (new behaviour for new companies), base 18b0df7. No migration. CoreGuard 2.30.0 → 2.31.0. Partner slice 3 moves to v2.83.0 (migration 104 still free).
- QA repository: bookone-qa at 24625bfbb1dc; no rule or case changed there; external UX/UXW/WB refs: none.
- Staging data: none read or changed.

## What changed

1. **New companies start on FIFO** (D1). `NEW_COMPANY_INVENTORY_SETTINGS` (`packages/db/src/schema/inventory-settings.ts`: FIFO, block negative stock) is inserted with the company on every path that creates one: sign-up (`packages/auth/src/session.ts`), Control Room → New company (`actions/platform.ts`), Company → New company (`actions/company-settings.ts`), and a sole proprietor becoming a company (`actions/entity-lifecycle.ts`), which keeps the method the sole proprietorship had and starts on FIFO only if it never chose. The column default and the "no row = last cost" reading stay: changing them would silently revalue the stock of every existing company that never saved its settings.
2. **Last cost labelled not compliant.** Company → Inventory settings: under the costing method a warning badge "Last cost: not compliant" with "Not a cost formula allowed by Sri Lanka Accounting Standard LKAS 2 Inventories, paragraphs 23 to 27 (SLFRS for SMEs, paragraph 13.18), issued by CA Sri Lanka. Use FIFO or weighted average."; the option reads "Last cost (not LKAS 2 compliant)", FIFO reads "FIFO lots (recommended)"; the guide panel says how to move. Help page `getting-started/company-setup.mdx` updated.
3. **CoreGuard CG-I09** warns a company that holds stock on last cost (section CoreGuard impact).
4. **Onboarding facts for the experts** (D7): rules OB-01 to OB-08 and questions GC-001 CA-Q13 to CA-Q20 (stock cost formula and the tins example, VAT registration, withholding tax, corporate income tax, SSCL, start date and opening balances, departments) and GC-002 CA-Q2, CA-Q3 (partnerships, a sole proprietor's tax return) in `packages/coreguard/golden/_model/spec_gc001_002.py`, rebuilt into `expected.v1.json`, the workbooks, the READMEs and `rules.v1.json`. They show in the expert review area. No event or expected amount changed.
5. **Decisions recorded** in `docs/ONBOARDING_DESIGN.md` section 12 (narration through our own TTS adapter, Bunny Stream upload and embedded player, taxes covered, partnerships explained and asked to the experts).
6. **Departments design** `docs/DEPARTMENTS_DESIGN.md` (D2): a tag on income and expense lines like QuickBooks classes and Sage departments; guards G-D1–G-D3, checks CG-D01–CG-D05, releases DP1–DP3. Roadmap items 13 and 14.

## CoreGuard impact

- Financial surface files touched: `packages/db/src/schema/inventory-settings.ts` and `index.ts` (new constant), the four company-creation actions (they write a settings row), `packages/coreguard/**` (new check, golden answer keys), `scripts/commerce/seed.ts` and `scripts/coreguard/seed.ts` (lab pilot company on FIFO; the opening lots are written by the CoreGuard seed helper `insertPilotOpeningStock(..., fifoLots)`, the only seed allowed to write stock lots, gate CI-6).
- Behaviour before → after: a company created after this release and holding stock values it by FIFO lots instead of last cost; postings, cost of sales and stock value follow the existing FIFO paths (CG-I02, CG-I03, CG-I05, CG-I08 already cover FIFO). Existing companies: no change.
- Checks added: **CG-I09** revision 1, warning, area inventory: stock on hand while the costing method is last (a missing settings row counts as last). Four detector cases (last cost; no settings row; average accepted; last cost with no stock accepted). Registry, ratchet (72 checks) and lock updated. No guard changed.
- Golden: expert questions and rules added (`CoreGuard-Expected-Change` trailer on the commit); no event, snapshot or amount changed. The golden key, review and compare tests pass.
- Red evidence: the first CoreGuard lab run failed with CG-I09 on its pilot company ("Stock of 2 product(s) is valued at last cost"): `scripts/commerce/seed.ts` gave Pilot Alpha opening stock with no settings row. The seed now starts it as a new company does (FIFO settings, the opening stock as FIFO lots at the same unit cost), and the lab was run again. Also, `new-company-fifo.test.ts` failed ("no other app code inserts a tenant") until the fourth creation path, Company → New company, wrote the row; that path was missed in the first change. The CG-I09 detector and check were written together.
- Green evidence: see Tests and checks run.
- Waivers: none.
- CoreGuard version: 2.30.0 → 2.31.0.

## Tests and checks run

- New `packages/auth/test/new-company-fifo.test.ts` (7): FIFO and block in the constant; each of the four creation paths inserts the row; no other app code inserts a tenant; the settings screen carries the label with LKAS 2 paragraphs 23 to 27 and SLFRS for SMEs 13.18.
- CoreGuard: `CG-I09.test.ts` (4) and `registry.test.ts` (10) on Postgres pass; golden-keys, golden-review, golden-compare and review-g12 (82) pass.
- `tsc --noEmit` for apps/web: pass.
- `pnpm lint` and `pnpm typecheck`: pass.
- `pnpm turbo run test --continue --force`: 12 of 13 packages pass (auth 501 passed, 141 skipped without Postgres); agent-bridge's `oauth-jwks.test.ts` timed out at 5 s under the parallel load; rerun alone, agent-bridge 40 files, 194/194 pass.
- CoreGuard suite on Postgres (`COREGUARD_REQUIRE_POSTGRES=1`): 105 files, **731/731** pass.
- `pnpm coreguard:lab` (NODE_ENV=test, COREGUARD_PILOT=1): first run failed on CG-I09 (see Red evidence); after the seed fix, exit 0, every stage passed (pilot, commerce 191, stocktake and stock costs).
- CoreGuard gate against 18b0df7: the first run failed CI-6 (the commerce seed wrote stock lots directly); the lot insert moved into the CoreGuard seed helper, the lab was run a third time, and the gate passes.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Company → Inventory settings (existing settings screen, `SettingsForm`, `SelectRow` with registry `SelectField`): the label sits in the row's help text as a `Badge` (tone warning) and one line of small text (`.set-compliance`, new, flex-wrap so it wraps on narrow screens); option labels and descriptions changed; one paragraph added to the guide panel. No new control, no native select.
- Not looked at in a browser at 1920, 1366×768 and 768×1024: no local database with a company is available in this session. To check on staging after deploy, with the layout check (owner rule 2026-12-08).

## Follow-ups

- Onboarding releases O1–O4 and departments DP1–DP3 (roadmap items 13 and 14).
- The experts answer CA-Q13–CA-Q20 (GC-001) and CA-Q2–CA-Q3 (GC-002) before any onboarding video states those facts; D5 (partnerships) waits for CA-Q2.
- Existing companies on last cost will see CG-I09 on the next full run: tell them before deploying 2.82.0, and let each change with its accountant.
