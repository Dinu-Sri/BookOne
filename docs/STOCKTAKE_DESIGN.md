# Inventory stocktake — design and staged plan

Source brief: *BookOne Inventory Stocktake — product requirements and engineering planning brief* (9 December 2026, owner).
Product base: BookOne `v2.49.0`, commit `5daf970`. QA base: bookone-qa `24625bf` (rulebook 1.1.0).
Status: Release A is built in v2.50.0. Releases B–D wait for the owner and accountant decisions in section 9.

## 1. What a stocktake is in BookOne

A person counts what is physically at one location. BookOne compares the count with the books **at the same moment**, shows each difference, and records how it was resolved. Three results stay separate: **quantity owned**, **quantity available to sell**, and **carrying value**.

Manual stocktake works with Agents and AgentBridge off. Rental fleet, fixed assets, manufacturing work in progress and consignment are out of scope and are shown as excluded.

## 2. What the current code supports (audit, v2.49.0)

| Area | Where | What it does | Consequence for stocktake |
|---|---|---|---|
| Stock on hand | `inventory_stock_levels` (tenant, product, location → `qty_on_hand` numeric 18,4); unique on (tenant, product, location) | One row per product and location; `location_id` may be null ("unassigned", legacy) | Count unit is **location + SKU**. Null-location stock is not countable in Release A (shown as excluded; owners move it to a location first — `moveUnassignedStock`). |
| Writers of on hand | `applyQtyDelta` (`actions/inventory.ts`: adjustments, transfers, opening stock, product create), `adjustStock` (`actions/commercial-docs.ts`: sales, purchases, GRN, returns, POS via commercial docs), `rental-bookings.ts` (dispatch, return, missing after hire), `commerce-sample-catalog.ts` (sample data) | Five code paths update the same table | A hold enforced in application code would need five changes and would miss the next writer. **Release A enforces the hold in the database** (guard G14 on `inventory_stock_levels` and `inventory_movements`), so every writer, worker and import is covered. |
| Movements | `inventory_movements` (type, qty, from/to location, reference, `movement_date` text date, `created_at` timestamptz, `source_line_id` once per line — CG-I06) | Full history; `movement_date` is a business date, `created_at` the write time | Movement bridge after cut-off uses `created_at` (write order) and shows `movement_date`. A backdated movement written after the cut-off is visible as "written after the count started". |
| Cost | `inventory_cost_layers` (+ consumptions) per product and location; product `unit_cost`; setting `costingMethod` = `last` / `average` / `fifo` | FIFO: layers per location. `average`: a moving average on the product master across all locations, recomputed on purchase and GRN receipts (`weightedAverageUnitCost`), 2 dp. `last`: last purchase price — **not an LKAS 2 cost formula** | Review shows a **cost estimate** only (FIFO: open layers at the location; otherwise product cost) labelled "estimate". No value is posted in Release A. Release B needs the accountant's costing decision (section 9). |
| Adjustment posting | `createStockDocFromForm` (`ADJ-` stock doc, cost layers, `applyQtyDelta`, `buildStockAdjustmentPosting`, `postOperation` with operation key) | One expense account per document, quantity only, no condition, no source link, no approval | Release B extracts this into a shared server service that takes approved per-line quantities, the session reference and one operation key per approved revision (section 6). |
| Transfers | Same action, `TRF-` docs; `transferCostLayers` keeps cost | No journal (same company) | Release B links "found at the wrong location" to a transfer. |
| Damaged / non-saleable | No stock condition, no quarantine location type, no write-down record | Availability = on hand | **Gap.** Release A records damaged quantity as part of the count (condition), but does not change availability or value. Release B needs a quarantine model and a write-down representation (section 6). |
| Permissions | `packages/auth/src/permissions/catalog.ts`: screen prefixes with read/write, special keys | Jobs grant read/write per screen | New screen `inventory.stocktakes` (read, write) and special key `inventory.stocktakes.count`; Release B adds `inventory.stocktakes.approve`. |
| Period locks | `postOperation` refuses closed periods (G05) | — | Release A posts nothing. Release B posts through `postOperation`. |
| Archive | `packages/db/src/archive/*` serialises tenant tables | — | Stocktake tables are added to the archive in Release B, when they carry posting links. Release A rows are working records; archive coverage is listed as a known gap. |

## 3. Release split

