# Assets module — design

> Status: phase A built (v2.53–2.54); phase B built: part 1 (places, custodians, signatures, moves with brand transfer, history, CG-F08/F09) in v2.55.0, part 2 (photos and files, QR codes, barcodes, labels, scan page) in v2.56.0. Written 2026-12-08 at the owner's request.
> Companions: `docs/RENTAL_CATERING_DESIGN.md` (dispatch/return ideas), `docs/UI_DESIGN_RULEBOOK.md`, `docs/coreguard/`, `CLOUDFLARE_R2_SETUP.md` (photos and files).

## 1. Goal

One module for everything a company owns and keeps, as opposed to stock it sells:
- **Physical assets:** furniture, vehicles, machines, computers, buildings.
- **Digital and intangible assets:** software licences, websites, domains, trademarks.

It covers the accounting first, then the day-to-day tracking that tools like Snipe-IT do, and the yearly verification, in one simple product.

It is a **separate module**, switched on per company like Rental, and kept apart from Inventory.
- Assets are single items with tags, custodians and depreciation; stock is quantities in FIFO lots.
- It reuses Inventory's patterns: locations, the count screen, barcode scanning, the adjustment flow.

## 2. What we learned from Snipe-IT

Snipe-IT (github.com/grokability/snipe-it, Laravel, **AGPL-3.0**) was studied for features, data and flows. **We take ideas only, never code**: AGPL code would force BookOne to be AGPL.

| Snipe-IT feature | What it does there | BookOne |
|---|---|---|
| Assets (tag, serial, model, status, location, purchase cost/date, supplier, order no., warranty, end of life) | The register | **Adopt and improve.** Each asset also carries its accounts, depreciation, brand and custodian, and is created from the purchase bill |
| Asset models, categories, manufacturers | Templates: an asset gets its fields from its model | **Adopt.** A category gives accounts and depreciation defaults; a model gives the field set and photo |
| Custom fields and fieldsets per model | Extra fields (e.g. IMEI, chassis no.) | **Adopt.** Vehicle: chassis, engine, registration no., licence and insurance expiry. Computer: CPU, RAM. Licence: key, seats |
| Status labels (deployable, pending, undeployable, archived) | Life state | **Adopt**, in plain words: In use, In store, Under repair, Lost, Disposed |
| Locations with parent and manager | Location tree | **Improve.** Company → brand → location → area (floor, room) in one tree, using BookOne's brands and locations |
| Departments, users | Who has it | **Adopt.** The custodian is an employee or a department; a person need not be a BookOne user |
| Check-out / check-in, expected check-in | Lending to people or places | **Adopt** as **Assign / Return** and **Move** |
| Checkout acceptance with EULA and signature | The person confirms receipt | **Adopt** in phase B (owner decision 2026-12-10): the custodian accepts on their phone with a signature |
| Requestable assets, requests | Staff ask for an item | Later |
| Licences with seats, assigned to users or assets | Software tracking | **Adopt and improve.** Licence = digital asset with seats, renewal date, cost spread over time |
| Accessories, consumables | Small items in quantities | **Skip.** BookOne Inventory already does stock |
| Components (parts installed in assets) | RAM in a laptop | **Adopt** as **Parts and upgrades.** A vehicle engine or a laptop SSD can be added, with "capitalise or expense" |
| Kits | Bundles to check out together | Later |
| Maintenances (type, supplier, cost, warranty, start/end) | Repair log | **Adopt and improve.** Posts the cost (expense, or capitalise if it is an upgrade); schedules service by date or odometer |
| Depreciation (straight line, months) | Value over time | **Improve.** Straight line and reducing balance, residual value, start rule, and a ledger that agrees (Section 6) |
| Audits (last/next audit date, quick scan, audit interval) | Verification | **Improve** into **verification rounds** with photos, missing and damaged items, and approved write-offs (Section 7) |
| Labels: QR + Code128, label sheets, field choice | Asset tags | **Adopt.** Section 8 |
| Action log (history), file uploads | Audit trail | **Adopt.** Every event of an asset is kept, with photos and files |
| Import CSV, bulk edit, bulk checkout | Mass work | **Adopt** (phase E) |
| Reports (activity, depreciation, audit, maintenance, unaccepted) | Lists | **Adopt** and add the accounting reports |
| Alerts (expiring licences or warranties, audit due, overdue check-in) | Email alerts | **Adopt** as notifications (phase E) |
| LDAP, SAML, SCIM, OAuth API | Enterprise logins | **Skip** for now |

