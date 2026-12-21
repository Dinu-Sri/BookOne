# New company onboarding: setup questionnaire and video series (design)

> Status: design, not built. Written 2026-12-20 (v2.81.1) from the owner's brief; owner decisions D1–D8 recorded 2026-12-21 (v2.82.0, section 12). D1 is built.
> Owner's brief: a new company must be able to set BookOne up by itself. Give it an easy guide, as a video series with Sinhala and English subtitles, built with our own video engine. Plan what is essential, what comes first, based on accounting standards and Sri Lankan tax, for every kind of company, hybrids included.

## 1. The problem

Today a new company answers one question at sign-up, "What are you using BookOne for?" (cashbook and simple invoices, or stock and POS), and lands in a full ERP. Every other choice is left to it, spread over Company, Tax, Inventory, Sales and Purchase settings. Several of those choices are hard or impossible to change once the books have entries, and a few defaults are wrong for many companies (section 2). A small business owner does not know which to set, in what order, or why.

Videos alone will not fix this: people skip them, and a video cannot set anything. So the design has two halves that share one plan:

1. **A setup questionnaire in BookOne** (section 4): plain-language questions with examples. Each answer sets the matching settings to the recommended value, and links to the short video that explains it.
2. **A video series** (section 9) in the same order, with a path for each kind of company (section 6), made by our own engine (section 10) so it can be re-recorded whenever a screen changes.

Both follow the same setup order (section 5), and the help pages under `apps/web/content/docs/getting-started` follow it too.

## 2. What BookOne has today (checked 2026-12-20)

| Area | Today | Where |
|---|---|---|
| Kind of company | `entity_kind`: personal, sole proprietor (lite or full), company | `docs/ENTITY_TIERS_AND_TAX_ARCHITECTURE.md`, `tenants.entity_kind` |
| Sign-up question | Only "cashbook + lite invoice" or "full business modules" | `apps/web/src/components/onboarding/onboarding-client.tsx` |
| Company details | Legal and trading name, country, currency, time zone, address | Company → Details |
| Tax | TIN, VAT number, SVAT, tax office; VAT registered, rate, export rate; input VAT and apportionment; withholding tax | Tax menu |
| What is sold | Product types `physical` (counted, cost of sales), `digital` (sold, not counted), `service`, `rental` (counted, no cost of sales) | `packages/db/src/schema/inventory.ts` |
| Stock costing | `last` (last cost), `average` (weighted average), `fifo` (FIFO lots). Default was `last`; **new companies start on FIFO from v2.82.0** (D1) | Company → Inventory settings |
| Negative stock | allow or block | Inventory settings |
| Organisation | Brands; locations (each may belong to a brand); a website sells for one brand | Company → Brands, Locations |
| Departments | **None yet.** Decided to build (D2): `docs/DEPARTMENTS_DESIGN.md` | — |
| Chart of accounts | One seeded chart with protected control accounts (receivables, payables, VAT, inventory, bank, cash); own accounts can be added; opening balances by form or CSV | `docs/CHART_OF_ACCOUNTS.md` |
| Help pages | Company setup page lists the settings, but not the order or the reasons | `getting-started/company-setup.mdx` |

Three findings the series must not hide:

