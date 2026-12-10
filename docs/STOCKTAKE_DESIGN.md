# Inventory stocktake — design and staged plan

Source brief: *BookOne Inventory Stocktake — product requirements and engineering planning brief* (9 December 2026, owner).
Product base: BookOne `v2.49.0`, commit `5daf970`. QA base: bookone-qa `24625bf` (rulebook 1.1.0).
Status: Release A is built in v2.50.0. Release B (approve and post) and counting stock with no location are built in v2.51.0 (section 11, owner decision 2026-12-09). Releases C–D come later. Stocktake tables (and the cheque register) are in the company backup since v2.58.1.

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
| **B · Apply and close** | Count stock that has no location. Approve and post an exact handed-over count: shortages and surpluses through the shared adjustment service (one operation, period lock, one operation key per count version); damaged stock moved to a quarantine place of its location; FIFO write-down to net realisable value; posted is final and linked to its documents. See section 11. | **Built, v2.51.0** |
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

**Owner decision 2026-12-09:** adopt starting points 1–4, and count unassigned stock too (decision 6 changed). Section 11 is the build design. The accountant still confirms the account codes on the posting screen, where they are chosen.

## 10. Acceptance (Release A)

- Database tests (G14, G15): sale, purchase, transfer in and out, adjustment and movement at a held location are refused; other locations work; two counts cannot hold one location; attempts and baselines cannot be changed or deleted; states only move as in section 5; closed is final.
- Detector tests (CG-I07): a movement inside a hold interval is found; one before or after is not.
- Pure tests: line summary (still to count / explicit zero / matched / difference), accepted attempt is the latest on the current baseline and attempts are never summed, blind payload has no expected or cost fields.
- Browser: start, count with zero and damaged, add found item, finish, review, recount, close; checked on staging at 1920, 1366×768 and 768 with the layout check.
- Out of Release A: posting, value changes, availability changes, AgentBridge tools, archive coverage.

## 11. Release B and no-location counts (owner decision 2026-12-09; built in v2.51.0)

### 11.1 Counting stock that has no location

Documents saved without a location keep their stock in `inventory_stock_levels` with `location_id` null (shown as **Default (no location)**). On most companies that is all the stock, so it must be countable.