## 3. Where an asset lives

Each asset has: **company** (the tenant), **brand** (optional), **location** (a BookOne location, which may belong to a brand), **area** (optional: floor, room, vehicle bay), and **custodian** (optional: employee or department).

- A location's brand is used unless the asset says otherwise. A CoreGuard check stops an asset whose brand differs from its location's brand.
- **Moves:**
  - within a location (area to area);
  - between locations of one brand;
  - between brands, which needs approval when brands keep separate books.
- Every move is kept in the history: from, to, by whom, why, date, optional photo.
- **A move between brands posts a brand transfer entry** (owner decision 2026-12-10, section 12): journal lines carry `brand_id`, so without it brand balance sheets would keep the asset under the old brand. The entry is dated the move date and moves the asset at book value between brands on the same accounts: Dr cost (new brand) / Cr cost (old brand) for its cost, Dr accumulated depreciation (old brand) / Cr accumulated depreciation (new brand) for its depreciation to date. It nets to zero for the company: no gain or loss, no profit effect, no tax effect. From the next depreciation month, depreciation is charged to the new brand. Moves within a brand (area to area, location to location) post nothing and are kept in the history only.

## 4. Kinds of assets

| Kind | Examples | Value over time | Extra |
|---|---|---|---|
| Physical: equipment | Chairs, machines, computers | Depreciation | Serial, model, warranty, parts |
| Physical: vehicle | Lorry, car, motorbike | Depreciation | Registration no., chassis, engine; revenue licence, insurance and emission-test expiry; odometer |
| Physical: building or land | Shop, warehouse | Building: depreciation. Land: none | Deed no., address |
| Digital: licence | Office 365 seats, accounting software | Amortisation if owned for over a year; a yearly subscription is a prepaid expense, not an asset | Key, seats, assigned to people or devices, renewal date |
| Digital: website, domain, trademark | Company website, lankabiz.lk | Amortisation, or none if the life is indefinite (expert to confirm) | Renewal date, registrar, login owner (no passwords stored) |
| Low-value item (optional) | Staplers, cheap tools | Expensed at purchase, tracked only | Owner sets the threshold |

**Maintenance, upgrades and parts are for every physical asset, not only vehicles:** machines, generators, air conditioners, computers, kitchen equipment, buildings.
- A category says how its use is measured for service: by date only, kilometres (vehicles), running hours (generators, machines, compressors) or cycles or units produced (presses, printers).
- Any asset can have a service plan (e.g. every 6 months or every 500 hours), a repair log, parts or upgrades, and warranty or AMC (annual maintenance contract) dates with the supplier.
- Vehicles only add their documents (revenue licence, insurance, emission test) on top of the same features.

## 5. Screens and flows

- **Assets list:**
  - search, filters (kind, category, brand, location, custodian, status, due for verification);
  - columns tag, name, location, custodian, status, book value;
  - bulk move, bulk print labels.
- **Asset page**, in tabs:
  - **Overview:** photo, tag, QR, status, where and with whom;
  - **Money:** cost, depreciation to date, book value, monthly schedule, entries;
  - **History:** every event in order;
  - **Photos and files:** invoices, warranty, verification photos;
  - **Maintenance:** done and due;
  - **Parts and upgrades;**
  - **Licences / seats** (digital).
- **New asset:**
  - from a supplier bill or cash purchase: tick "This line is an asset", choose the category and fill the details. One entry, no double work;
  - opening assets: cost, depreciation to date, start date;
  - grouped purchase: "200 chairs" as one asset of 200 units or as 200 tagged assets, user's choice.
