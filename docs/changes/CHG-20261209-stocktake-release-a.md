# CHG-20261209-stocktake-release-a — Inventory stocktake, Release A: count and review

Status: ready-for-QA.

- Author/agent and date: Claude (Opus 5.5), 2026-12-09.
- Product version: 2.50.0; base 5daf970 (v2.49.0) on master. CoreGuard 2.9.1 → 2.10.0.
- QA repository revision and companion PR/change ID: none yet.
- Source: owner brief `BookOne_Inventory_Stocktake_Feature_Specification.md` (2026-12-09). Plan, audit, release split and owner decisions: [docs/STOCKTAKE_DESIGN.md](../STOCKTAKE_DESIGN.md). Roadmap item 2b.
- Intended behaviour: Inventory → **Stocktakes**. Start a full, selected-product or spot count (up to 20 products) at one location. Starting holds the location: until counting finishes, every stock change there is refused by the database (guard G14), whichever code writes it — sales, POS, purchases, goods received, transfers in or out, adjustments, rental, imports. Counters enter good and damaged quantities per line; 0 is a count, blank is not; a second save of a line replaces the first (never added). Found items can be added (a product, or a description). People with only `inventory.stocktakes.read` / `.count` count blind: the server never sends them expected quantities, values, summary or history. Finish counting releases the hold. Review shows expected at the cut-off, good, damaged, difference and an estimated value (FIFO lots at the location, or product cost), with recount (re-holds the location and takes a new expected quantity for the chosen lines), leave out with a reason, close (every line matches or is left out) or hand over the differences ("awaiting posting"). Cancel with a reason. Every step is in the history.
- Worked example (brief): 100 hammers at the cut-off, LKR 500 each; counted 92 good + 5 damaged → owned 97, difference −3 (estimated LKR −1,500.00), damaged 5, saleable 92 (pure test). Nothing is posted in Release A.
- Existing behaviour that must remain correct: every stock writer at locations **not** being counted, and at a location before the count starts and after it finishes (DB tests); stock without a location is never held; stock levels, movements, costing, COGS and journals unchanged (Release A writes no stock, movement, cost layer or journal row).
- Changed paths: migration `packages/db/migrations/075_stocktakes.sql` (six tables, RLS, `coreguard.stock_hold_key`, `location_held`, `take_stock_hold`, guards G14 and G15); `packages/db/src/schema/stocktakes.ts` (+ index export); `apps/web/src/lib/stocktake.ts` (pure); `apps/web/src/app/actions/stocktakes.ts`; `apps/web/src/components/inventory/stocktake-forms.tsx`; pages `apps/web/src/app/inventory/stocktakes/{page,new/page,[id]/page}.tsx`; `apps/web/src/app/globals.css` (`.stk-*`); permissions (`packages/auth/src/permissions/catalog.ts`, `templates.ts`), nav (`apps/web/src/lib/nav-suites.ts`, `packages/modules/src/index.ts`); CoreGuard registration (manifest, ratchet, checks index, CG-I07, error map, labels, surface, docs); seed reset (`scripts/coreguard/seed.ts`); test fixture `inventory_base.sql` (locations, stock levels and products for every suite, moved from `sentinel_tables.sql`); docs page `inventory/stocktake.mdx`; `docs/AGENT_BRIDGE.md` (no tools in this release).
- Accounting, stock, tenant and access: no posting, no stock change. Tenant RLS on all six tables (tested: another company's insert is refused). `inventory.stocktakes.read` / `.write` screen keys and the action key `inventory.stocktakes.count`; Owner and Admin all keys; Warehouse template read and write.
- Migrations: 075, additive and idempotent (runs twice in the tests).
- Checks executed: `stocktake-g14-g15.postgres.test.ts` failed (075 missing), then 21/21; `detectors/CG-I07.test.ts` failed (not registered), then 2/2; `packages/auth/test/stocktake.test.ts` failed (module missing), then 9/9; full CoreGuard suite on Postgres; `e2e/ui-stocktake.spec.ts` 9/9 (one failure fixed: the count sheet scrolled sideways at 768 because of the shared 720px table minimum); full workspace lint, typecheck and test; Postgres-backed auth suite (golden companies, stock documents and costs, banks) on a database built with every migration — first run failed because the CoreGuard seed reset deleted from the stocktake tables on a database without them (now checked with `to_regclass`, as for the commerce tables); CoreGuard gate.
- Not run: the screens end to end on staging (after the image is out) at 1920, 1366×768 and 768; server actions against a real database before staging.
- Known gaps (Release A, in the design): no posting, write-down or quarantine (Release B waits for the owner and accountant decisions, design section 9); no category scope, search or tabs on the count sheet (Release C); stocktake tables are not in the company archive yet (Release B); no AgentBridge tools (Release D).

## UI/UX impact

- New screens follow the `.ux-page` kit (head, split with `ux-guide`, `ux-card`, `ux-tabs`, `ux-disclosure`) like Sales → Cheques. Registry `SelectField`, `DateField`, `TextField`, `FormBackLink`; writes use `withFormPending`; confirmations use `askConfirm` / `askText` (no browser pop-ups). Review uses checkboxes to choose lines for a recount.
- Consumers: new screens only; nav gains "Stocktakes" under Inventory.

Review checklist:
- [x] Purpose sentence and one primary action per screen (Start stocktake; Start counting; Finish counting; Close or Hand over)
- [x] No jargon: "Counting", "In review", "Awaiting posting", "Left out", "Counted zero"; the hold is explained in words
- [x] Sentence case
- [x] Only applicable controls: count entry only while counting; review controls only in review and only for write
- [x] Status words with badges
- [x] Money: estimates labelled as estimates; nothing posted, stated on the screen and in the docs
- [x] Empty states say what to do
- [x] Nothing posted
- [x] No browser pop-ups
- [x] Layout test: no overlap, inside the card, gap from the card edge at 1920, 1366×768 and 768 (static fixtures with the real CSS)
- [ ] Checked on staging at 1920, 1366×768 and 768 — after deploy
- [x] Registry controls only

## CoreGuard impact

- Rule Zero: rules and tests were written before the code. New guards **G14** (count hold on `inventory_stock_levels` and `inventory_movements`) and **G15** (stocktake states; baselines, count attempts and events append-only; attempt only while counting and for the current baseline; a hold changes once), and new Sentinel check **CG-I07** (stock moved at a location while a count held it, high).
- Financial surface touched: `packages/db/migrations/075_stocktakes.sql`, `packages/db/src/schema/stocktakes.ts`, `apps/web/src/app/actions/stocktakes.ts`, `apps/web/src/lib/stocktake.ts` (the last three added to the surface: 62 entries), `scripts/coreguard/seed.ts`, `packages/coreguard/**`.
- Behaviour before → after (LKR): a sale of 1 hammer at LKR 1,000 at a location being counted was saved before; now it is refused with "This location is being counted…" and nothing is written. The same sale at another location, or after counting finishes, posts LKR 1,000 as before.
- Existing checks that must stay silent: **CG-I01** (on hand = movements), **CG-I02** (FIFO lots), **CG-I03** (stock value = inventory account), **CG-I06** (one movement per document line) — Release A writes no stock, so they are unchanged. **CG-P01** sees the new triggers and functions through the manifest; **CG-P03** covers row-level security on the new tables.
- Golden events, properties: none (no money in Release A). CoreGuard version 2.10.0; ruleset lock regenerated; ratchet: 45 checks, guards G01–G15, 62 surface entries.