1. **Last cost is not an allowed stock costing method.** LKAS 2 (Sri Lanka's standard, based on IAS 2) allows FIFO, weighted average and, for items that are not interchangeable, specific identification. **LIFO ("first in, last out") is not allowed** and BookOne does not offer it. Last cost was BookOne's default. Fixed in v2.82.0 (D1): new companies start on FIFO, the settings screen labels last cost "not compliant" with LKAS 2 paragraphs 23 to 27 (SLFRS for SMEs 13.18), and CoreGuard check CG-I09 warns a company that holds stock on last cost. Existing companies keep their method: changing it silently would revalue their stock.
2. **There are no departments.** Section 7; decided to build them (D2).
3. **Some choices are "decide once"** (section 5): the financial year, the VAT registration date, the costing method after the first stock movement, the start date and opening balances, and the brand and location layout once documents carry them.

## 3. Principles

- **Ask about the business, not the settings.** "Do customers deduct tax when they pay you?" rather than "Withholding tax receivable: on/off".
- **Every question has an example** a Sri Lankan owner recognises (a hardware shop, a tuition class, a phone shop with repairs, an online course website).
- **The recommendation is the default** (owner rule: several valid approaches become a company setting with the recommendation as the default). The questionnaire shows it, says why, and lets the company pick another valid option.
- **Decide-once items come first and say so**, with what changing them later costs.
- **Nothing is posted by the questionnaire.** It sets settings and creates structure (brands, locations, accounts); opening balances and stock are entered by a person and reviewed (CoreGuard rules apply as for any entry).
- **One plan, three surfaces**: questionnaire, videos and help pages use the same steps, names and order, so a video never shows a step the questionnaire skipped.
- **Every path ends with a first real transaction done together** (a sale, a purchase, a payment), then a check that the reports show it.

## 4. The setup questionnaire

Shown after sign-up (replacing today's single question) and kept as **Company → Setup checklist** until every step is done. Each step has: the question, examples, the answer choices with the recommended one marked, what the answer sets, whether it is decide-once, and its video.

### Step 1. Who is this business? (decide once)

- **Question:** "What kind of business is this?"
- **Choices:** a private limited company or other company; a sole proprietor (one person's business, taxed with that person); a partnership; personal books only.
- **Examples:** "Perera Hardware (Pvt) Ltd" is a company. "Nimal's tuition class" run in his own name is a sole proprietor. Two friends running a printing shop without a company is a partnership.
- **Sets:** `entity_kind`, the chart of accounts pack, which menus show (personal books for sole proprietors).
- **Also asks:** legal and trading name, business registration number, address, phone, logo.
- **Open:** partnerships have no entity kind today (decision D5).

### Step 2. Your financial year and start date (decide once)

- **Question:** "When does your financial year start?" and "From which date do you want BookOne to keep your books?"
- **Recommended:** 1 April to 31 March (the Sri Lankan tax year) unless the company's year differs. Start date: the first day of a month, best the first day of the financial year, so opening balances come from a closed set of accounts.
- **Example:** a company starting in the middle of the year (say 1 October) enters what it owned and owed at the end of 30 September as opening balances (step 9).
- **Sets:** financial year, the opening balance date, the first open period.

### Step 3. Tax (decide once for the VAT registration date)

Three questions, each with a "Not sure" answer that explains how to find out (the business registration letter, the VAT certificate, the IRD website).

1. **VAT.** "Are you registered for VAT?" If yes: VAT number, registration date, and whether any sales are exports or zero-rated. VAT is 18 % at the time of writing; registration is required above a turnover threshold that IRD changes from time to time, so the screen links to IRD for the current figure instead of hard-coding it.
   - **Example:** a hardware shop selling LKR 8 million a month is registered and charges VAT on every invoice. A home bakery selling LKR 300,000 a month is not registered and must not show VAT on its bills.
   - **Sets:** VAT registered, rate, export rate, tax invoice wording, input VAT on purchases (a non-registered company puts VAT on purchases into the cost, not into a VAT account).
2. **Withholding tax.** "Do customers deduct tax from what they pay you?" and "Do you deduct tax from what you pay others (rent, service providers)?"
   - **Example:** a consulting firm paid by a large company receives 95 % and a withholding certificate for 5 % (illustrative rate: the screen shows the current rates from the withholding settings).
   - **Sets:** withholding tax settings.
3. **Other taxes.** SSCL and any SVAT effect on existing customers: decision D6 (whether BookOne covers them now).

### Step 4. What do you sell?

- **Question:** "What does your business sell?" Tick every one that applies; ticking more than one is a hybrid business and is normal.

| Choice | Example | In BookOne |
|---|---|---|
| **Goods you keep in stock** | Paint, phones, rice, spare parts, clothes | `physical` products: counted by location, valued, cost of sales on each sale |
| **Digital products** | E-books, software licences, gift codes, online course seats | `digital` products: sold and invoiced, not counted on a shelf, no stock value |
| **Services** | Repairs, tuition, consulting, delivery, an online course | `service` products: no stock |
| **Things you rent out** | Chairs and tents, sound systems, vehicles | `rental` products: counted, not sold (no cost of sales), hire periods |
| **Food made to order** | A restaurant, a bakery | Industry module (later); for now goods and services |

- **Sets:** the modules to turn on (inventory, POS, rental, e-commerce), the product types offered, and which later steps appear (steps 5 and 6 only with stock).
- **Example of a hybrid:** a phone shop sells phones (stock), sells screen guards (stock), repairs phones (service), sells software activation codes (digital) and has a website (e-commerce). Its path in section 6 is the union of the paths.

### Step 5. How is your stock valued? (stock only; decide once after the first movement)

- **Question:** "When you buy the same item at different prices, which cost should a sale use?"
- **Choices:** **FIFO** (the default for new companies, D1) or **weighted average**. Last cost stays in the list for older companies, labelled "not compliant" with LKAS 2 paragraphs 23 to 27. LIFO is not offered: LKAS 2 does not allow it.
- **Worked example** (used in the video, LKR): buy 10 tins at 100 in January and 10 at 120 in February; sell 12 tins at 200 each in March (sales 2,400).

| Method | Cost of the 12 sold | Gross profit | 8 tins left valued at | Adds up? |
|---|---|---|---|---|
| FIFO | 10 × 100 + 2 × 120 = 1,240 | 1,160 | 8 × 120 = 960 | 1,240 + 960 = 2,200 = what was paid |
| Weighted average | 12 × 110 = 1,320 | 1,080 | 8 × 110 = 880 | 1,320 + 880 = 2,200 |
| Last cost (not allowed) | 12 × 120 = 1,440 | 960 | 8 × 120 = 960 | 1,440 + 960 = 2,400, but only 2,200 was paid |

- **What the example teaches:** when prices rise, FIFO shows a higher profit and a higher stock value (and so more income tax) than average; when prices fall, the reverse. Both add up to what was paid. Last cost does not, which is why it is not allowed. FIFO also lets BookOne write damaged stock down to what it will sell for (the stocktake help); average needs a journal for that.
- **Also asks:** "May BookOne sell an item you have no stock of?" Recommended **block** (a negative stock count is almost always a missed purchase entry). Allow only for businesses that sell before goods arrive, and then fix the purchase promptly.

### Step 6. How is your business organised? (brands and locations decide-once once documents use them)

- **Brands.** "Do you sell under more than one name?" Example: "Perera Hardware" and "Perera Paints" in one company. Each brand has its own name and logo on invoices and its own website. A single-brand business answers no and skips brands.
- **Locations.** "Where do you keep stock or sell?" Every shop, warehouse, store room or van that holds stock is a location; each belongs to one brand when brands exist. Example: Colombo shop, Kandy shop, Kelaniya warehouse.
- **Departments.** "Do you track income or costs by department?" (accounts, sales, workshop, transport). Section 7 explains what BookOne does now and later.
- **People.** "Who else will use BookOne, and what do they do?" Adds users with roles (cashier, storekeeper, accountant, owner). Two-factor sign-in for owners and admins.
- **Sets:** brands, locations, the default location for sales and purchases, users and roles.

### Step 7. Your chart of accounts

- **Question:** none to answer first; the step shows the seeded chart grouped as the owner sees money: what you own (cash, bank, stock, money customers owe), what you owe (suppliers, VAT, loans), the owner's money, income, and costs.
- **Explains:** the protected control accounts (receivables, payables, VAT, inventory, bank, cash) and why they cannot be renamed into something else or removed once used.
- **Adds:** the company's own accounts where it needs more detail, with examples: "Rent – Kandy shop", "Fuel – delivery van", "Sales – repairs". Rule of thumb in the video: add an account when you need it on a report every month; otherwise use the existing one and the description.
- **Sets:** nothing by default; links to Accounting → Chart of accounts.

### Step 8. Where money comes in and goes out

- **Question:** "Which bank accounts, cash boxes and payment methods do you use?"
- **Examples:** a current account at a bank, the shop's cash drawer, a petty cash box, a card machine (money arrives a day later, less a fee), cash on delivery through a courier, an online payment gateway.
- **Sets:** bank and cash accounts (with the last digits shown, never logins), card clearing accounts, and for websites which account each payment method settles into.

### Step 9. Opening balances and opening stock (decide once)

- **Question:** "What did the business own and owe on the day before your start date?"
- **Asks for:** bank and cash balances (from the bank statement and a cash count), what each customer owes, what is owed to each supplier, loans, fixed assets, VAT payable, and, with stock, each item's count and cost by location.
- **Explains:** opening balances must balance (what you own = what you owe + the owner's money); BookOne shows the difference instead of hiding it in a suspense account. Opening stock uses the costing method from step 5.
- **Sets:** opening balance entries (a person enters and checks them; nothing is posted by the questionnaire).

### Step 10. Sales, purchase and other settings

Only the settings that matter for the answers given: credit limits (businesses that sell on credit), bill approval and goods received notes (businesses with a storekeeper), POS registers and cash-up (shops), e-commerce (websites), rental terms (rental businesses). Each with its own short video.

### Step 11. First transactions and go-live check

Done together, with the screens: one sale, one purchase, one customer payment, one supplier payment; then the trial balance, the stock report and the VAT summary show them. The checklist marks the company "set up" and links to the daily and month-end videos (section 9, parts C and D).

## 5. Setup order and why

```text
1 Who is the business ─┬─> 2 Financial year and start date ─> 9 Opening balances ─> 11 Go-live
                       └─> 3 Tax ───────────────────────────┘        ^
4 What you sell ─> 5 Stock costing (stock only) ─────────────────────┤
6 Brands, locations, departments, people ─> 8 Banks and cash ───────┤
7 Chart of accounts ─────────────────────────────────────────────────┘
10 Sales, purchase and module settings (any time before 11)
```

- Steps 1 to 3 decide what every later entry looks like (chart, tax lines, periods).
- Step 5 must come before the first stock movement.
- Step 6 must come before stock or documents are entered, or they land on the wrong brand or location.
- Step 9 needs steps 2, 3, 5, 6, 7 and 8, because opening balances use their accounts, periods, VAT and locations.
- Decide-once steps (1, 2, 3 VAT date, 5, 9, and 6 once used) show a warning before the company moves on.

## 6. Company paths

Each path is the steps and videos a company of that kind needs; a hybrid takes the union. The questionnaire works the path out from steps 1, 3 and 4.

| Path | Example | Steps | Extra videos |
|---|---|---|---|
| A. Service, not VAT-registered | Tuition class, freelance designer | 1, 2, 3, 4, 6 (people), 7, 8, 9, 11 | Invoices and receipts, expenses |
| B. Service, VAT-registered | Consulting firm, IT company | A + VAT and withholding | VAT return, withholding certificates |
| C. Trader with stock | Hardware wholesaler | all, FIFO or average | Purchases and GRN, stock transfers, stocktake |
| D. Retail shop with POS | Pharmacy, grocery | C + POS | POS register, cash-up, loyalty points |
| E. Online shop | BookOne website or own website | C or A + e-commerce | Websites, online orders, Developer API |
| F. Digital products | E-book seller, software reseller, online courses | A + digital products | Digital products, website orders |
| G. Rental | Party equipment hire | C (rental products) | Hire orders, deposits, returns |
| H. Group with brands | Two brands, several shops | C + brands per location | Brands, brand websites, reports by brand |
| I. Hybrid | Phone shop with repairs, codes and a website | union of C, D, E, F | as above |
| J. Sole proprietor | One person's business plus personal books | A or C + personal books | Personal and business books, income tax year pack |

## 7. Departments

BookOne has no departments. Options:

1. **Use locations as departments (not recommended).** A location holds stock and belongs to a brand: an "Accounts department" location would appear in stock screens, transfers, the POS and a website's stock source, and stock could be moved into it.
2. **Accounts per department (works today).** "Salaries – workshop", "Salaries – transport". Fine for a few costs; it multiplies accounts quickly and does not split income.
3. **A department (cost centre) tag (decided, D2).** An optional department on each income and expense line, defaulted from the document, the location or the user, with the profit and loss by department, in the way QuickBooks classes, Sage departments and Xero tracking categories work. Design and CoreGuard rules: `docs/DEPARTMENTS_DESIGN.md` (releases DP1 to DP3).

**Until 3 is built**, the series says: a department that is also a place holding stock (a warehouse, a workshop with parts) is a location; any other department is tracked with its own expense accounts (option 2), and departments will come as their own feature.

## 8. Accounting and tax facts the series relies on

Checked by BookOne's accounting experts before recording (D7), through the expert certification review area (`/review`): the facts are rules OB-01 to OB-08 in `packages/coreguard/golden/rules.v1.json`, with questions CA-Q13 to CA-Q20 on GC-001 Golden Lanka Traders and CA-Q2 and CA-Q3 on GC-002 Nimal Tailoring. A fact is used in a video only after its question is answered. Each fact is shown with its source and the date checked.

- LKAS 2 Inventories: cost formulas FIFO or weighted average; specific identification for items that are not interchangeable; LIFO not allowed; stock at the lower of cost and net realisable value.
- VAT: standard rate 18 % (from 1 January 2024); registration threshold and rules from IRD (link, not a figure in the video); a non-registered business does not charge VAT and cannot claim input VAT.
- Withholding tax: which payments, which rates, certificates (from BookOne's withholding settings) (CA-Q16).
- Corporate income tax: rate, year of assessment, quarterly instalments (CA-Q17).
- SSCL: the turnover threshold and rate (CA-Q18).
- Sole proprietors and partnerships: how their profit is taxed (GC-002 CA-Q2, CA-Q3).
- Taxes the series covers (D6): VAT, withholding tax, corporate income tax, and SSCL for businesses above its threshold. Employee taxes (APIT, EPF, ETF) belong to the HR module's own series.
- The chart of accounts and opening balances follow `docs/CHART_OF_ACCOUNTS.md`.

Rates and thresholds change. Videos never state a rate or threshold as permanent: the narration says "at the time of recording" and the subtitle file carries the date; the questionnaire reads current values from BookOne's settings.

## 9. The video series

Short videos (3 to 6 minutes, one task each), in this order. Each has English narration, English and Sinhala subtitles (Tamil later), the BookOne version it shows, and a matching help page.

**Part A. Before you start**
- A0 What BookOne does for your business (2 minutes, no screens of settings).
- A1 What to have ready: business registration, TIN and VAT certificate, bank statements, list of customers and suppliers with balances, stock list with counts and costs, fixed assets.
- A2 Decisions you make once: kind of business, financial year, VAT, stock costing, brands and locations, start date.

**Part B. Set up (one video per questionnaire step)**
- B1 Your company (step 1) · B2 Financial year and start date (step 2) · B3 VAT · B4 Withholding tax (step 3)
- B5 What you sell: goods, digital products, services, rentals, with the phone shop as the hybrid example (step 4)
- B6 FIFO or average: the tin example (step 5)
- B7 Brands and locations · B8 Departments for now (step 6) · B9 Users and roles, two-factor sign-in
- B10 Your chart of accounts and adding your own accounts (step 7)
- B11 Banks, cash, cards and payment methods (step 8)
- B12 Opening balances · B13 Opening stock (step 9)
- B14 Sales, purchase and module settings for your path (step 10)
- B15 Your first sale, purchase and payments, and the go-live check (step 11)

**Part C. Every day (by path)**: sales invoices and receipts; purchases, GRN and supplier payments; expenses; POS and cash-up; stock transfers; online orders; rentals.

**Part D. Every month**: bank reconciliation; VAT return; withholding tax; stocktake; closing the month; reading the profit and loss and the balance sheet.

Each path in section 6 is a playlist of these videos.

## 10. The video engine

Own code, no video frameworks (owner rule): a script per video, a recorder that drives BookOne, narration, subtitles, and ffmpeg to put them together.

### 10.1 Pieces

| Piece | What it does |
|---|---|
| **Script** (`tutorials/scripts/B6-stock-costing.json`) | Ordered steps. Each step: an action in BookOne (go to, click, type, wait for), the English line, the Sinhala line, how long to hold after the action. The source of truth for narration and subtitles. |
| **Demo companies** | One per path (section 6), made by a seed script on a disposable environment (staging or local): realistic names, Sri Lankan addresses, LKR, the tin example. Reset before each recording. |
| **Recorder** | Playwright opens BookOne at 1920 × 1080, signs in as the demo user, runs the steps, records the screen, and writes each step's start and end time. Highlights the element it clicks (a ring) and zooms on small controls. |
| **Narration** | Computer voice from a paid text-to-speech service (D3), called through BookOne's own small adapter (no SDK; owner rule: own code, fewer dependencies), so the provider can be changed. English first; a Sinhala voice if the chosen provider has a good one, otherwise Sinhala subtitles only. Each line is one audio clip, cached by its text and voice, so only changed lines are paid for again; its length sets how long the step is held. The API key is a server secret, never in the repository. |
| **Subtitles** | WebVTT files for English and Sinhala generated from the script and the recorded timings, so they always match. A burned-in version (Noto Sans Sinhala) for platforms without subtitle tracks. |
| **Assembler** | ffmpeg: video + narration + title card (episode, BookOne version, recording date) + end card (next video). Outputs MP4 1080p and 720p, VTT files and a thumbnail. |
| **Freshness check** | Each video stores the BookOne version and a fingerprint of the screens it records. A CI job re-runs the scripts on new releases and reports videos whose screens changed, so they are re-recorded instead of going stale. |
| **Publishing** | **Bunny Stream** (D4). The engine uploads each video and its English and Sinhala caption files through the Bunny Stream API (library id and API key as server secrets), records the video id per script, and replaces the video in place when it is re-recorded, so embeds keep working. Help pages and the questionnaire show it with Bunny's embedded player (an iframe from Bunny's player domain, allowed in the content security policy), captions on by default in the reader's language. |

### 10.2 Translation

English lines are written first in the plain style of the help pages. Sinhala lines are drafted, then checked by a Sinhala-speaking reviewer who knows bookkeeping words (the owner or someone named), and the accepted words go into a glossary (receivables, VAT, stocktake, cost of sales) so every video uses the same Sinhala term. Tamil uses the same files later.

### 10.3 Where it lives

`tutorials/` at the repo root (scripts, glossary, demo seeds) and `scripts/tutorials/` (recorder, assembler); output files are not committed. The recorder uses the same browser test setup as QA, and runs only against disposable data.

## 11. Releases

| Release | Content |
|---|---|
| O1 | Questionnaire and Company → Setup checklist (steps 1 to 11, paths, decide-once warnings, recommended defaults, D1 applied); help pages rewritten to the same order |
| O2 | Video engine: script format, demo company seeds, recorder, English subtitles, assembler; videos A0 to A2 and B1 to B6 |
| O3 | Sinhala subtitles and glossary; the rest of part B; embedding in the questionnaire and help |
| O4 | Parts C and D by path; freshness check in CI |
| — | Departments (D2) as its own design and release, with CoreGuard rules first |

## 12. Owner decisions (2026-12-21)

| # | Question | Decision |
|---|---|---|
| D1 | Stock costing default for new companies | **FIFO.** Built in v2.82.0: every path that creates a company writes FIFO (sign-up, Control Room, another company, a sole proprietor becoming a company, which keeps the method it had); the settings screen labels last cost "not compliant" with LKAS 2 Inventories, paragraphs 23 to 27 (SLFRS for SMEs 13.18); CoreGuard CG-I09 warns a company holding stock on last cost. Existing companies are not changed. |
| D2 | Departments | **Build them**, in the way of QuickBooks classes and Sage departments, with many tests: `docs/DEPARTMENTS_DESIGN.md`. |
| D3 | Narration | **Computer voice from a paid text-to-speech service**, through our own adapter (section 10.1). Provider to choose; check its Sinhala voice. |
| D4 | Video hosting | **Bunny Stream**, shown with Bunny's embedded player (section 10.1). |
| D5 | Partnerships | **Open.** BookOne knows companies, sole proprietors and personal books, but not a partnership: two or more people running a business together without forming a company. A partnership keeps a capital and current account for each partner, splits profit by an agreed ratio and files its own tax return. The question is whether BookOne needs a partnership kind or whether partnerships set up as a company for now. Asked to the experts (GC-002 CA-Q2). |
| D6 | Taxes the series covers | **VAT, withholding tax and corporate income tax**, plus SSCL for businesses above its threshold (it is a turnover levy most growing businesses meet). Employee taxes (APIT, EPF, ETF) go with the HR module. |
| D7 | Who checks facts and words | **BookOne's accounting experts, through the expert certification review area**: onboarding facts are rules OB-01 to OB-08 and questions CA-Q13 to CA-Q20 (GC-001) and CA-Q2 to CA-Q3 (GC-002). Sinhala words are checked by a Sinhala-speaking reviewer through the glossary (section 10.2). |
| D8 | Can the questionnaire be skipped? | **Yes**; the Setup checklist stays until every step is done. |