- **Assign / return** to a person or department, with optional acceptance and signature.
- **Move** between areas, locations and brands.
- **Maintenance:**
  - for any physical asset: log a service or repair (supplier, cost, meter reading in km, hours or cycles, photos, parts used);
  - schedule the next one (by date, km, running hours or cycles, whichever comes first);
  - warranty and AMC: a repair under warranty or contract costs nothing extra and is linked to it;
  - mark whether it is an upgrade to capitalise.
- **Dispose:** sale (to a customer, with an invoice), scrap, loss or theft, donation. Gain or loss is calculated and posted.
- **Month end:** "Run depreciation for <month>" (also offered by period close). Shows the list before posting.
- **Scan:** a phone camera page. Scanning a tag opens the asset (login required) with quick actions: verify, move, report damage, add photo.

## 6. Accounting

| Event | Entry |
|---|---|
| Buy (bill or cash purchase) | Dr asset cost account (by category), Dr input VAT (if claimable); Cr payables or bank |
| Opening asset | Dr cost, Cr accumulated depreciation, Cr opening balance equity |
| Upgrade or part, capitalised (LKAS 16 subsequent cost) | Dr asset cost; Cr payables or bank. Remaining life or depreciation recalculated from the next month |
| Maintenance (repair, service) | Dr repairs and maintenance expense; Cr payables or bank |
| Depreciation or amortisation, monthly | Dr depreciation or amortisation expense; Cr accumulated depreciation (per category) |
| Write-off (missing, broken) | Dr accumulated depreciation, Dr loss on disposal; Cr asset cost |
| Sale | Dr receivable or bank; Cr output VAT; Dr accumulated depreciation; Cr cost; Dr loss or Cr gain on disposal |
| Revaluation (phase F) | Dr/Cr cost or accumulated depreciation; Cr/Dr revaluation surplus (equity) |
| Prepaid licence (subscription) | Dr prepaid expense; then monthly Dr software expense, Cr prepaid |

- **Depreciation methods:**
  - straight line (default) and reducing balance;
  - residual value;
  - start month: the month after purchase (golden GC-003) or the month of purchase, as a company setting;
  - it stops at residual value and after disposal.