| Release | Scope | State |
|---|---|---|
| **A · Count and review** | Full, selected-product and spot (up to 20 products) counts at one location. Database hold on the location while counting. Blind entry with explicit zero, damaged quantity, items found, notes. Finish counting releases the hold. Review: expected at cut-off, counted, difference, cost estimate, recount (re-holds and re-baselines only those lines), close with no difference, or "Waiting for posting" with the differences listed. Cancel with a reason. Audit trail of every step. Movements after the cut-off are refused by the hold (G14); CG-I07 reports any that got past it. | **Built, v2.50.0** |
| **B · Apply and close** | Approve an exact frozen revision; apply verified shortages and surpluses through the shared adjustment service (one operation, period lock, operation key per revision); link found-at-wrong-location to a transfer; hand damaged stock to the accountant until quarantine and write-down exist; close bound to postings; linked reversal | Waits for decisions 1–4 |
| **C · Expand** | Recurring and risk-based schedules, multi-location campaigns, scanner input, batch/serial, moving-stock counts | After B |
| **D · Assistants** | Reminders, exception review; AgentBridge read tools `list_stocktakes`, `get_stocktake_summary`, `list_stocktake_exceptions` behind a new opt-in ability; never counts or approvals | After B |

## 4. Release A data model (migration 075, additive, tenant RLS)

| Table | Purpose | Key rules |
|---|---|---|
| `stocktake_sessions` | One count at one location | `reference` (`STK-YYYYMMDD-NNNN`, unique per tenant), `count_type` (`full`, `selected`, `spot`), `state`, `location_id` (not null), `scope` (chosen product ids, JSON; categories in Release C), `cut_off_at` timestamptz, `accounting_date`, `costing_method` at start, `started_by`, `finished_at`, `closed_at`, `closed_by`, `cancelled_at`, `cancel_reason`, `version` |
| `stocktake_holds` | The movement hold | (tenant, location, session), `acquired_at`, `released_at`, `release_reason`, `released_by`. **Unique (tenant, location) while not released** — two counts cannot hold one location (concurrency-safe in the database). |
| `stocktake_lines` | One SKU (or an unknown item) in the count | `product_id` (null only for an unknown item with `found_description`), `source` (`expected`, `found`), `current_baseline`, `resolution` (`open`, `excluded`; matched / difference / still to count are worked out from the attempts, not stored), `exclude_reason`. Unique (session, product) when product is set. |
| `stocktake_baselines` | Expected quantity snapshots (append-only) | (line, revision) unique; `expected_qty`, `taken_at`, `unit_cost_estimate`, `cost_basis` (`fifo_layers`, `product_cost`, `none` for an unknown item). No version token is needed: the hold stops stock changing while a baseline is taken. Revision 1 at start; a recount adds revision n+1. |
| `stocktake_count_attempts` | What a counter saw (append-only) | `baseline_revision`, `counted_by`, `qty_good`, `qty_damaged` (≥ 0; owned = good + damaged, worked out, not stored), `blind` (counter could not see expected), `note`, `client_op_id` (unique per tenant: a retried save is not counted twice), `observed_at`. The latest attempt on the current baseline is the accepted one; attempts are **never added together**. |
| `stocktake_events` | Audit trail (append-only) | actor, action, line, detail JSON, time |

Blank versus zero: a line with no attempt is **Still to count**; an attempt of 0 good and 0 damaged is an **explicit zero**.

## 5. States (Release A)

```
counting ──Finish counting──▶ in_review ──Close (no difference)──▶ closed
   ▲                              │  └────Hand over differences──▶ awaiting_posting   (Release B: approve → applied → closed)
   └──────Request recount─────────┘
counting / in_review / awaiting_posting ──Cancel (reason)──▶ cancelled
```

- **Start** (counting): in one transaction — write the session, then `coreguard.take_stock_hold` takes an exclusive advisory lock on (company, location), so it waits for running stock writes there, and records the hold (fails if another count holds the location), then take baselines. If any part fails, nothing is written.
- **Finish counting** (in_review): releases the hold. Lines in scope with no attempt stay **Still to count** and block closing until counted or excluded with a reason.
- **Request recount**: back to counting; re-acquires the hold; adds a new baseline for the chosen lines only; earlier attempts stay.
- **Close**: allowed only when every line is matched or excluded with a reason. No stock write, no journal.
- **Hand over differences** (awaiting_posting): the count is final and its differences are listed for posting. Nothing is posted. The screen says so.
- **Cancel**: releases any hold; history stays.

## 6. CoreGuard (Rule Zero)

