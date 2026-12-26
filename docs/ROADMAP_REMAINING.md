# BookOne — remaining product work (after Phase 5 + switcher)

> Last updated: 2026-12-25. Owner order: the report bundle (21 and 19 built in v2.100.0, 14 in v2.101.0, 20 in v2.102.0), then the partner marketplace (12, P4), then online shops (17, 8, rest of 11). The launch now waits for the owner's steps: `PRODUCTION_LAUNCH_PLAN.md` section 8. Next to build: item 12, P4 (marketplace).  
> Companion: `ENTITY_TIERS_AND_TAX_ARCHITECTURE.md`, `ENTITY_UX_FLOWS.md`

## Next, in this order (owner decision 2026-12-08, after v2.46.0)

All 12 golden companies match their answer keys (v2.46.0). The keys are still drafts. The v2.62.0 replay: 235 events pass, 0 differences, 101 wait for features not built yet (GC-011's five loyalty events and the two sales after them now run).

| # | Work | Kind | Golden events it unlocks | Design |
|---|---|---|---|---|
| 1 | **Expert certification** of the golden companies (invite experts, reviewer accounts with qualifications, approve each event with citations, standards library, sign-off) | Control room + review area | Certifies all 334 events and 55 CA questions | `EXPERT_CERTIFICATION_DESIGN.md` |
| 1b | Browser check of v2.46.0 on staging (advance VAT, freight VAT, POS mixed tender, hire deposit, discount credit note, supplier rebate) | Test | — | `docs/changes/CHG-20261208-golden-gaps.md` |
| 2 | Cheque management (post-dated cheques, dishonour) | Core: receipts, payments, bank | GC-010: 4 | `CHEQUE_MANAGEMENT_DESIGN.md` |
| 2b | **Inventory stocktake** (owner brief 2026-12-09): A count and review with a database movement hold (v2.50.0); B approve and apply shortages, surpluses, transfers, damaged stock and write-downs; C schedules, campaigns, scanners; D assistant and AgentBridge read tools | Core: inventory, stock value | New stocktake events (B) | `STOCKTAKE_DESIGN.md` |
| 3 | Withholding tax on payments | Core: payments, tax | GC-006: 4 | `WITHHOLDING_TAX_DESIGN.md` |
| 4 | **Assets module** (register, depreciation, tags/QR/barcodes, moves across brands and locations, verification rounds with photos, maintenance and upgrades, licences) | Separate module, switchable | GC-003: 4, new GC-013 | `ASSETS_MODULE_DESIGN.md` |
| 5 | Input VAT apportionment | Core: tax | GC-011, GC-012: 8 | `INPUT_VAT_APPORTIONMENT_DESIGN.md` |
| 6 | Deferred revenue. **Built in v2.106.0**: Sales → Deferred revenue, G21, CG-A14, CG-A15 | Core: sales | GC-006: 0 left | `DEFERRED_REVENUE_DESIGN.md` |
| 7 | Loyalty points | Core: POS | GC-011: 5 | `LOYALTY_POINTS_DESIGN.md` |
| 8 | E-commerce settlement (gateway, courier COD). **Built in v2.105.0**: E-commerce → Payouts, chargebacks, G23, CG-A18, CG-A19 | Core: commerce, bank | GC-005: 0 left | `ECOMMERCE_SETTLEMENT_DESIGN.md` |
| 9 | Foreign currency. **Built in v2.106.0**: invoices, bills, payments and month end; G34, CG-A20, CG-A21, CG-A22. Left: bank accounts, advances, cheques and the till in another currency | Core: all money screens | GC-006: 0 left; GC-008: 4, waiting for manufacturing | `FOREIGN_CURRENCY_DESIGN.md` |
| 10 | Industry modules, when a customer needs them: manufacturing and job costing, restaurant, hotel, property sales | Separate modules | GC-007/008: 16, GC-009: 13, GC-004: 12, GC-012: 13 | to write |
| 11 | **Tax and E-commerce menus, and brand websites** (one Tax menu; CommerceBridge as its own E-commerce module split into screens; a shop website per brand from BookOne's template library on `{site}.bookone.lk` or the brand's own domain through Cloudflare for SaaS; COD and bank transfer, cards with item 8) | Menus, E-commerce module, new storefront app | none (no new posting) | `TAX_ECOMMERCE_WEBSITES_DESIGN.md`; R1 (menus, module, redirects) built in v2.66.0; R2a (migration 089, G25, CG-C01, CG-C02, price quote, site names) in v2.67.0; R2b (E-commerce → Websites: list, New website, site editor; publishing waits for R2d) in v2.68.0; R2c (Storefront API, checkout, staff confirmation; delivery fees now posted to 4050) in v2.69.0; VAT on website delivery fees as a setting (default on) in v2.70.0; R2d (apps/storefront template 1, search, preview links, `__Host-` ERP cookie, storefront image and stack service) in v2.71.0; R3, R4 to come; **R3 (own web addresses) and R4 (card payments through the brand's own PayHere) built in v2.105.0**, migration 124, CG-C04. Neither was tried against the real Cloudflare or PayHere yet; needs the owner's set-up (`PRODUCTION_SETUP.md` section 8) |
| 12 | **Partner programme** (referrers with lifetime commission, support partners, resellers, and a services marketplace where customers pay partner firms directly; platform billing, two-factor sign-in and access grants as foundations) | New Partner Hub app, platform billing, ERP Services menu | GC-014 proposed (BookOne platform company) | `PARTNER_PROGRAMME_DESIGN.md`; one licence (LKR 7,500, partners 5,000), add-ons and AI credits decided 2026-12-18; P0a access gate built (v2.72.0); P0b prices, subscriptions and trials built (v2.73.0, migration 096); P0c invoices, payments and dunning built (v2.74.0, migration 097); AI credits built (v2.75.0, migration 098); two-factor sign-in built (v2.76.0, migration 099; operator setting and skip v2.78.0, migration 101); notifications, partner registry, Partner Hub (`/hub`) and Control Room → Partners built (v2.79.0, migration 102); referral codes, links, leads, attribution, disputes and the commission ledger built (v2.80.0, migration 103); pricing and costing record PC-2 (`docs/pricing/`, v2.80.2–2.80.3); monthly booking as purchase bills in the billing company, payout runs with withholding, bank file, returned transfers, holds and CSV statements built (v2.83.0, migration 104, slice 3a); welcome discount, fraud review, commission adjustments and PDF statements built (v2.84.0, migration 105, slice 3b); VAT-registered partners' commission invoices and bank file layouts wait for outside answers (slice 3c); P2 access and support built (v2.85.0–2.87.0); P3 resellers built (v2.88.0, v2.98.0); **P4 the services marketplace, with quotes of P5, built (v2.103.0, migration 120, G28, CG-R07); it stays closed until the lawyer and accountant have read it**; left: the rest of P5 (ranking, public directory, academy, partner API), payment on account, other gateways |
| 13 | **New company onboarding** (owner brief 2026-12-20): a setup questionnaire after sign-up and a Setup checklist (kind of business, financial year, VAT and withholding, what is sold, stock costing with a worked example, brands, locations and departments, accounts, banks, opening balances, go-live), a path for each kind of company, and a video series in English with Sinhala subtitles from BookOne's own video engine | Onboarding, help, video engine | none | `ONBOARDING_DESIGN.md`; decisions D1–D8 taken 2026-12-21 (FIFO default built in v2.82.0; computer voice; Bunny Stream; VAT, WHT, CIT and SSCL; facts checked by the experts as OB-01–OB-08; partnerships open); releases O1–O4 to come |
| 14 | **Done: DP1 (v2.99.0), DP2 (v2.100.0), DP3 (v2.101.0).** Left: golden events for departments, which need certified amounts. **Departments** (cost centres, owner decision D2 2026-12-21): an optional department on income and expense lines with defaults, required rules, profit and loss by department (and by brand and location), reclassification; QuickBooks classes / Sage departments style | Core: ledger lines, every posting path, reports | new department events (proposed GC-006) | `DEPARTMENTS_DESIGN.md` (guards G-D1–G-D3, checks CG-D01–CG-D05; releases DP1–DP3) |
| 15 | **Production launch on `bookone.lk`** (owner 2026-12-23): `app.bookone.lk` on its own VPS behind a Cloudflare Tunnel, main website on Cloudflare Pages from its own repository, shops later on their own VPS and domain | Infrastructure | none | `PRODUCTION_LAUNCH_PLAN.md` (phases L1–L6; decisions L-D1–L-D5 to confirm) |
| 16 | **Tax invoice in the gazetted format** (owner 2026-12-23): **built in v2.92.0** (numbers as `26JUL_BR03_1`, date of supply, POS receipts, guard G29, check CG-T06). **Done in v2.93.0:** exempt goods are refused on a tax invoice, and a mixed till bill is a sales receipt (guard G30) | Core: sales, tax, prints | 110, 111 | `docs/changes/CHG-20261223-tax-invoice-number.md`, `CHG-20261224-exempt-goods-and-legal-pages.md` |
| 17 | **Built in v2.105.0.** **Website orders with VAT-exempt goods** (found 2026-12-24): the shop's price and quote charge VAT on exempt goods when the company is VAT-registered, and such an order is then held because it cannot be a tax invoice. The quote needs each product's tax status, VAT on the taxable part only, and a commercial invoice when a basket holds exempt goods. Needed before shops open (L5) | Core: commerce quote, storefront, order posting | proposed with the design | `packages/commerce/src/storefront-quote.ts` |
| 18 | **Moving a running business into BookOne** (owner 2026-12-24): fill in the past in date order from the last year end, then count items with the stocktake. S1 opening stock date **built in v2.94.0**; S2 product import (CSV and Excel) **built in v2.95.0**; S3 original paper numbers on past invoices **built in v2.96.0**; S4 general journal **built in v2.97.0**, with a help guide for companies moving in. All four are built; next is the owner's trial with April. An item-by-item counting mode is parked: it would change shared sales code | Core: inventory, sales, purchases, ledger | GC-001 E03 now sends its date | `MOVE_IN_DESIGN.md` |
| 19 | **Done (v2.99.0 and v2.100.0).** Profit or loss and the general ledger list are filtered; the expense, sales and stock reports are not yet. **Reports by brand, location and department** (owner 2026-12-24: required). Today no report splits by brand or location, only the dashboard filters by them. Two parts: (a) every income and expense line carries its brand and location (now the location is mostly on the entry only, and the brand is often missing; a check finds lines without one); (b) profit and loss with a column for each brand, location or department and one for what has none, adding up to the company total, and the same filter on the general ledger and the account, expense, sales and stock reports. Built together with item 14 (DP1 and DP2) | Core: posting paths, reports | with item 14 | `DEPARTMENTS_DESIGN.md` sections 5 and 10 |
| 20 | **Built in v2.102.0 (FS1 to FS3).** Left: the expert's answers and a certified golden company. **Financial statements under SLFRS 18** (owner 2026-12-24), in place of the LKAS 1 layout: operating, investing and financing categories, two required subtotals, interest in the cash flow statement, goodwill, restated comparative. The accounting standard becomes a company setting, because SLFRS for SMEs is a separate standard. **It applies from 1 January 2027 (owner, 2026-12-25)** | Core: reports, chart of accounts | new events, to certify | `SLFRS18_PRESENTATION_DESIGN.md` |
| 21 | **Done (v2.100.0).** **Database rules missing on real installations** (found 2026-12-24): the schema push makes tables before the migrations, so `CHECK` rules inside `CREATE TABLE IF NOT EXISTS` were never added for cheques, stocktakes, advances, opening balance runs and rental kits. Check existing rows, add the rules by name, and add a lab check that compares each rule written in a migration with the database | Database, no screen | — | `changes/CHG-20261225-missing-database-rules.md` |
| 22 | **Done (v2.99.1).** **"Today" is the UTC day in many places** (found 2026-12-25): about 50 forms and actions, POS sales, reversals, rental money and cheques among them, take today from UTC. From 00:00 to 05:30 in Sri Lanka that is yesterday, so a default date can fall in the wrong day, month or tax period. Use one shared "today" in the company's time zone, with a test at 00:30 Sri Lanka time on the first of a month | Dates on entries | — | `changes/CHG-20261225-sri-lankan-day.md` |
| 23 | **S1 to S3 built in v2.104.0. Left: S4 (needs a date from the owner) and S5.** **Server page in Control Room** (owner 2026-12-26): requests per second, p50, p95 and p99, slowest pages, processor, memory, disk and database connections, each with what it likely means and what to do, one answer to "do I need to scale?", and emails. S1 measure, S2 the page, S3 warnings, S4 load test and scaling guide, S5 a second web copy | Control Room, web app start-up, platform tables | none (no posting) | `SERVER_MONITORING_DESIGN.md` |

Items 1 and 1b are done (v2.47.0–v2.47.3, checked on staging). Item 2 is built in v2.48.0 and checked on staging (v2.48.1, layout fixes v2.48.2). Item 2b Releases A and B are built (v2.50.0, v2.51.0–v2.51.3) and a posting was checked on staging; Releases C and D are later. Stock Levels values FIFO stock by its own lots (v2.51.4). Item 3 is built in v2.52.0 (its two database checks are added on production-style starts in v2.53.0; staging check pending). Item 4 phase A (register, depreciation, disposals, CG-F01–F06, GC-003 asset events) is built in v2.53.0, with its own Fixed assets menu from v2.53.1; phase B (places, custodians with signatures, brand transfers, photos and files, QR and barcode labels, scan page) in v2.55.0–v2.56.0, checked on staging; phase C (verification rounds, migration 082, G19, CG-F07) in v2.61.0; phases D to F are later. Item 7 loyalty points is built in v2.62.0 (migration 085, G22, CG-A16, CG-A17; GC-011's five loyalty events pass; staging check pending). Item 5 input VAT apportionment is built in v2.65.0 (migration 083, G20, CG-T04, CG-T05, CG-T02 revision 2; the eight GC-011 and GC-012 apportionment events pass; staging check pending). The BookOne design system (UI rule book, `design-system.test.ts`) applies to every new screen from v2.57.0. Cheques issued to suppliers, printing, VAT on debit notes and two-step clearing are later items.

### Tax invoice format, gazette 2481/22 (owner 2026-12-23)

Built in v2.92.0; rules, choices and evidence in `docs/changes/CHG-20261223-tax-invoice-number.md`. The gazette's example is `26JUL_BR03_1`, with underscores; earlier notes that said hyphens were wrong.

Rule 4.2 (only supplies subject to VAT on a tax invoice) is built in v2.93.0: a sales invoice is refused, a mixed till bill prints as a sales receipt. Website orders are item 17. After v2.92.0 or later is live, set `taxInvoiceNumberReady` in the website's `site.config.mjs` to true.

### Demo access for prospects (owner request 2026-12-23)

Planned in `docs/DEMO_ACCESS_DESIGN.md`, decisions confirmed; runs at `demo.bookone.lk` on the staging VPS: a visitor asks on the website and gets their own copy of a demo company, with its own demo shop, erased after 24 hours. Slices D0 (trial of copy and erase), D1 (books), D2 (shop, after launch phase L5), D3 (follow-up). D1 comes after launch phase L3.

### Design docs for items 5–8 (2026-12-11)

Owner: "write all four design docs first, then build them one at a time". Written 2026-12-11. Item 7 built in v2.62.0, item 5 in v2.65.0; items 6 and 8 not built yet.

| # | Design | Migration | DB guard | Sentinel checks | New accounts |
|---|---|---|---|---|---|
| 5 | `INPUT_VAT_APPORTIONMENT_DESIGN.md` | 083 | G20 | CG-T04, CG-T05; CG-T02 revision 2 | 6970 |
| 6 | `DEFERRED_REVENUE_DESIGN.md` | 084 | G21 | CG-A14, CG-A15 | 2420 |
| 7 | `LOYALTY_POINTS_DESIGN.md` | 085 | G22 | CG-A16, CG-A17 | 2430, 4070 |
| 8 | `ECOMMERCE_SETTLEMENT_DESIGN.md` | 086 | G23 | CG-A18, CG-A19; CG-T02 extended | clearing in 1201–1299 |
| 9 | `AI_AGENTS_DESIGN.md` (AI panel, Ask the books, reconciliation agent) | 087 | G24 | CG-X01–X03 (proposed) | none |
| 11 | `TAX_ECOMMERCE_WEBSITES_DESIGN.md` (Tax and E-commerce menus, brand websites) | 089 | G25 | CG-C01, CG-C02 (new family C, commerce) | none |
| 12 | `PARTNER_PROGRAMME_DESIGN.md` (platform billing, referrals, access grants and support, resellers, marketplace) | 090 (access gate), 096 (billing); more as needed | G26, G27, G28 | CG-R01–R08 (new family R, partners) | in the platform billing company only |

The numbers are reserved in this order. Fixed assets phase C, built first, takes migration 082 and guard G19 (2026-12-11), so items 5–8 moved up by one. If an item is built out of order, it keeps its own numbers, and the next free migration is used only if a number is already taken.

Points that cut across the four:

- **Order.** GC-011 E14 and E18 (item 5) need the May and June sales E13 and E17, which wait on loyalty points (item 7). Item 5 can ship with E05a, E05b and all GC-012 events passing, and the rest pass when item 7 lands. Building item 7 before item 5 avoids this.
- **CG-T02 is changed twice.** Item 5 (blocked VAT left out of the document side) and item 8 (VAT on courier and gateway fees with no purchase document) both change it. Build them as revision 2 and revision 3, never in parallel.
- **Golden scenario inputs.** E03 (item 6) and E06, E07 and E14 of GC-005 (item 8) give only raw journal lines, so the replay needs structured inputs (schedule months, settled orders). Changing the scenario files needs your approval, because the expected values do not change.
- **Accountant questions.** Every doc depends on answers that are still open: GC-006 CA-Q2 (VAT timing on up-front invoices), GC-011 CA-Q2, Q3 and Q4 (apportionment, points at face value, VAT when points pay), GC-012 CA-Q3, GC-005 CA-Q1 and Q2 (when sales are recognised, VAT on gateway fees). The answer keys are still drafts.
- **Owner decisions, taken 2026-12-11.** The owner accepted the recommendations. Where Sri Lankan practice allows more than one approach, it is a company setting with the recommendation as the default (section 12 of each doc, and the two fixed-assets questions). The golden answer keys pass on the defaults. Accountant questions stay open; each one is either a setting or flagged for confirmation.
- **Build order (2026-12-11):** fixed assets phase C (verification), then item 7 loyalty points, item 5 input VAT apportionment, item 6 deferred revenue and item 8 online shop settlement. Each is its own release.
- **AI-native BookOne (item 9, 2026-12-11):** designed in `AI_AGENTS_DESIGN.md`: the right-side AI panel with chat history and sessions, Ask the books (read only) and the reconciliation agent (suggests cases; people confirm). Releases A and B are built together. Owner decision (D2, changed 2026-12-11): built **before** items 5, 6 and 8, so the order is now loyalty points (done, v2.62.x), AI Releases A and B, then items 5, 6 and 8. It keeps migration 087 and guard G24; items 5, 6 and 8 keep 083/G20, 084/G21 and 086/G23. Each of them adds one Ask-the-books read tool when it lands. Owner decision (D1): Anthropic, OpenAI, DeepSeek and OpenRouter through BookOne's own adapters (no frameworks), managed by the super admin in Control Room → AI.

### Definition of done for every item (owner decision 2026-12-08)

An item is finished only when all of these are in the same change or its follow-up commits:

| Part | What it means |
|---|---|
| **Design** | A design document in `docs/` before code: data, postings, states, screens, what is out of scope |
| **CoreGuard** | Rules first (Rule Zero): new or changed Sentinel checks and DB guards with detector cases, registered everywhere (ratchet, registry test, error map, labels, `KNOWN_ERRORS.md`, `IMPLEMENTATION_GUIDE.md`), and the financial surface list updated |
| **Tests** | Failing tests before code: pure posting tests in `@bookone/accounting`, database tests for guards and writers, and the item's golden events taken off "waiting" and passing in the golden replay to the cent |
| **AgentBridge** | What an AI agent may do with the feature through the API and MCP: read tools for lists and status; draft or propose tools where a person still approves; never posting on its own. Abilities and scopes documented in `docs/AGENT_BRIDGE.md` and the developer docs |
| **ERP docs** | In-depth user pages in `apps/web/content/docs` (what it is, when to use it, step by step, what it posts, mistakes and how to undo them) plus the developer page for its API tools |
| **UI test** | The screens checked in a browser at 1920, 1366×768 and tablet, including overlaps, misalignment and controls too close to an edge; registry controls only; the UI checklist in the CHG |
| **Release** | CHG with a CoreGuard impact section, TASK_LOG and PROJECT_STATUS, version bump, lint, type check and the full test suite green, push to master, CI green, checked on staging |

### Future industry modules (separate, switchable per company)

Built when a real customer needs them, each with its own design document first. Their golden companies already exist and wait for them.

| Module | Covers | Builds on | Golden |
|---|---|---|---|
| **Manufacturing** (with job costing and subcontracting) | Bills of materials, production orders, work in progress, overhead absorption, by-products and scrap, job cost sheets, subcontract (CMT) work | Inventory (FIFO lots), purchases | GC-007 (12 events), GC-008 (4) |
| **Restaurant** | Tables and kitchen orders, menu recipes that use stock, service charge, delivery-platform settlement (e.g. Uber Eats, PickMe Food), stock-count costing | POS | GC-009 (13) |
| **Hotel** | Rooms and bookings, guest folios, night audit, service charge, Tourism Development Levy, advance deposits, OTA commissions | Advances (with VAT), POS, rental bookings | GC-004 (12) |
| **Property sales** | Projects, units and plots, reservations and bookings, instalments, revenue on transfer (deed), VAT on property, apportionment | Advances, input VAT apportionment (item 5) | GC-012 (13) |

---

## Product model (4 registration shapes)

| Kind | Who | Primary UI |
|------|-----|------------|
| **Personal** | Individuals | Cashbook only |
| **Sole prop lite** | Me + shop, simple | Cashbook · Personal \| Business |
| **Sole prop full** | Same legal sole, full ops | **Full ERP + Cashbook** (still Personal \| Business on cashbook) |
| **Company (Pvt Ltd)** | Incorporated | Full ERP only (no personal domain) |

**Important:** Sole prop full is **not** a Pvt Ltd. Personal books remain required for tax. Domain switcher stays on cashbook; ERP is for business operations (stock/POS/etc.).

---

## Shipped recently

- Phases 1–5 core (data, onboarding, personal, sole lite, lifecycle)
- Workspace **switcher** (memberships, including archived sole after incorporate)
- Control Room **Type** column (Personal / Sole lite|full / Company / Pending)
- Sole full: **Cashbook** nav item + cashbook **Full ERP** link

---

## Tenant portable archive (phases 1–5 shipped)

See `docs/TENANT_BACKUP_ARCHIVE.md`. Owner download of paired encrypted data + S3 files packs is live at **Company → Backup**. Data restore into an empty new company shipped in v2.4.0. Files pack apply, schema transformers (identity at v1), and the 30-day in-app reminder shipped in v2.5.0. Does not replace operator off-site Postgres/MinIO backups.

## Phase 6 — Tax depth (next major product)

| Item | Notes |
|------|--------|
| Versioned IIT pack (e.g. 2025/26) | JSON/TS pack, not hardcoded UI |
| Personal year summary schedules | Employment / other income / expenses |
| Sole combined IIT view | Personal domain + business domain → payable overview |
| Accountant export pack v1 | Beyond CSV: PDF/zip of schedules |
| Company CIT path | Later; do not force into IIT adapter |

**Does not block** ops features (AR settlement, import, Control Room polish).

---

## Other system needs (priority order)

### P0 — correctness / admin

1. ~~Control Room entity type on companies & users~~ (this pass)  
2. ~~Workspace switcher~~ (this pass)  
3. Super admin always sees Control Room even if home tenant is personal  
4. Linked **collect / pay** for lite Invoice/Bill (AR/AP settlement against cashbook Money In/Out)

### P1 — sole & personal depth

5. Excel/CSV **import** wizard  
6. Period picker polish + search on sheet  
7. Account nicknames in settings  
8. Optional multi-line lite invoice  

### P2 — platform

9. Control Room create company with entity kind choice  
10. Metrics by entity kind on Control Room overview  
11. Switcher / impersonate for support (careful): replaced by access grants, `PARTNER_PROGRAMME_DESIGN.md` section 8  

### P3 — quality

12. E2E personal / sole / lifecycle / switcher (when ready)  
13. Version banner / health for multi-workspace users  

---

## Sole full UX (locked)

```
ERP sidebar
  Accounting
    Simple Entry
    Cashbook  ← Personal | Business domains live here
    Dashboard…
  Sales / Purchase / Inventory / POS  ← business modules
```

Cashbook header: **Full ERP** when capability = full.  
Settings: Open full BookOne + lifecycle cards.

---

## Incorporate vs sole full

| Action | Legal | Personal books |
|--------|-------|----------------|
| Sole lite → full | Still sole prop | **Yes** (cashbook personal domain) |
| Sole → incorporate | **New** Pvt Ltd tenant | No personal domain on company; sole **archived** (switcher can open for history) |