- `stocktake_sessions.location_id` and `stocktake_holds.location_id` may be null: null means "stock with no location". One open hold per (company, place) still holds, with null as one place (`coalesce(location_id, nil uuid)` unique index).
- **G14 for no location.** A stock-level row with `location_id` null cannot change while a count holds "no location". In `inventory_movements` null from/to also means "outside the company" (a sale has no *to*), so a movement is held for "no location" only when **both** ends are null (sale, purchase, opening stock with no location); a transfer between no location and a location is held by the stock-level row it changes. The advisory key of no location is `bookone.stock_hold:<company>:none`.
- **CG-I07** also finds movements with both ends null inside a no-location hold.
- The start screen lists **Default (no location)** first. Rental places (on rent, repair, wash) and quarantine places are not countable here (quarantine is counted by the accountant's write-off process, not the shelf count).

### 11.2 Approve and post (state `posted`)

```
awaiting_posting ──Post differences (approver)──▶ posted   (final)
awaiting_posting ──Cancel (reason)──▶ cancelled
```

Who: `inventory.stocktakes.approve` (new key; Owner and Admin jobs have it; the Warehouse template does not). The approver must not have entered a count on this stocktake. The company owner may approve their own count (one-person shops); the history then says *approved own count*.

What is frozen: the accepted attempt of every line (the latest on the current baseline, section 4). The screen shows the plan and the approver confirms the count's `version`; a stocktake changed after the screen loaded is refused (stale version).

Blocked until fixed (shown on the screen, refused by the server):
- costing method **last purchase price** — LKAS 2 does not allow it; change to FIFO or average first (decision 1);
- the costing method changed since the count started;
- a line still to count, or a found item that is not a product (leave it out with a reason, or add the product and count again);
- the posting date in a closed month (G05).

Per product line, with owned = good + damaged and difference = owned − expected:

| Step | Document | Stock | Journal |
|---|---|---|---|
| 1. Difference ≠ 0 | One `ADJ-` stock adjustment at the counted place, all lines | shortage: issue at cost (FIFO lots at the place, or product average cost); surplus: receive at the cost estimate of the baseline (product cost if none) | Dr **shortage account** / Cr inventory; surplus: Dr inventory / Cr **surplus account** |
| 2. Damaged > 0 | One `TRF-` transfer to the place's quarantine place | moves the damaged quantity at cost (lots move with it) | none |
| 3. Write-down (FIFO only, when the approver enters a net realisable value per unit below cost) | One `WDN-` write-down document at the quarantine place | the damaged lots are issued at cost and received again at the net realisable value: quantity unchanged | Dr **write-down account** / Cr inventory, cost − value |

- The three documents and the journals are written in **one operation** with the operation key `stocktake:<id>:v<version>` (child keys per document); any failure writes nothing. The count moves to `posted` with `posted_at`, `posted_by`, the operation key and links in `stocktake_postings` (session, document, purpose: `difference`, `damaged_move`, `write_down`).
- Each write-down is recorded in `stocktake_write_downs` (line, product, quantity, cost of the lots, value per unit, value, amount = cost − value). The database refuses an amount that is not cost − value, a value above cost, or a negative value.
- **Quarantine place**: a location of type `quarantine` named `<place> · Damaged` (`Default · Damaged` for no location), created on first use, one per place (`quarantine_for_location_id`, unique). It is a normal location for stock and value, so damaged stock is still owned and valued; sales and POS location pickers do not offer it (not saleable); it can be sold or written off later with the normal screens.
- Average costing: damaged stock is moved to quarantine at the product cost; a write-down is not offered (one average cost per product cannot carry a lower value for some units). The screen says to ask the accountant for a journal if needed.
- Accounts (decision 2), chosen on the posting screen from the chart, defaults: shortage **6800**, surplus **6800** (credit: reduces the loss), write-down **6800**. The accountant can pick other expense accounts (and income accounts for a surplus).
- A value per unit at or above cost is refused for that line (lower of cost and value: nothing to write down).
- No reversal button in Release B. Release C (section 12) adds **Undo**.

### 11.3 CoreGuard

| Rule | Kind | What |
|---|---|---|
| **G14** (extended) | DB guard, migration 076 | no-location holds (11.1) |
| **G15** (extended) | DB guard, migration 076 | `awaiting_posting → posted` only with `posted_at`, `posted_by`, `posting_operation_key`; `posted` is final; `stocktake_postings` and `stocktake_write_downs` are append-only; a posting or write-down belongs to a stocktake that is `awaiting_posting` or `posted`; location compared null-safely |
| **CG-I08** (new) | Sentinel check, high | a posted stocktake whose documents do not match its count: per line, net quantity moved at the counted place ≠ good − expected, or into quarantine ≠ damaged; or a write-down whose cost is not the cost of the lots it issued |
| CG-I01, CG-I02, CG-I03, CG-I06 | Existing | stay silent after a posting (tested) |
| Golden GC-010 | Answer key | E22 purchase of 100 boxes of floor tiles at 500.00; E23 stocktake: 92 good, 5 damaged, value 200.00 a box → shrinkage 1,500.00 (Dr 6800), write-down 1,500.00 (Dr 6810 Inventory write-down), 97 owned, 92 saleable, stock value 47,000.00 (owner's example in the brief) |

## 12. Release C (v2.59.0): undo, category counts, count sheet tools, attempt history

Owner decision 2026-12-10: "Core C + D". Release C1 is this section; scheduled counts, campaigns and reminders (C2/D) follow.

### 12.1 Undo a posted stocktake (state `reversed`)

- Who: `inventory.stocktakes.approve` (Owner, Admin). A reason (3+ characters) is required. Once only: `reversed` is final.
- When: only while the counted goods have not moved since posting. Checked inside the transaction, with the places and products locked:
  - every lot the posting created (`created_at = posted_at`, same doc) is untouched (`qty_remaining = qty_received`, no other consumption);
  - stock levels can go back without going below zero (a shortage put back is an increase; found surplus and quarantine stock are decreases).
  Otherwise *"The counted goods have moved since this stocktake was posted … Correct the stock with a new stocktake or an adjustment."*
- What it writes (one operation, `oncePerForm` kind `stocktake_undo`):
  - FIFO: negative consumption rows restore the lots the posting consumed; the lots it created are consumed in full. `syncFifoMasterCost` afterwards.
  - Stock levels: netted per product and place, increases first.
  - The journal: `reverseOperation` on every posting transaction (mirror entry, `reverses_transaction_id`).
  - Mirror documents dated today (Asia/Colombo) with their lines and movements, linked as `undo_difference`, `undo_damaged_move`, `undo_write_down` in `stocktake_postings`. The posted documents are not changed.
  - The session: `reversed_at`, `reversed_by`, `reversal_operation_key`, `reversal_reason`; event `reversed`.

### 12.2 Category counts

Start form option **A product category**. The category and its sub-categories (recursive, not voided) are read at start into the product list; stored as `count_type = 'selected'` with `scope = {productIds, categoryId, categoryName}` (no schema change; G15 keeps scope fixed after start). The screen says "Category: name".

### 12.3 Count sheet

Tabs To count / Counted / All with counts, 10 lines a page (`Pager`), `SearchField` matching name, SKU or description by part and a barcode whole (`matchesCountSearch`). Enter in the search is a scan: one line by barcode, else by SKU (`lineForScan`); its Good field gets focus. Two lines with the same barcode: no guess. Blind lines carry barcodes (not sensitive).

### 12.4 Attempt history and list

- Record card with tabs **History** and **Count attempts** (every attempt, newest first, who counted, round, "In use" for the accepted attempt of each line, 10 a page). Managers only.
- Stocktakes list: tab **Finished** holds closed, posted and undone (posted stocktakes had no tab before); 10 rows a page.

### 12.5 CoreGuard

| Rule | Kind | What |
|---|---|---|
| **G15** (extended) | DB guard, migration 080 | `posted → reversed` only with `reversed_at`, `reversed_by`, `reversal_operation_key`, `reversal_reason`, posting details unchanged and nothing else changed; `reversed` is final; undo fields never written otherwise or on insert; `undo_*` posting links only while the stocktake is `posted`; postings and write-downs stay append-only |
| **CG-I08** (revision 2) | Sentinel check | an undone stocktake: per line the undo documents move exactly the inverse of the posting (difference, damaged move, write-down), and every posting entry is reversed |
| CG-I01, I02, I03, I06 | Existing | silent after an undo (tested) |

Known gap: no golden answer-key event for an undo yet (needs the owner's expected figures).

## 13. Release C2 (v2.60.0): scheduled counts, campaigns, reminders

### 13.1 Data (migration 081, planning rows only, tenant RLS)

- `stocktake_schedules` has these columns:
  - `name`, `location_ids` (jsonb, 1–50, `'none'` for stock with no location);
  - `count_type` (`full` | `category`) and `category_id`;
  - `repeat_every` (`once` | `week` | `month` | `quarter` | `year`);
  - `next_due` (YYYY-MM-DD), `remind_days` (0–60), `active`, `note`;
  - `last_started_at`, `last_campaign_id`, `version`.
  - Its CHECKs are added under an IF NOT EXISTS guard, so they survive the Drizzle additive push.
- `stocktake_campaigns`: `reference` (CMP-YYYYMMDD-NN), `name`, `schedule_id`, `accounting_date`, `started_by`.
- `stocktake_sessions.campaign_id` is set when the count is opened.
- Schedules and campaigns have no Drizzle model (like the asset tables). Only `stocktake_sessions.campaign_id` is modelled.

### 13.2 Rules (`lib/stocktake-schedule.ts`)

- `stepDate` adds a week, a month, a quarter or a year. A month end clamps (31 Jan + 1 month = 28 or 29 Feb).
- `advanceDue` gives the first round after today, so missed rounds are skipped, not stacked. A once-only schedule stops after it starts.
- `dueState` returns one of:
  - `overdue`: past the date;
  - `due`: on the date;
  - `soon`: within the reminder days;
  - `later`: otherwise.
- Dates are the company's calendar date (Asia/Colombo).

### 13.3 Starting

- `lib/stocktake-start.ts#openCount` is the one way a count opens. Start stocktake, a campaign and a schedule all use it, inside the caller's transaction: the session, the G14 hold, then the baselines.
- **Campaign** (`startStocktakeCampaign`): two or more places in one transaction, all or none. A place already being counted, or with nothing to count, stops the whole start and is named in the message. One place gives a plain count with no campaign.
- **Start now** on a schedule:
  - locks the schedule row and checks its version, so a stale screen is refused;
  - takes the places, what to count and the category from the saved schedule, not from the screen;
  - opens the counts and moves `next_due` with `advanceDue`.
- Nothing starts on its own: a person starts each count, because the places are held while counted.

### 13.4 Reminders

- Stocktakes list:
  - tab **Scheduled**, with a count of schedules due soon, today or overdue (red when any is overdue);
  - **Start now**, Edit and Stop per schedule; 10 a page.
- Dashboard: the attention item **Stocktakes due** (or **Stocktakes overdue**) opens the Scheduled tab.
- The header bell has no feed in BookOne yet, so reminders use the dashboard attention list like other modules.

## 14. Release D (v2.60.0): AgentBridge read tools

- Ability `stocktake_read`, from job key `agent_bridge.stocktake_read` (Owner/Admin). It is opt-in per connection.
- The live grant also needs `inventory.stocktakes.write`, so blind counting holds for assistants too.
- Tools, all read only: `list_stocktakes` (also `open` and `scheduled`), `get_stocktake_summary` and `list_stocktake_exceptions`. Strict schemas; `stocktakeId` is a UUID.
- No tool starts, counts, approves, posts, undoes or cancels.