- **Exact cents:** the last month takes exactly what is left, the same rule as VAT returns.
- **Provisions** (owner's request for vehicles and machines): a provision for future maintenance is **not** allowed under LKAS 37 unless there is a present obligation. BookOne offers a **maintenance budget and reminders** instead. Booking a real provision (for example a contract to restore a leased site) is an expert decision, to be confirmed during certification.
- **Tax (phase F):** Sri Lankan capital allowances (Inland Revenue Act No. 24 of 2017) differ from book depreciation. A second "tax book" per asset gives the capital allowance schedule for the income tax return. It does not post to the ledger.

## 7. Verification rounds (yearly asset count)

1. **Start a round:** pick scope (whole company, a brand, locations, categories), a deadline and counters (people). The asset list is frozen at the start.
2. **Count:** counters open the round on a phone and scan each asset's QR or barcode. Each asset:
   - is marked **Found**, **Found somewhere else** (records the actual place), **Damaged** or **Not found**;
   - takes **up to 5 photos** per round (compressed; stored in R2 under the round), with a note;
   - can be shown on a list, without scanning, for small offices.
   - Unknown tags (an asset not on the list) are recorded for review.
3. **Review:** the differences report shows not found, wrong place, damaged and unknown, with photos. For each, the reviewer decides:
   - update location;
   - mark under repair;
   - write off (posts the entry in Section 6);
   - keep looking.
4. **Approve and close:** a manager approves. Write-offs post only on approval, never automatically. The round's report (PDF) with photos and signatures is kept for the auditor.
5. **Reminders:** each asset gets the date of its last verification and when the next is due (company setting: yearly by default).

## 8. Tags, QR codes and barcodes

- **Tag number** per company: prefix + sequence (e.g. `AST-000123`), editable prefix per brand or category. An existing tag can be typed in when assets are imported.
- **QR code** holds a link `https://<host>/a/<code>`. `<code>` is a random short code, not the database id; scanning without login shows nothing. The **Code128 barcode** holds the tag number, for handheld scanners.
- **Labels:** printed from the list or the asset page:
  - choose the fields (company or brand name, tag, name, QR, barcode);
  - sizes for common label printers (e.g. 50×25 mm) and A4 sheets (e.g. 3×8);
  - uses `docs/PRINT_DESIGNS.md`.
- **Re-tag:** a new label when a tag is damaged. The old code is kept in the history and points to the same asset.

## 9. Data (new tables, per company)

| Table | Holds |
|---|---|
| `asset_categories` | name, kind, cost / accumulated depreciation / expense accounts, default method and life, low-value threshold |
| `asset_models` | category, manufacturer, model no., photo, field set |
| `asset_fields`, `asset_field_values` | custom fields per model and their values |
| `assets` | tag, QR code, name, kind, category, model, serial, brand, location, area, custodian, status, purchase document line, supplier, purchase date, cost, residual value, life, method, start month, warranty and expiry dates, last/next verification, disposed at |
| `asset_areas` | areas inside a location |
| `asset_events` | append only: created, assigned, returned, moved, maintenance, upgrade, verified, damaged, disposed, re-tagged. Each has who, when, from/to, note and posting transaction |
| `asset_files` | photos and documents (R2 key, kind, round, event) |
| `asset_depreciation_runs`, `asset_depreciation_lines` | month, asset, amount, transaction. One line per asset per month |
| `asset_maintenance` | asset, type, supplier, cost, meter reading (km, hours or cycles), dates, parts used, warranty or AMC link, capitalised yes/no, next due |
| `asset_service_plans`, `asset_meter_readings` | per asset or category: interval by date and/or meter; readings over time |
| `asset_licence_seats` | licence, assigned to person or device |
| `asset_verification_rounds`, `asset_verification_items` | scope, counters, status; per asset: result, place found, photos, decision, approved by |
| `asset_tax_book` (phase F) | capital allowance schedule |

## 10. CoreGuard (rules and tests before code)

New checks (ids proposed; final ids at build time):

| Check | Severity | Finds |
|---|---|---|
| CG-F01 | critical | The cost of assets in the register differs from the cost accounts in the ledger (per account) |
| CG-F02 | critical | Accumulated depreciation in the register differs from the ledger |
| CG-F03 | high | An asset depreciated twice in a month, depreciated after disposal, below its residual value, or beyond its life |
| CG-F04 | high | A posted month has an active asset without its depreciation (missed run) |
| CG-F05 | high | A bill line both capitalised as an asset and expensed, or an asset without its purchase entry |
| CG-F06 | high | A disposed asset still has cost or depreciation in the register, or no disposal entry |
| CG-F07 | warning | A verification round closed with items still undecided, or write-offs posted without approval |
| CG-F08 | critical | An asset's location, brand or custodian belongs to another company, or brand and location disagree |

Plus:
- **Guards:**
  - `asset_events` and depreciation lines are append only;
  - a posted depreciation month can't be changed in a closed period (existing G05);
  - `cg_depreciation_once`: one line per asset per month.
- **Golden:** GC-003's 4 events (buy, write-off, depreciation May and June) must pass. A new golden company (**GC-013**, e.g. a transport and office services company) covers:
  - a vehicle and a machine (generator by running hours), each with an upgrade and repairs;
  - a sale with a gain;
  - reducing balance;
  - a software licence amortised;
  - a subscription as a prepaid expense;
  - a verification round with a write-off;
  - a move between brands.
  It needs expert certification like the others.
- **Properties:** depreciation over random lives and amounts always adds up to cost minus residual, to the cent. Register and ledger always agree after any sequence of buy, upgrade, depreciation and disposal.

## 11. Build phases

| Phase | Contents | Proves |
|---|---|---|
| A — Accounting core | Categories, register, capitalise from bill or cash purchase, opening assets, monthly depreciation, disposal and write-off, reports, CG-F01–F06 | GC-003 E02, E08b, E14, E19 pass; the ledger agrees with the register |
| B — Where and who | Brands, locations, areas, custodians, assign/return with the custodian's signature, moves (brand transfer entry between brands), history, photos and files, tags, QR and barcodes, labels, scan page, CG-F08 | Assets can be found, labelled and moved |
| C — Verification | Rounds, phone counting, photos per round, differences, approvals and write-offs, report for the auditor, CG-F07 (build detail: section 13) | Yearly verification end to end |
| D — Care and digital | Maintenance, service plans and meter readings for every physical asset, upgrades and parts, warranty and AMC, vehicle documents and expiry reminders, licences with seats, subscriptions | Machines, vehicles and software fully tracked |
| E — Scale | CSV import, bulk actions, notifications, more reports | Large companies |
| F — Tax and value | Capital allowance tax book, revaluation, GC-013 | Tax return support |

Each phase is its own release with a CHG, tests first, and the UI checklist. Screens use registry controls only and `withFormPending`; the scan and verification screens are designed for phones first.

## 12. Decisions for the owner

- ~~Depreciation start?~~ **Decided 2026-12-11:** a company setting (`asset_settings.depreciation_start`, already built in phase A). The default is the month after purchase (GC-003); the month of purchase is the other choice.
- ~~Low-value threshold?~~ **Decided 2026-12-11:** a company setting in Fixed assets settings, default 0 (off). When set (e.g. LKR 50,000), a purchase line on an asset account below it is offered as an expense, with the person choosing. It is never expensed silently. Build it with phase E (CSV import and bulk work).
- ~~Do moves between brands post an entry?~~ **Decided 2026-12-10:** yes, the zero-net brand transfer entry in section 3 (owner asked for advice; recommended because BookOne already reports by brand). Moves within a brand post nothing.
- ~~Custodian signature in phase B or phase D?~~ **Decided 2026-12-10:** phase B. The custodian accepts assigned items on their phone with a signature; the acceptance is kept in the asset history.

## 13. Phase C build: verification rounds (2026-12-11)

Owner: "Start phase C". This refines section 7 for the build. Decisions follow the owner's rule of 2026-12-11: where practice differs, a company setting with the recommendation as default.

### 13.1 States

`counting` → `review` → `closed`, and `counting` or `review` → `cancelled`. Review can go back to counting (more counting is needed). Nothing is posted before **Approve and close**. A cancelled or closed round never changes.

### 13.2 Data (migration 082, tenant RLS, SQL only)

- `asset_settings.verify_every_months` (integer, default 12; 0 = no reminders). Setting.
- `assets.condition` (`good` | `damaged` | `under_repair`, default `good`) and `assets.last_verified_on` (date text, null = never). Next due = (last verified, else acquired) + the setting's months.
- `asset_verification_rounds`: number `AVR-YYYY-0001` per company, name, scope (`brand_id`, `location_ids`, `category_ids`; empty = whole company), deadline, counters (`counter_ids` users; empty = anyone with count access), status, who and when for start, hand-over to review, close or cancel, the approver's typed name and signature file, note.
- `asset_verification_items`: one row per asset **frozen at start** (active assets in scope: tag, name, expected brand, location, area, custodian copied). Then: result (`found` | `elsewhere` | `damaged` | `not_found`), place found (location, area), note, counted by and when; decision, decided by and when; on close the disposal or brand transfer entry it made. **Unknown tags** are rows with no asset and the scanned text.
- Photos: `asset_files.round_id` (photos of an asset taken in a round; at most 5 per asset per round).
- `asset_events.kind` gains `verified` (counted in a closed round) and `condition` (marked damaged or under repair).

### 13.3 Rules (pure, `apps/web/src/lib/asset-verification.ts`)

| Result | Decisions allowed at review | Default |
|---|---|---|
| Found | — (confirmed) | confirmed |
| Found somewhere else | **Update location** (moves the asset; between brands this posts the brand transfer entry at book value), **Leave as recorded** | none: the reviewer chooses |
| Damaged | **Mark under repair**, **Keep using** (condition damaged), **Write off** | none |
| Not found | **Write off**, **Keep looking** (not verified, stays due) | none |
| Unknown tag | **Noted** (add it to the register separately) | none |

- A round goes to review only when every item has a result. "Mark the rest not found" sets the uncounted ones in one step.
- A round closes only when every difference has a decision.
- **Write-off** posts the disposal entry of section 6 (kind `write_off`, all units, dated the close date) through the same code as Disposals. It is refused, and nothing in the round posts, if the asset's depreciation is not run up to the month before, the month is closed, or the asset changed since the start (moved, disposed, re-tagged): the reviewer fixes that first.
- Counted assets get `last_verified_on` = close date and a `verified` event; "Keep looking" items do not.
- Owner and staff separation: someone who counted in the round cannot approve it, except the company owner (recorded), like stocktakes.

### 13.4 Screens

- **Fixed assets → Verification** (`/assets/verification`), ScreenTabs: **In progress**, **Closed**, **Cancelled**, **Due** (assets due or overdue for verification, with the next due date). Button **Start a round**.
- **Start a round**: name, scope (brand, locations, categories), deadline, counters. Shows how many assets will be counted.
- **Round page** tabs: **Count** (list with search and scan, result buttons, place found, note, photos; works on a phone), **Differences** (review and decisions, with photos), **Summary** (counts by result, who counted, what will post), **History**. Actions: Hand over for review, Back to counting, Approve and close (signature pad and name), Cancel.
- **Report for the auditor** (`/assets/verification/[id]/report`, print or save as PDF): scope, dates, counters, results, differences and decisions with photos, entries posted, approver's name and signature.
- Asset page: condition, last verified, next due, and the rounds it was in. Register: filter **Due for verification**. Scan page: when a round is open, the scanned asset can be counted in it.
- Dashboard reminder: **Assets due for verification** and **Verification rounds past their deadline**, like Stocktakes due.

### 13.5 Permissions

`assets.verification.count` (count in rounds, no other asset writes) and `assets.verification.approve` (approve and close; posts write-offs and transfers). Starting, reviewing and cancelling need `assets.register.write`.

### 13.6 CoreGuard (rules before code)

- **Guard G19** (migration 082):
  - rounds and items are never deleted;
  - status moves only along 13.1;
  - a closed or cancelled round and its items never change;
  - an item's asset and frozen copy never change;
  - a result or decision must be one the table in 13.3 allows;
  - a round closes only when every item has a result and every difference a decision;
  - a write-off or update-location decision on a closed round names its entry, and the asset is disposed or at the place found;
  - everything named belongs to the company.
- **CG-F07** (warning, as in section 10), revision 1:
  - a closed round with an item without a result or decision;
  - a write-off decision whose asset is not disposed by a write-off on or before the close date;
  - an asset disposal of kind write-off that points to a round item of a round that is not closed;
  - an asset whose `last_verified_on` is after any round closed for it, or set with no closed round.
- Financial surface: `lib/asset-verification.ts`, `lib/asset-writes.ts` (disposal and move shared by Disposals, Move and verification), `actions/asset-verification.ts`.

### 13.7 Tests

- Pure:
  - decisions allowed per result;
  - can hand over and can close;
  - next due date;
  - round numbering;
  - the summary.
- Database (G19): every refusal in 13.6, and the maintenance bypass.
- Writer (Postgres, `COREGUARD_PILOT=1`):
  - start freezes the list;
  - count;
  - hand over;
  - close posts a write-off equal to the Disposals entry, and updates a location within a brand and across brands (transfer);
  - Keep looking is not verified;
  - a counter cannot approve;
  - nothing posts when one write-off is refused;
  - Sentinel is clean after each.
- Detector cases for CG-F07.

### 13.8 AgentBridge

Read only: `list_asset_verifications` (rounds with status, counts by result and the differences) under the existing assets read ability. No tool counts, decides or closes.