| Rule | Kind | Release |
|---|---|---|
| **G14** — stock at a location under a count hold cannot change: refuses insert/update of `inventory_stock_levels.qty_on_hand` and insert of `inventory_movements` touching that location (from or to, so transfers are covered at both ends). Maintenance mode only. | DB guard, migration 075, trigger `cg_g14_stock_hold` (+ `cg_g14_movement_hold`), function `trg_g14_stock_hold` | A |
| **G15** — stocktake records: sessions move only along section 5; baselines and count attempts are never updated or deleted; a closed or cancelled session is final; a count attempt belongs to the session's current baseline revision; quantities are not negative. | DB guard, migration 075, triggers `cg_g15_*`, function `trg_g15_stocktake` | A |
| **CG-I07** — stock moved at a location while a count held it (movement `created_at` inside a hold interval). Finds a bypass in maintenance mode or a gap in G14. | Sentinel check, high | A |
| CG-I01 (on hand = movements), CG-I02 (FIFO lots), CG-I03 (stock value = inventory account), CG-I06 (once per line) | Existing checks that Release B postings must keep silent | B |
| Planned: one approved revision applied once; adjustment links to the session; write-down balance ≤ original cost and reconciles to the GL | New checks with the Release B design | B |

Golden events: none in Release A (no money). Release B adds stocktake events to a golden company with independent expected values (the brief's LKR example: 3 short, 5 damaged at NRV 200 → LKR 1,500 shrinkage + LKR 1,500 write-down, 97 owned, 92 saleable, LKR 47,000).

## 7. Screens (Release A)

Inventory → **Stocktakes** (`/inventory/stocktakes`): list with location, type, started, progress (counted / lines), state words; filter open/closed; primary action **Start stocktake**.

**Start stocktake** (`/inventory/stocktakes/new`): type (Full / Selected products / Spot check, up to 20), location, count date, chosen products, note, and a plain warning: *While counting, nothing can be sold, received, moved or adjusted at this location. Finish counting releases it.*

**Count** (`/inventory/stocktakes/[id]`, counting state): per line Good and Damaged quantity (0 is a count; blank is not); a second save replaces the first; **Add item found** (an existing product or a description); **Finish counting**. People without `inventory.stocktakes.write` never receive expected quantities or costs (server-side; not in the page, the action results or exports).

**Review** (in_review): per line expected at cut-off, counted (good / damaged), difference, cost estimate, status (matches, difference, counted zero, not counted, left out); **Request recount** (selected lines), **Exclude** with a reason, **Close count** (no difference) or **Hand over differences**; **Cancel count**.

Closed / awaiting posting / cancelled: read-only report with the accepted counts and the event trail. Search, tabs on the count sheet and a per-attempt history view are Release C.

## 8. Permissions

| Key | Lets a person |
|---|---|
| `inventory.stocktakes.read` | See stocktakes. Without write, lines are blind (no expected quantity, value, summary or history) |
| `inventory.stocktakes.write` | See expected quantities, differences and estimates; count; start, finish, recount, exclude, close, hand over, cancel |
| `inventory.stocktakes.count` | Enter counts and add found items on a counting stocktake, blind (an action key; give it with read) |
| `inventory.stocktakes.approve` (Release B) | Approve a posting revision; separate from count by default |

Owner and Admin jobs get all keys; the Warehouse template gets read and write. A count attempt by a person who could see expected quantities is stored with `blind = false`.

## 9. Decisions for the owner and the accountant (block Release B)

| # | Decision | Proposed starting point |
|---|---|---|
| 1 | Costing basis for stocktake postings | FIFO companies: post from the lots at the location. `average`: product average cost. `last`: **count allowed, posting blocked** until the accountant agrees a supported basis (LKAS 2 does not allow last purchase price). |
| 2 | Accounts | Shortage → 6800 Inventory shrinkage (expense); surplus → an approved inventory gain account; write-down → inventory write-down expense against an inventory allowance account. Accountant confirms codes. |
| 3 | Damaged stock | A quarantine location per selling location (transfer at cost, no journal) plus a write-down record per lot with its remaining balance; sale and POS read only saleable locations. Prove availability, COGS and GL before enabling. |
| 4 | Who approves | Separate counter and approver; accountant approval for write-downs, gains and any line above a value the company sets. |
| 5 | Busy shops | Release A holds the whole location while counting. Moving-stock counts (Release C) need per-line time evidence first. |
| 6 | Unassigned (null-location) stock | Excluded from counts; owners move it to a location first. |

## 10. Acceptance (Release A)

- Database tests (G14, G15): sale, purchase, transfer in and out, adjustment and movement at a held location are refused; other locations work; two counts cannot hold one location; attempts and baselines cannot be changed or deleted; states only move as in section 5; closed is final.
- Detector tests (CG-I07): a movement inside a hold interval is found; one before or after is not.
- Pure tests: line summary (still to count / explicit zero / matched / difference), accepted attempt is the latest on the current baseline and attempts are never summed, blind payload has no expected or cost fields.
- Browser: start, count with zero and damaged, add found item, finish, review, recount, close; checked on staging at 1920, 1366×768 and 768 with the layout check.
- Out of Release A: posting, value changes, availability changes, AgentBridge tools, archive coverage.
