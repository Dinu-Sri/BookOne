## 2026-12-26 — Deferred revenue and foreign currency (v2.106.0)

- **Income earned over time**: a sales invoice line says over which months it is earned. **Sales → Deferred revenue** releases each month with a button or by itself; a month closes only after its release; a credit note takes back what is not earned yet.
- **Foreign currency**: invoices, purchases and import purchases in USD and 15 other currencies at the rate of the day. Receive Payments and Pay Vendors take the foreign amount with a rate or the LKR the bank moved, and post the exchange gain or loss. **Accounting → Foreign currency** shows what is open, the rates, month end and the gains. Off until a company switches it on.
- Documents and prints show the currency, the rate and the LKR total. Assistants can read both (`list_deferred_revenue`, `list_foreign_currency`).
- Migrations 125 and 126, CoreGuard 2.50.0: G21, G34, CG-A14, CG-A15, CG-A20, CG-A21, CG-A22; 97 checks. Golden company GC-006 runs in full. Help: Deferred revenue, Foreign currency.
- CHG: `docs/changes/CHG-20261226-deferred-revenue-and-foreign-currency.md`.

## 2026-12-26 — Online shops: payouts, card payments, own web addresses, mixed VAT (v2.105.0)

- **E-commerce → Payouts**: what each payment gateway and courier still owes, the payout matched from their report, fee and VAT posted to the cent, undo, and chargebacks.
- **Card payments on shop websites** through the brand's own PayHere account. An order posts only when PayHere's signed notice arrives; money that fits no order waits for staff.
- **Own web addresses** for shops through Cloudflare for SaaS: records to copy, checks by itself, main address. Off until the owner sets two keys.
- **Orders that mix taxed and VAT-exempt goods** post as a commercial invoice with VAT on the taxed part only.
- Three older faults fixed: a return of an exempt item from a mixed bill gave back VAT that was never charged; a web order's money-only refund was not posted; a web order's return with restock was refused.
- Migrations 123 and 124, CoreGuard 2.49.0: G23, G25 extended, CG-A18, CG-A19, CG-C04; 92 checks. Help: Payouts, Card payments, Your own web address.
- CHG: `docs/changes/CHG-20261226-shop-payouts-and-mixed-vat.md`, `CHG-20261226-shop-cards-and-domains.md`.

## 2026-12-26 — Services section, dropdowns, standards shown, and the Server page (v2.104.0)

- **Services** is its own section: cards with the provider's logo, price and rating, search, filters and sorting; orders on their own page.
- Every dropdown closes on a press outside it (the company switcher and the Chart of accounts menu did not). A test keeps it so.
- Reports and screens show the accounting standard they follow; Company → Accounting standard lists all of them.
- **Control Room → Server**: BookOne measures its own requests (p50, p95, p99), pages, processor, memory, disk and database connections. 13 checks say what they likely mean and what to do, and one answer says whether to scale. Warnings by email. Slices S1 to S3 of `docs/SERVER_MONITORING_DESIGN.md`; S4 (load test) needs a date from the owner, S5 (second web copy) is not built.
- Migrations 121 and 122, CoreGuard 2.48.0: CG-P06 (BookOne is silent); 89 checks. New address `/healthz` for an outside uptime service.
- CHG: `docs/changes/CHG-20261226-services-section.md`, `CHG-20261226-server-monitoring.md`.

## 2026-12-26 — Design: a Server page in Control Room (not built)

- Requests per second, p50, p95 and p99, slowest pages, processor, memory, disk and database connections. Every check shows what it likely means and what to do, and the page answers "do I need to scale?".
- Two limits come before the server's size: one web process, and 10 database connections for company work.
- Roadmap item 23, slices S1 to S5. Design: `docs/SERVER_MONITORING_DESIGN.md`. No product code changed.

## 2026-12-25 — The services marketplace (v2.103.0)

- **Purchase → Services**: a company finds an accountant, a customs agent, a marketing, IT or hardware firm that BookOne checked, orders at a price or by quote, and pays the provider directly on the provider's own PayHere page or by bank transfer. BookOne never holds the money.
- **Partner Hub → Services**: apply, set up, listings, orders, quotes, delivery, refunds, disputes, reviews; the invoice, receipt and credit note post in the provider's own company. **Payouts → Marketplace fees**: one statement a month.
- **Control Room → Marketplace**: listing review with what changed, gateways, disputes, providers, fees, categories, settings. It starts closed: companies see nothing until it is opened.
- Migration 120, CoreGuard 2.47.0: guard G28, check CG-R07; 88 checks. Help: "Order services" and "Sell services on BookOne".
- CHG: `docs/changes/CHG-20261225-marketplace.md`.

## 2026-12-25 — Sign-in says "Confirm your email first"; checks can read every table (v2.102.1)

- Sign-in: with an unconfirmed email and the right password, the page says so instead of "Invalid email or password".
- CoreGuard checks may read the tables a release adds from its first start on. Before, "Check failed" stayed on every company until the next restart. The lab fails if it comes back.
- Staging test of v2.102.0: 90 pages open, SLFRS 18, print, Excel, departments, a move and reversals are right in the ZZ-TEST company.
- CHG: `docs/changes/CHG-20261225-sign-in-message-and-check-rights.md`.

## 2026-12-25 — Financial statements under SLFRS 18 (v2.102.0)

- **Company → Accounting**: the accounting standard is a company setting. SLFRS for SMEs stays the default, and those reports do not change. Full SLFRS has LKAS 1 for years that begin before 1 January 2027 and SLFRS 18 from then, or earlier if chosen.
- Each income and expense account has a category. BookOne proposes it; a person confirms it.
- SLFRS 18 profit or loss, cash flows and goodwill line, on the screen, side by side, in print, in Excel and in the AI tools. The first year shows last year in both layouts.
- Printed statements: the second signature is "Director / Secretary".
- Fixed in the Document Inbox: a bill whose paid status or kind was unknown could be previewed but never approved, without a word. BookOne asks first now, and a refused preview or approval says why.
- Migration 119, CoreGuard 2.46.0: CG-S05, CG-S06; 87 checks. Roadmap item 20 built; the questions for the expert are open.
- CHG: `docs/changes/CHG-20261225-slfrs18-statements.md`.

## 2026-12-25 — Move amounts between departments, and departments from outside (v2.101.0)

- Accounting → Journal → **Move between departments**: income or a cost goes to other departments, with the month before and after. The account and the profit stay as they are.
- A department on entries made from bank lines, on bills in the Document Inbox and from AI tools, and on order lines of the Commerce API (spec 1.6.0). An unknown one is refused.
- A refund from a website goes back to the departments of its sale.
- Fixed: two order lines with the same SKU both took the first line's description and discount on the invoice.
- Migration 118, CoreGuard 2.45.0: G33, CG-D05 (new), CG-D02 revision 2; 85 checks. Roadmap item 14 done, except golden events for departments.
- CHG: `docs/changes/CHG-20261225-department-moves.md`.

## 2026-12-25 — Reports by location, brand and department, and missing database rules (v2.100.0)

- Reports → **Profit side by side**: a column for each location, brand or department, what has none, and the total. A line opens to its accounts. Print (landscape) and Excel.
- Profit or loss and the general ledger list can be limited to one location, brand or department.
- A document line can name its own department; its income, cost of sales or expense goes there. Empty means the document's.
- 39 database rules written inside `CREATE TABLE` never reached real installations, because the schema push makes the tables first. Migration 117 adds them; Control Room → Health names any that old rows break.
- The same online order sent twice at once is answered with the first one's receipt.
- CoreGuard 2.44.0: CG-D01 (new), CG-P01 revision 2; 84 checks. Roadmap items 19 and 21 done, 14 has DP3 left.
- CHG: `docs/changes/CHG-20261225-reports-by-part.md`, `docs/changes/CHG-20261225-missing-database-rules.md`.

## 2026-12-25 — "Today" is the day in Sri Lanka (v2.99.1)

- From 00:00 to 05:30 in Sri Lanka, about 50 forms and actions dated entries by the UTC day, which is the day before: POS sales, reversals, cheques, rental money, stock documents, report periods. They now use one shared helper, `apps/web/src/lib/sri-lanka-day.ts`. A test refuses the UTC day anywhere in the app.
- "This month" in the date range picker of the lists began on the last day of the month before, at any hour. Fixed.
- Nine database functions for BookOne's own billing and partners use `colombo_today()`: migration 116, CoreGuard 2.43.1 (83 checks, no rule changed).
- Entries already posted keep their date. Roadmap item 22 done.
- CHG: `docs/changes/CHG-20261225-sri-lankan-day.md`.

## 2026-12-24 — Departments, first release (v2.99.0)

- Company → **Departments**: the list with sub-departments, how forms use them (off, optional, ask when empty, always needed), the usual department of a location or person, and accounts that always need one. Off until a company turns it on.
- A Department field on sales and purchase documents and Simple Entry, and on each line of a journal entry. Income and expense lines only; fixed once posted.
- Every new income and expense line now carries the brand and location of its entry, with departments off too: reports by brand, location and department (DP2) read them.
- Fixed: approving a purchase bill dropped its brand and location; an invoice made from several orders did not pass them on; the dashboard of a person limited to some shops filters whole entries.
- Backups and restores include departments. A new test finds any table that would be restored but not saved.
- Migration 115, CoreGuard 2.43.0 (G32, CG-D02, CG-D03; 83 checks). Permissions `company.departments.read` and `.write` (Owner and Admin).
- CHG: `docs/changes/CHG-20261224-departments.md`.

## 2026-12-24 — The reseller's daily work (v2.98.0)

- Partner Hub → Clients → **New client** creates a company for a client and invites its owner; joining accepts the reseller and starts the trial.
- **Manage** sets a client's package (modules), adds companies and websites, asks for people, and lists every change. The company approves each person and is told of each change. The reseller never sees the books.
- Client health and tickets now cover a reseller's clients. When the link ends, every module is on again and open tickets go to BookOne.
- Fixed: invitation links (`/invite/…`) failed to open in the production build, for every company.
- Launch items: prices name VAT only while BookOne charges it; Control Room → AI opens the tab in its link; the owner's remaining launch steps are in `PRODUCTION_LAUNCH_PLAN.md` section 8.
- Migration 114, CoreGuard 2.42.0 (G26 part 6, G27, CG-R14; 81 checks).
- CHG: `docs/changes/CHG-20261224-reseller-daily-work.md`.

## 2026-12-24 — General journal, and the guide for moving a running business to BookOne (v2.97.0)

- Accounting → Journal → **New entry** posts an accrual or a correction: date, reason, balanced lines. **Reverse** posts the opposite on a chosen date, once. Accounts BookOne keeps itself (money, customers, suppliers, stock, VAT, registers) are not offered, and guard G31 refuses them.
- New permission `accounting.journal.write`: Owner, Admin and Accountant have it.
- Help: **Moving a running business to BookOne** (start date, uncounted stock, paper invoices, counting a few items at a time) and General journal.
- Migration 113, CoreGuard 2.41.0. Roadmap item 18: S1 to S4 are built.
- CHG: `docs/changes/CHG-20261224-general-journal.md`.

## 2026-12-24 — Paper invoice numbers and quicker entry of past invoices (v2.96.0)

- A sales invoice dated before today can keep the number of the paper it was written on. BookOne refuses the same paper number twice, finds the invoice by it, and prints it.
- **Post and add next** posts a past invoice and opens the next one with the same date and place. The date of supply follows the invoice date. An invoice dated today is unchanged.
- Migration 112, CoreGuard 2.40.0 (index `cg_original_number_uidx`). Roadmap item 18, release S3. Next S4: general journal.
- CHG: `docs/changes/CHG-20261224-paper-invoice-numbers.md`.

## 2026-12-24 — Product import from Excel or CSV (v2.95.0)

- Inventory → Products → **Import** adds up to 500 products from one file, with their opening stock on one date and at one place. BookOne shows what it will add, and what is wrong, before it saves. All products are added or none; items already in BookOne are left unchanged.
- The form and the import save a product through the same function, so stock, cost lots and journals are the same.
- Roadmap item 18, release S2. Next S3: original paper numbers on past invoices.
- CHG: `docs/changes/CHG-20261224-product-import.md`.

## 2026-12-24 — Opening stock date; moving a running business into BookOne (v2.94.0)

- A new product's opening quantity has its own date. The journal, the stock movement and the cost lot take it; before, all three were always dated the day of entry. Future dates and closed months are refused. Empty means today, now the day in Sri Lanka instead of the UTC day.
- A business can start at its last year end and enter purchases and sales in date order up to today.
- Roadmap item 18 and `docs/MOVE_IN_DESIGN.md`: S1 is this change; next S2 product import, S3 original paper numbers, S4 general journal. The item-by-item counting mode is parked because it would change shared sales code.
- CHG: `docs/changes/CHG-20261224-opening-stock-date.md`.

## 2026-12-24 — No exempt goods on a tax invoice; full legal pages (v2.93.0)

- A tax invoice with VAT-exempt goods is refused when it is posted, with an explanation of what to do (gazette 2481/22, rule 4.2). Drafts and exports at 0 % are not affected. Closes roadmap item 16.
- A till bill with exempt and taxable goods still sells, but prints as a sales receipt without a tax invoice number. The till screen no longer shows VAT on exempt goods.
- CoreGuard 2.39.0: guard G30, check CG-T06 revision 2, migration 111.
- bookone.lk has full Terms, Privacy, Cookies, Billing and Refunds, and Data Protection pages (not yet checked by a lawyer). The app links to them from sign-in, sign-up, invitations, the partner application, the subscription screen and the help guides.
- Production server: Portainer started again without its public ports.
- Found: website orders of a VAT-registered shop charge VAT on exempt goods (roadmap item 17).
- CHG: `docs/changes/CHG-20261224-exempt-goods-and-legal-pages.md`.

## 2026-12-23 — Tax invoices as the gazette asks; browser security headers (v2.92.0)

- New tax invoices are numbered `YYMMM_CODE_SERIAL` (gazette 2481/22), for example `26DEC_BR03_1`. The serial continues from the month before; a company may choose to restart it monthly or yearly. Issued numbers never change.
- Two invoices posted at the same moment can no longer take the same number.
- Every tax invoice keeps and prints a date of supply. POS tax invoice receipts show both sides' address and TIN.
- CoreGuard 2.38.0: guard G29 and check CG-T06, migration 110.
- The app sends browser security headers and no longer names its framework.
- Open: exempt lines on a tax invoice (gazette rule 4.2), for the owner to decide.
- CHG: `docs/changes/CHG-20261223-tax-invoice-number.md`.

## 2026-12-23 — Production is running; designed emails (v2.91.0)

- `https://app.bookone.lk` runs v2.90.1 on the owner's server: healthy, no open ports from BookOne, first encrypted backup in R2, Google sign-in connected.
- Every BookOne email has one design with the company's name, address, terms, privacy and help links, in HTML and plain text: confirm address, reset password, partner and support notices, expert invitation, shop order.
- New: a welcome message after the address is confirmed, and a notice when a password was reset.
- Fixed: an email the provider refused was counted as sent. It is now tried again, and shows as failed after six tries.
- `scripts/production/new-secrets.ps1` makes the production secrets and the backup key on the owner's PC without showing them.
- The email footer also shows the company registration number, PV 00272084 (v2.91.2).
- bookone.lk links to Sign in and Help guides.
- CHG: `docs/changes/CHG-20261223-designed-emails.md`.

## 2026-12-23 — bookone.lk is live, website in its own repository (v2.90.1)

- https://bookone.lk is public on Cloudflare Pages; `www` redirects to it. The site moved from `website/` to the private repository `Dinu-Sri/bookone-website`; this repository now ignores that folder.
- The site also shows rental, fixed assets, shop options, the Commerce API and AgentBridge, each checked against the code first.
- Terms and Privacy were published on the owner's decision before a lawyer's check.
- Demo access decisions DM-D1 to DM-D7 confirmed: `demo.bookone.lk` on the staging VPS (`docs/DEMO_ACCESS_DESIGN.md`).
- No product code changed. CHG: `docs/changes/CHG-20261223-website.md`.

## 2026-12-23 — bookone.lk website, first version (v2.90.0)

- `docs/WEBSITE_PLAN.md`: study of surge.cloud (position, page order, motion, prices), our positioning, what the site may claim, and what is open before it goes public.
- `website/`: eleven static pages with our own small build script, no packages, no trackers, strict security headers. Working pieces: approve or decline an AI suggestion, withholding tax, price, the life of a post-dated cheque.
- The marketplace is shown as "Coming"; payroll, manufacturing, restaurant, hotel and foreign currency are listed as not there yet. Tests keep it so.
- Not public. `npm run release` stops until the mail address works, a lawyer has passed Terms and Privacy, and the legal name and address are in.
- Added the same day: premium look and motion, Orbit section, map, Standards and Questions pages, facts for search engines and AI assistants.
- `docs/DEMO_ACCESS_DESIGN.md`: a private demo company and shop for each visitor, erased after 24 hours. Design only.
- Found: the tax invoice number differs from gazette 2481/22, in force since 1 October 2026 (`docs/HANDOFF.md` section 3). Not fixed.
- CHG: `docs/changes/CHG-20261223-website.md`.

## 2026-12-23 — Safe production stack, launch phase L1 (v2.89.0)

- `docker/docker-compose.prod.yml` rewritten: no open ports, the database on a network without internet, one chosen version (`BOOKONE_TAG`), fixed versions of everything else, limits, no shops, Redis or MinIO.
- `prepare` service: makes the limited database logins and updates the schema; the web app starts only when it ended well and never holds the owner's or superuser's password.
- Start-up check: production stops and names the setting when one is missing, an example value, shared, or of the testing system, or when the web login is too strong.
- Nightly encrypted backup to R2 (image `bookone-backup`), with the private key kept by the owner; restore script for an empty database.
- `.env.example` no longer shows a value for `OPS_LOG_SECRET`: any server using the old one needs a new one.
- Owner's decisions L-D1 to L-D5 recorded. Next: L2 with the owner (accounts, server, R2, keys), by `docs/PRODUCTION_SETUP.md`.
- CHG: `docs/changes/CHG-20261223-production-stack.md`.

## 2026-12-23 — Production launch plan (v2.88.1)

- `docs/PRODUCTION_LAUNCH_PLAN.md`: addresses, servers, shop domain, how shops are kept apart, phases L1 to L6 and a launch checklist. Nothing built yet; decisions L-D1 to L-D5 wait for the owner.
- `docs/HANDOFF.md` corrected: live runs v2.88.0.
- CHG: `docs/changes/CHG-20261223-production-launch-plan.md`.

## 2026-12-22 — Partner programme P3a: resellers and wholesale billing (v2.88.0)

- Migration 109: the reseller role and terms, links between a reseller and its clients, who bills a company, wholesale invoices with their lines, payments, credits and overdue steps, four settings.
- A reseller invites a company; its owner or an admin accepts. The company's free trial, or the period it paid BookOne for, runs out first. BookOne then bills the reseller, not the company.
- On the 1st, one invoice per reseller for the month ahead, a line per client and product, posted as a sales invoice in the billing company; part months by the day.
- Client protection: a reseller's debt never touches its clients' books. After 30 days overdue a client may move to direct billing at once, after 60 BookOne moves it, and credits the unused days.
- Partner Hub: Profile → Reseller, Clients → Companies you bill, Payouts → Wholesale invoices. Control Room: Billing → Resellers and Settings → Resellers. Company → Subscription: the invitation, who bills it, Move to direct billing.
- CoreGuard 2.37.0: G26 part 6; CG-R13. Browser lane gains `coreguard-resellers.spec.ts` with layout checks.
- Next: P3b (creating a client from the Hub, the reseller's admin access, packages and add-ons, client health and tickets for a reseller's clients).
- CHG: `docs/changes/CHG-20261222-resellers.md`.

## 2026-12-22 — Partner programme P2b-2: support share, quality gate, client health (v2.87.0)

- Migration 108: the support share in the commission ledger (20 % per month of service, 45 days' hold, clawback, 35 % cap with referral commission), quarterly quality reviews (10 % after two quarters below the levels), the start day, notices about access.
- Each partner's support share is billed apart from its commission, to account 6055; statements, adjustments and payouts know it.
- Control Room: the day the share starts, publishing support terms with their rates and levels, the last review in Service levels. Nothing is earned until the day is set.
- Partner Hub: Clients → Client health (counts and dates only); Tickets → Quality.
- Company: how owners and admins hear of a partner's changes (daily summary or as they happen); a notice three days before an access ends; what a support partner sees without access.
- CoreGuard 2.36.0: G26 part 5; CG-R08; CG-R02, CG-R04 and CG-R12 revision 2.
- Next: P3 (resellers).
- CHG: `docs/changes/CHG-20261222-support-share.md`.

## 2026-12-22 — Partner programme P2b-1: support partners, tickets and emergency access (v2.86.0)

- Migration 107: support partners and their profiles, links between a company and its support partner, tickets with messages and files, support hours and holidays, emergency access.
- Get help (the lifebuoy at the foot of the menu): tickets with files, times in Colombo support hours, reopening and rating.
- Company → Support partner: the directory, invitations, one partner at a time, a change from the next billing period.
- Partner Hub → Tickets, Profile → Support, and Clients → Companies you support. Ticket access asked for from the ticket ends with it.
- Control Room → Support: BookOne's tickets, the partners' tickets, service levels, emergency access (two operators, read only, 24 hours at most), hours and holidays.
- Fixed from v2.85.0: opening a client from the company menu replaced the person's own company as their home; and an operator whose access ended would have stayed in the customer's books.
- CoreGuard 2.35.0: G27 part 2; CG-R05 revision 2. Browser lane gains `coreguard-support.spec.ts` with layout checks.
- Next: P2b-2 (support share, quality gate, client health), then P3 (resellers).
- CHG: `docs/changes/CHG-20261222-support-partners.md`.

## 2026-12-22 — Partner programme P2a: access grants (v2.85.0)

- Migration 106: access grants, external memberships (re-checked on every request), the access log, `audit_log.via_grant_id`, the housekeeping sweep.
- Company → Access ("Who can see my books"): give a partner access by its email or referral code, in a job and for 7 days to 12 months; approve, narrow or decline requests; revoke; past access; the access log. Sensitive jobs need the owner and the company's name.
- Partner Hub → Clients: referred companies and companies that gave access; Request access; Open books.
- In the books: a banner on every screen; no subscription, AI credit purchases, team, backup, reset or closing for a partner's person; back to its own company when the access ends.
- The team screens and the fraud scan count only the company's own people.
- CoreGuard 2.34.0: G27; CG-R05. Browser lane gains `coreguard-access-grants.spec.ts` with layout checks.
- Next: P2b (support partners, tickets, emergency access), then P3 (resellers).
- CHG: `docs/changes/CHG-20261222-access-grants.md`.

## 2026-12-21 — Partner slice 3b: welcome discount, fraud review, adjustments, PDF statements (v2.84.0)

- Migration 105: a referred company's licence line carries the welcome discount (20 % for its first 3 months by its terms; a yearly invoice takes the months left), on the billing company's sales invoice too, so commission is on what is paid.
- Fraud review: shared person, shared business email domain, shell companies; findings that matter hold payouts until an operator clears or confirms them (Control Room → Partners → Fraud review). Checks run before each payout draft, before the bank file, and every few minutes.
- Commission adjustments proposed by one operator and approved by another (Control Room → Partners → Adjustments).
- Partner Hub: printable (PDF) monthly statement beside the CSV. Settings → Subscription shows the welcome discount and the months left; BookOne invoices show it under the licence line.
- CoreGuard 2.33.0: G26 part 4 continued; CG-R11 (welcome discount), CG-R12 (paid during fraud review, holds, adjustments). Browser lane gains `coreguard-partner-slice-3b.spec.ts` with layout checks.
- Slice 3c (VAT-registered partners, bank layouts) waits for the accountant, the Inland Revenue Department (Q7) and the bank.
- CHG: `docs/changes/CHG-20261221-partner-slice-3b.md`.

## 2026-12-21 — Partner payouts, slice 3a (v2.83.0)

- Migration 104: each ended month's partner commission is booked as a purchase bill (or debit note) to the partner's supplier party in the platform billing company; payout runs (draft, approve, second approval above LKR 1,000,000, bank file CSV, mark paid as ordinary supplier payments with withholding, returned transfers reversed and held); holds; payout settings. Payable balance fixed (a clawback before release no longer counted twice).
- Control Room → Partners → Payouts; Partner Hub → Payouts and month CSV statements; Paid out and Payable now tiles.
- CoreGuard 2.32.0: G26 part 4; CG-R03 (payout beyond the balance, balance below zero over 180 days), CG-R04 (payout without matching supplier payments, withholding, bookings, unbooked months). Browser lane: `coreguard-partner-payouts.spec.ts` with a layout check at 1920, 1366×768 and 768.
- Layout fix found by that check: on screens up to 1024 px the status toast floats under the header instead of widening it.
- Owner: welcome discount (20 % for 3 months) goes into slice 3b.
- CHG: `docs/changes/CHG-20261221-partner-payouts.md`.

## 2026-12-21 — New companies start on FIFO; onboarding decisions; departments design (v2.82.0)

- New companies value stock by FIFO on every creation path (sign-up, Control Room, Company → New company, sole proprietor to company keeps its method); existing companies unchanged.
- Company → Inventory settings labels last cost "not compliant" with LKAS 2 Inventories, paragraphs 23 to 27 (SLFRS for SMEs 13.18).
- CoreGuard 2.31.0: CG-I09 warns a company holding stock on last cost.
- Onboarding facts as expert questions (rules OB-01–OB-08; GC-001 CA-Q13–Q20, GC-002 CA-Q2–Q3) for the experts' review area.
- Owner decisions D1–D8 recorded in `docs/ONBOARDING_DESIGN.md`; `docs/DEPARTMENTS_DESIGN.md` (QuickBooks classes / Sage departments style). Roadmap items 13 and 14; partner slice 3 is now v2.83.0.
- CHG: `docs/changes/CHG-20261221-fifo-default-onboarding-decisions.md`.

## 2026-12-20 — New company onboarding design (v2.81.1)

- `docs/ONBOARDING_DESIGN.md`: a setup questionnaire replacing the single sign-up question (11 steps, recommended defaults, decide-once warnings), the setup order, ten company paths including hybrids, departments, the accounting and tax facts to verify, a video series (before you start, set up, every day, every month) and an own video engine (scripts, Playwright recorder, English and Sinhala WebVTT subtitles, ffmpeg, freshness check).
- Findings: the stock costing default `last` is not an LKAS 2 method; BookOne has no departments; LIFO is not allowed and is not offered.
- Decisions D1–D8 open for the owner. Roadmap item 13.

## 2026-12-20 — Commerce API intake fixes from the Areloo test (v2.81.0)

- **Wrong JSON types refused**: a number where the API expects a string (`"quantity": 1`) is 422 `VALIDATION` with `details.issues` (`invalid_field`, field path) before anything is stored, on `/orders`, `/orders/validate`, events and returns; a body that is not JSON is 422. Before, the order was held with "a.trim is not a function".
- **Plain reasons with codes**: reasons name the line and field, internal errors go to the log (API code `INTERNAL`, 500), several reasons show one per line, and receipts carry `reviewReasons` (`posting_preview`, `total_mismatch`, `unmapped_sku`, …).
- **Events on unposted orders**: a refund or fulfilment waits and is applied once after the order posts, or is dropped when it is cancelled; Online orders lists every event and flags **Refunded by website**; `GET /orders/{id}` returns `events`.
- **Corrected orders**: the same `externalId` with a new body and key replaces a held, unposted order; otherwise 409 with `details.reason`.
- Commerce API spec 1.5.0, developer and staff help updated; E-commerce → Websites points custom websites to Channels and Developer API.
- CoreGuard 2.30.0: check CG-C03 (website refund for a posted order not booked).
- CHG: `docs/changes/CHG-20261220-commerce-api-intake.md`.

## 2026-12-20 — Handoff written (v2.80.4)

- `docs/HANDOFF.md`: shipped releases, slice 3 brief (v2.81.0, migration 104), open points, roadmap after it, working notes. Pointer added to `.claude/CLAUDE.md`.

## 2026-12-20 — Pricing PC-2: BookOne not VAT-registered (v2.80.3)

- Live VAT on BookOne's prices set to 0. Open: choose the billing company (keep it not VAT-registered); hide "+ VAT" labels at 0 %.

## 2026-12-20 — Pricing and costing record PC-1 (v2.80.2, item 12)

- `docs/pricing/PRICING_AND_COSTING.md` with `cost-model.json` and `pnpm pricing:calc`: fixed costs LKR 11,692 a month, about LKR 6,700 kept per licence, break-even 2 customers (40 with the owner paid LKR 250,000).
- Live: AI allowance 500 credits a month (was 1,000); AI exchange rate LKR 335 (was 300). Prices unchanged. Open: VAT registration, How to pay text.
- CHG: `docs/changes/CHG-20261220-pricing-and-costing.md`.

## 2026-12-20 — Referrals fix: Colombo date and help page build (v2.80.1, item 12)

- Referral commission rules, the job and their checks take "today" as the Colombo date, whatever the database's time zone (CI failed when UTC and Colombo were on different days).
- The subscription help page no longer breaks the build.
- CHG: `docs/changes/CHG-20261220-referrals-colombo-date.md`.

## 2026-12-19 — Referrals and commission ledger (v2.80.0, item 12)

- **Partner Hub → Referrals**: Overview, Codes and links (a default code; up to 20 campaign codes; link `/r/CODE`), Leads (register a business by registration number or phone, 90 days, renew once), Companies, Earnings (owners, admins and finance).
- **Sign-up**: a referral link remembers its code for 90 days; the sign-up form has **Referral code (optional)**. The company is attributed at its first sign-in; a registered lead with the same registration number wins over a code or link.
- **Settings → Subscription**: "You joined through …", **Add code** before the first payment, **Not right?** (a dispute to BookOne), **Hide our name**.
- **Control Room → Partners**: Attributions (record a referral by hand with a reason and evidence, approved by a second operator; void or end) and Disputes (uphold or reject); each partner gets a **Commission** tab.
- **Commission**: earned when a payment clears (licence and add-ons before VAT × the locked rate), released after 45 days (a yearly payment one twelfth a month), taken back on refunds and chargebacks; never for the company's own people. Payouts come in v2.81.0.
- Migration 103; CoreGuard 2.29.0 (G26 parts 2 and 3; checks CG-R01, CG-R02, CG-R06).
- CHG: `docs/changes/CHG-20261219-referrals.md`.

## 2026-12-19 — Partner registry, Partner Hub and notifications (v2.79.0, item 12)

- **Partner Hub** at `/hub` (any BookOne sign-in, no company needed; "Invite and earn" button in the top bar): apply as an individual or business, accept the Partner Agreement and Referral Terms, then turn on two-factor, add NIC or passport, bank letter and payout account. Profile, Team and Security; notifications in the Hub and by email.
- **Control Room → Partners**: review applications, verify or reject documents and payout accounts, approve, ask for information, refuse, suspend or end; make roles live; publish new versions of the terms; see BookOne's outgoing emails; settings.
- Identity and bank numbers encrypted (optional `PARTNER_DATA_KEY`); a role goes live only with an approved partner, a verified ID, both agreements and an owner with two-factor; a changed bank account waits 7 days before payouts.
- Migration 102; CoreGuard 2.28.0 (G26 part 6: terms and acceptances never change).
- CHG: `docs/changes/CHG-20261219-partner-registry.md`.

## 2026-12-19 — Two-factor: operator setting and Skip for now (v2.78.0, item 12)

- Control Room → Access → **Two-factor sign-in for operators**: must use it (recommended, default) or may sign in without it, and how many days they may skip (default 7, from the first time they are asked).
- The setup screen offers **Skip for now** while days are left; ordinary users are still never asked.
- Migration 101 (policy, first prompts, session skips; the database refuses a skip after the grace period).
- CHG: `docs/changes/CHG-20261219-two-factor-skip.md`.

## 2026-12-19 — Fix: lone category tile and paste over a selection (v2.77.2)

- A shop with one category no longer shows that tile across the whole page on wide screens.
- In the page editor, pasting a table or picture over selected text now replaces it instead of adding below.
- Found while building the WatercolorLK website on staging. CHG: `docs/changes/CHG-20261219-website-logo-favicon.md` (Follow-up fixes).

## 2026-12-19 — Website logo and browser icon; image build fixed for two-factor (v2.77.1)

- Websites → a website → Design: new **Logo and browser icon** group. The logo replaces the shop name in the top bar; the browser icon is cut to a square (512 px). Every shop now has a browser icon: until one is uploaded it is the shop's first letter on its main colour (`/favicon.svg`, and `/favicon.ico` points to it). Storefront API `GET site` adds `logoUrl` and `faviconUrl`.
- The Docker web image failed since v2.76.0: the browser login helper stopped at the new two-factor step for Control Room operators. The helper now sets up the authenticator from the key on screen and enters fresh codes; the health-check test removes it afterwards.
- CHG: `docs/changes/CHG-20261219-website-logo-favicon.md`.

## 2026-12-19 — Rich website pages and a new shop look (v2.77.0)

- Websites → a website → Pages: the five policies and up to 30 pages of the owner's own, each in a page editor with headings, bold, italic, underline, lists, quote, links, pictures, tables and a line; paste from Word keeps headings, lists, links and tables. Own pages have an address (`/pages/{slug}`), published or draft, and are linked in the top menu, footer, both or not at all.
- Pages are saved as BookOne's page document (JSON), checked on the server (safe links, the website's own pictures only, size limits) and drawn by the shop as elements, never HTML. Storefront API `GET pages/{slug}`; `GET site` adds `pageLinks` and `heroImageUrl`.
- New shop look: header with phone menu drawer and desktop menu row, home page hero in three looks (photo upload or product collage), "why buy here" row, category tiles, featured and new products, promise band, contact card; better product cards, list, product page, two-column cart and checkout, four-column footer. New design settings: hero look and photo, benefits row, promise band.
- Migration 100 (`storefront_pages`, `storefront_media`, RLS, no delete, no move to another website). Local browser run on bookone_test at 375, 768, 1272 and 1920 px; five layout findings fixed.
- CHG: `docs/changes/CHG-20261219-website-pages-and-shop-look.md`.

## 2026-12-19 — Two-factor sign-in (v2.76.0, item 12)

- Authenticator-app codes (TOTP) with ten recovery codes, asked once per session after the password or Google. Optional for everyone in **Account → Security** (shield button); required for Control Room operators, who set it up at their next sign-in.
- A session that owes its code opens nothing and cannot change the account; five wrong codes lock tries for 15 minutes.
- Control Room → Access shows who has it on and can reset it with a reason (platform history).
- Migration 099 (secrets AES-256-GCM, recovery codes HMAC, keys from the environment: optional `MFA_ENCRYPTION_KEY`).
- CHG: `docs/changes/CHG-20261219-two-factor-sign-in.md`.

## 2026-12-19 — Fix: websites move to the current shop base domain (v2.75.2)

- A website's BookOne address was saved with the base domain of the day it was made (before v2.71.0 the web service never got `STOREFRONT_BASE_DOMAIN`, so it was `bookone.lk`). Opening Websites or the website now adds `{name}.{current base}` as primary and removes the old BookOne address (kept for history, audit-logged); a brand's own domain stays primary.
- CHG: `docs/changes/CHG-20261219-website-base-domain.md`.

## 2026-12-19 — Fix: keep the BookOne invoice tables out of the schema push (v2.75.1)

- The image builds for P0c and AI credits failed the drizzle push lock: the four P0c billing tables were not excluded from the schema push on start. They are now; nothing was deployed.
- Turbo re-runs that lock when the push config, migrations or schema change, so a cached pass can no longer hide it.
- CHG: `docs/changes/CHG-20261218-platform-billing-p0c.md` (Follow-up fix).

## 2026-12-18 — AI credits (v2.75.0, item 12)

Owner: "once you successfully commit and push, you can start the next phase as well" (after P0c). The AI credits slice of PARTNER_PROGRAMME_DESIGN.md 6.7. Changes:
- **Credits replace plan budgets:** 1 credit = LKR 1; a finished AI run is charged provider cost × markup (1.5) and paid from the month's allowance (1,000; 300 for a trial), then bought credits, oldest first. With none left the next run is refused; the rest of BookOne keeps working.
- **Buying:** Settings → Subscription → AI credits issues an AI credits invoice from the billing company (credited to 2420, credits not yet used); the credits are added when it is paid, valid 12 months. Paying it never changes access; dunning ignores it.
- **Control Room:** AI → Defaults credit settings, Companies with credits and **Give credits**; Billing → Settings AI credits account.
- **Screens:** AI settings and the AI panel show credits.
- **Fix found in the browser run:** a payment whose receipt posted but whose BookOne payment was not written is now linked on retry instead of posting a second receipt.
- **CoreGuard 2.27.0:** migration 098, guard G24 part 2 (credit lots, usage, draws) and a G26 rule for AI credit invoices, CG-X03 revision 2, CG-R10 revision 4.
CHG-20261218-ai-credits.md.

## 2026-12-18 — BookOne invoices, payments and dunning (P0c, v2.74.0, item 12)

Owner: "Start P0c". The second billing slice. Changes:
- **Billing company:** an operator chooses the BookOne company whose books hold every BookOne invoice and payment (Control Room → Billing → Settings, with days to pay, reminder and dunning days and how to pay).
- **Invoices:** each is an ordinary posted sales invoice of the billing company (its numbering and VAT): the licence and open add-ons at the public price for the period. A customer on trial, active, or read-only after the trial chooses monthly or yearly in Settings → Subscription and gets the first invoice at once. Renewals are issued before the period ends. Printable view.
- **Payments:** bank transfer, card, cheque or cash, posted as a receipt allocated to the invoice; cheques and cards are marked cleared later. A paid invoice moves the period on and makes the company active again.
- **Void:** an unpaid invoice is credited with a sales return and stays on record.
- **Dunning:** reminders at 3, 7 and 14 days overdue are recorded; past due at 14, read-only at 30, suspended at 60 days (settings). The suspended page shows what is unpaid and how to pay.
- **CoreGuard 2.26.0:** migration 097, guard G26 part 2 for invoices, payments and dunning, check CG-R10 revision 3.
CHG-20261218-platform-billing-p0c.md.

## 2026-12-18 — BookOne prices, subscriptions and trials (P0b, v2.73.0, item 12)

Owner: "deployed. start P0 billing". Owner decisions: existing and partner learning companies are **complimentary**; billing ships in two slices, P0b now and P0c (invoices, payments, dunning) next. Changes:
- **Prices:** licence, extra company, extra website and AI credit packs, public and partner, monthly, yearly or once. A change is a new price from a date; earlier prices are kept. Control Room → Billing → Prices.
- **Subscriptions:** one per licence company: free trial, active, payment due, read-only, paused, suspended, cancelled or complimentary. The access gate takes the stricter of the company's own status and its subscription's. Extra companies follow the subscription they are on.
- **Trials:** sign-up starts a 14-day trial (a setting). When it ends the company becomes read-only at once, by a job every 10 minutes and when the company is opened. A notice shows in the last seven days.
- **Complimentary:** every company that existed when migration 096 first ran; operators can make others complimentary with a reason. A new company made in Control Room starts a trial or is complimentary.
- **Screens:** Control Room → Billing (Subscriptions, Prices, Settings); Companies → Subscription tab; ERP Settings → Subscription. The banner names a subscription reason.
- **CoreGuard 2.25.0:** migration 096, guard G26 for prices and subscriptions, check CG-R10 revision 2.
CHG-20261218-platform-billing-p0b.md.

## 2026-12-18 — Fix: new companies in Control Room and the CoreGuard pilot clean-up after the access gate (v2.72.1)

- Control Room → new company opened a read-only connection (an unknown company reads as suspended); that call now ignores the access state.
- `cleanupPilotSeed` deletes each pilot company's access history, so the CoreGuard lab can remove its companies again.
- CHG: `docs/changes/CHG-20261218-access-gate-p0a.md` (Follow-up fix).

## 2026-12-18 — The access gate: active, read-only or suspended (P0a, v2.72.0, item 12)

Owner: "Start P0a access gate". Then "Start full P0 now". Changes:
- **States:** a company is active, read-only or suspended, decided by one database function. An operator sets it in Control Room → Companies → Status, with a reason, a note and a history of every change.
- **Read-only:** every connection to the company is read-only, everyone acts as a Viewer, and guard G26 refuses postings in the database. A banner on every screen says why. The owner can still make a backup.
- **Suspended:** everyone sees a page that names the company and the reason, with the company switcher and sign out. Operators keep Control Room.
- **Channels:** Commerce API keys and AgentBridge are refused (403 `ACCOUNT_BLOCKED`), the website shows "Back soon" with checkout closed, background sync skips the company, AI is off.
- **CoreGuard 2.24.0:** migration 090, guard G26 parts 7–8, check CG-R10.
CHG-20261218-access-gate-p0a.md.

## 2026-12-18 — Licence and pricing model in the partner programme design (roadmap item 12)

Owner: "pls write those in detail to partner program design with all relevent changes". docs/PARTNER_PROGRAMME_DESIGN.md, new sections 6.5–6.10 and decisions D6–D11:
- **One licence, everything included:** one company, every module, unlimited users, locations and POS terminals, one brand website. It replaces the Starter, Growth and Pro plans.
- **Prices:** LKR 7,500 a month to the public and LKR 5,000 wholesale to partners, both + VAT. Yearly is 10 months' price. The wholesale price is the same whatever modules a reseller switches off for a client.
- **Add-ons:** an extra company and an extra brand website, each with public and wholesale prices.
- **AI credits:** a monthly allowance in every licence. Top-ups are sold only by BookOne, straight to the company, never through partners. They never count for commission or support share.
- **Access gate:** full, read-only or suspended, enforced at every way into a company and in the database (release P0a). This closes today's gaps: a suspended company's shop, Commerce API keys and AgentBridge tokens still work.
- **Reserved:** G26 parts 7–8 and checks CG-R09–R10. Open questions Q17–Q21 cover add-on prices, credit amounts, expiry, trial end and founding customers.

## 2026-12-17 — Brand websites R2d: the shop app, search, preview links, `__Host-` cookie (v2.71.0, item 11)

Owner: "Start R2d". Changes:
- **Shop app** `apps/storefront` with template 1 "Mobile Shop":
  - pages: home, products with search, filters and sort, product, cart, checkout with BookOne's live quote, track order, the policy pages and contact;
  - it talks only to the Storefront API and has no database or ERP code;
  - it is phone first, with a CSP nonce for each request.
- **Search:** `q` on the Storefront API's products. Every word must match the name, SKU, brand, categories, tags or variant options.
- **Preview:** Website → Publish → **Open preview** opens a draft or paused website at its own address for 4 hours. It is read only, and checkout stays closed.
- **ERP cookie:** on https it is `__Host-better-auth.session_token`, so shops on sibling subdomains can never see the ERP session. Everyone is signed out once.
- **Deployment:**
  - a `bookone-storefront` image from GitHub Actions;
  - a `storefront` stack service under the `shops` profile;
  - Traefik no longer serves `/api/storefront` on the public ERP hosts.
- **Not met:** the product page's 109 kB First Load JS against the design's 100 KB budget is recorded.
CHG-20261217-brand-websites-r2d.md.

## 2026-12-17 — VAT on website delivery fees, a company setting (v2.70.0, item 11)

Owner: "Make it a setting". Changes:
- **Setting:** Tax → VAT settings → Delivery fees: **Charge VAT (recommended)** or **Outside VAT** (`sales_settings.vat_on_delivery`, migration 095, default on).
- **Websites:** with it on, the quote charges VAT on goods and delivery fee together, and the invoice carries the fee as a taxed "Delivery" line on 4050 Delivery charges. With it off, the fee stays freight outside VAT. Each order keeps the choice made when it was placed.
- **CoreGuard 2.23.0:** CG-C01 revision 2 counts lines without a product as delivery; three new detector cases.
- WooCommerce and custom shops are unchanged.
CHG-20261217-vat-on-delivery.md.

## 2026-12-16 — Brand websites R2c: Storefront API, checkout, staff confirmation (v2.69.0, item 11)

Owner: "Start R2c". Changes:
- **Storefront API v1:** `/api/storefront/v1`, behind one platform secret plus a host lookup (docs/STOREFRONT_API.md).
- **Checkout:**
  - BookOne prices the cart itself; a stale total is refused;
  - stock is checked and held;
  - the quote is stored once;
  - order numbers look like `LANKATEA-261216-0001`;
  - a repeated checkout gets the same receipt.
- **Staff side:**
  - Online orders shows **To confirm** for a waiting website order;
  - **Confirm and post invoice** posts the invoice from the quote;
  - money is recorded in Sales → Receive Payments, and Mark paid is refused for websites.
- **Website settings:** when invoices post (default: when staff confirm) and how long unconfirmed stock is held (default 2 days).
- **Fixed, found by CoreGuard (CG-A05, A01, A08):** delivery fees on sales invoices were in the document total but not in the journal. They now post to 4050 Delivery charges, outside VAT. Older commerce invoices with shipping keep the short entry until a correction is approved.
CHG-20261216-brand-websites-r2c.md.

## 2026-12-14 — Brand websites R2b: the Websites screens (v2.68.0, item 11)

Owner: "Start R2b". New **E-commerce → Websites**:
- **List:** one row per website (brand, address, status, products), 10 a page, with search, status filter and sort.
- **New website:** brand, template (Mobile Shop), website name checked as you type, and stock location. It makes a draft website with its own BookOne website channel (orders wait for staff) and its `{name}.bookone.lk` address, in one transaction.
- **Site editor:** Design (settings form drawn from the template, with a phone and computer preview), Pages (with starting text), Delivery and payment (four kinds of delivery choice; cash on delivery and bank transfer), Products, Domains, Publish (checklist; Publish, Pause, Open again, Close).
- **Not open yet:** Publish stays off until `STOREFRONT_PUBLIC=1`, which comes with the shop app (R2d).
- **Channels:** a website channel cannot be made in Channels and never gets a Commerce API key.
- **Rules:** template, page, delivery and status rules live in `packages/commerce/src/site-builder.ts`.
No new money rule: G25 and CG-C02 (R2a) cover what it writes. CHG-20261214-brand-websites-r2b.md.

## 2026-12-14 — Brand websites R2a: data, CoreGuard rules, price quote (v2.67.0, item 11)

Owner: "start the R2". R2 ships in four parts (R2a data and rules, R2b Websites screens, R2c Storefront API and checkout, R2d the shop app and the `__Host-` cookie). R2a:
- Migration 089: websites and their addresses, a brand on each channel, a price quote on each order.
- Guard G25: a channel and its website stay on their brand, the brand is set before the first posted order, addresses keep their host, and a quote is written once.
- New checks CG-C01 (a website invoice must match its quote) and CG-C02 (a channel's invoices carry its brand); CoreGuard 2.22.0.
- The server-side price quote and the reserved website names in `packages/commerce`.
- Web-order invoices carry the channel's brand.
No screen changes. CHG-20261214-brand-websites-r2a.md.

## 2026-12-14 — Partner programme design (roadmap item 12)

Owner: "pls implement detailed design doc for this". docs/PARTNER_PROGRAMME_DESIGN.md.
- **Roles:** referrers earn commission for as long as the customer pays (D1); support partners and resellers, both models (D2); a services marketplace where customers pay partner firms directly and BookOne never holds money (D3, agent model); partner staff do not count against a company's user limit (D4).
- **Foundations:** platform billing (today `tenants.plan` is only a label), two-factor sign-in, email notifications, the partner registry, and access grants that replace "impersonate for support".
- **Reserved:** migrations 090–094, guards G26–G28, checks CG-R01–R08, golden company GC-014.
- **Releases:** P0–P5.
- **Compliance:** single-level commission only (Banking Act section 83C), data processing agreements (PDPA 2022), and confirmation by BookOne's lawyer and accounting partners before P1.

## 2026-12-14 — v2.66.2 help pages in the BookOne design system

The in-app help (`/docs`) now uses the app's colours, Inter, the logo, the app's menu, page-title and list-table styles, and one light theme (the dark switch is gone). The title no longer shows twice on every page. Checked at 1920, 1366×768, tablet and 390px phone. CHG-20261214-help-pages-design.md.

## 2026-12-14 — v2.66.1 checked on staging (Tax menu and E-commerce module)

On ZZ-TEST v2.46 VAT: the Tax and E-commerce menus show as designed; the Tax overview matches the VAT summary (18,000 / 1,710 / 16,290); saving Sales settings left VAT registration, rate and the shared-costs setting untouched (edit lock set to 1 and back to 0); every old address lands on its new screen; all existing companies kept E-commerce on; 14 screens clean at 1920, 1366×768, tablet and 390px phone. No findings. CHG-20261213-tax-ecommerce-menus.md.

## 2026-12-13 — Phone-width fix for Online catalogue (v2.66.1)

The v2.66.0 Docker image run failed in the CoreGuard commerce browser test: at 390px Online catalogue was 610px wide. Not new: the Products tab already overflowed on phones; the rewritten test now measures that screen. A grid column on the commerce cards grew to the product table's minimum width; it is now capped (`minmax(0, 1fr)`) so the table scrolls inside its box. The shared settings rows had the same fault (Tax → VAT settings was 502px wide at 390) and get the same cap. CHG-20261213-tax-ecommerce-menus.md.

## 2026-12-13 — Tax menu and E-commerce module (v2.66.0, item 11 release R1)

Owner: "Start R1". docs/changes/CHG-20261213-tax-ecommerce-menus.md. A Tax menu (always on): Tax overview, VAT settings, Input VAT, Withholding tax, Tax numbers; Input VAT and Withholding tax left Purchase, Tax Info left Company. VAT settings saves with its own action and Sales settings no longer writes the VAT columns (a Postgres test proves neither form can change the other's settings). CommerceBridge is the E-commerce module (`ecommerce` switch: on for Growth and Pro, off for new Starter companies, kept on for every company saved before v2.66.0), one screen per old tab: E-commerce overview, Online orders, Online catalogue, Online prices, Payments and delivery, Channels (Settings and Activity), Developer API. Permissions unchanged (each screen keeps its key). Old addresses redirect permanently; `/company/commerce?tab=…` lands on the matching screen with its query. No posting, ledger or API change; CoreGuard unchanged. New help pages Tax and E-commerce; menu wording updated across the help.

## 2026-12-13 — Design: Tax and E-commerce menus, and brand websites (roadmap item 11)

Owner: "write the design". docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md. A Tax menu (always on, recommended) gathers VAT settings, input VAT, withholding tax and tax numbers, with permanent redirects and unchanged permissions. CommerceBridge becomes the switchable E-commerce module, split into Online orders, Catalogue, Prices, Payments and delivery, Channels, Developer API and Websites. Brand websites: a new `bookone_site` channel kind per brand, a separate `apps/storefront` app with no database access, template 1 "Mobile Shop", shops on `{site}.bookone.lk` (ERP at `app.bookone.lk`) with the ERP session cookie moved to `__Host-` first, and own domains through Cloudflare for SaaS. Prices come from BookOne's quote, never the browser; COD and bank transfer, card gateways with item 8. Reserved: migration 089, guard G25, CG-C01 and CG-C02. Releases R1 (menus) to R4 (cards). Owner decisions D1–D6 recorded; open questions Q1–Q8 have recommended defaults.

## 2026-12-13 — v2.64.4 and v2.65.0 checked on staging; table and AI history fixes (v2.65.1)

Staging (ZZ-TEST v2.46 VAT): the v2.64.4 loose ends all show as intended. Input VAT on shared costs works end to end: 40 % setting, a "Both" cash purchase posted 7,200 claim / 10,800 to rent, the Input VAT screen and VAT summary agree, and reversing it marks it Undone and clears the totals. One finding fixed: a shared under-1100px rule made the input VAT tables split dates and ratios over lines at tablet; the VAT summary dates no longer split either. Also fixed (owner report): long chat titles made the AI History view wider than the panel and clipped its icons; titles now shorten with … and show in full on hover. Records: CHG-20261213-input-vat-apportionment, CHG-20261213-staging-loose-ends.

## 2026-12-13 — Input VAT on shared costs (v2.65.0)

Roadmap item 5 is built: a company with taxable and exempt sales claims only the taxable share of VAT on shared costs (fixed provisional ratio by default, or the month's sales), exempt-use VAT goes to cost, and a year-end adjustment corrects the year to its actual share. CoreGuard 2.21.0 (G20, CG-T04, CG-T05, CG-T02 rev 2). Golden: 12/12 companies pass with the eight apportionment events running. Checked on staging (see the entry above). Stock items with shared VAT are refused for now (later item).

## 2026-12-13 — Loose ends from the staging checks (v2.64.4)

v2.64.3 checked on staging. v2.64.4 clears the loose ends: opening assets must be in the books before "register it only" (the ZZ-TEST VAT asset findings are test data and stay), the health group covers assets, the dashboard explains the gap between open invoices and the 1300 balance, React #418 on the dashboard and POS, the cheque deposit form, and a silent account swap in reconciliation entries. Check on staging after deploy (see the CHG). Open: balance-sheet accounts for reconciliation entries and the agent (needs a design and its own posting type). Next: item 5, input VAT apportionment.

## 2026-12-13 — Reconciliation reads the bank's ledger (v2.64.1, v2.64.2, v2.64.3)

v2.64.0 checked on staging with the live model; the agent works. Fixed in v2.64.1: dishonoured cheques showed as money in on the reconciliation (now read from the ledger, CoreGuard CG-L15), and the workbench was covered by the docked AI panel at 1366. After deploy: on ZZ-TEST v2.46 VAT's December reconciliation, CHQ-RTN-0001 shows −12,500 beside the returned cheque line; Control Room health shows CG-L15 clean. v2.64.2 fixes the v2.64.1 CI failure (an ambiguous column in the new ledger query; it also stopped Refresh). v2.64.2 checked on staging: the cheque sign, Refresh and CG-L15 are right; v2.64.3 stops the action dock covering the last rows beside the AI panel at 1366. Open: ZZ-TEST v2.46 VAT has 6 critical fixed-asset register differences (since 11 Dec, shown under "Customers & suppliers" in health); the receivables figures on the ZZ-TEST VAT dashboard differ (57.3K, overdue 58,250, customer balance 59,250); staging hydration error #418 on the dashboard and POS. Next: items 5, 6 and 8.

## 2026-12-12 — Reconciliation agent built (v2.64.0, AI Release B)

The reconciliation agent is built and checked locally against a stand-in model. On staging after deploy: give the "Reconciliation agent" role a model if Control Room's defaults do not (Sonnet 5.5 is the default), run it on a ZZ-TEST reconciliation, check its suggestions against the statement, confirm a few and set one aside; also ask the books a few questions (v2.63.2) and recheck the v2.62.1 refund sheet. Next: items 5, 6 and 8.

## 2026-12-12 — AI questions on Anthropic fixed (v2.63.2)

On staging, v2.63.1's key and connection work, but every question failed because of the tool schemas sent to Anthropic. v2.63.2 fixes it and adds Recent failures to Control Room → AI. After deploy: ask a few questions on ZZ-TEST and compare with the reports; recheck the v2.62.1 refund sheet. Release B (reconciliation agent) is being built next.

## 2026-12-12 — AI mark "Orbit" (v2.63.1)

The AI panel has its own animated mark and mascot. The compose files now pass `PLATFORM_SECRETS_KEY` to the web container, so it can be set in the Portainer stack. On staging after deploy: add `PLATFORM_SECRETS_KEY` to the stack and update it, add the Anthropic key in Control Room → AI, test the connection, turn the AI module on for one company and ask a few questions; then the evals. Also still to do: recheck the v2.62.1 refund sheet. Next: Release B (reconciliation agent), then items 5, 6 and 8.

## 2026-12-12 — Built-in AI Release A built (v2.63.0)

The AI panel, Ask the books, Company → AI Settings and Control Room → AI are built and checked locally against a stand-in model; no live model has answered yet. On staging after deploy: set `PLATFORM_SECRETS_KEY`, add the Anthropic key in Control Room → AI, test the connection, turn the AI module on for one company and ask a few questions; then the evals. Also still to do: recheck the v2.62.1 refund sheet. Next: Release B (reconciliation agent), then items 5, 6 and 8.

## 2026-12-11 — Loyalty points checked on staging (v2.62.1 fix)

v2.62.0 works on staging. v2.62.1 fixes the POS refund sheet for bills paid with points (it showed the full amount as cash). Recheck the refund sheet on staging after deploy. Next: item 5 input VAT apportionment.

## 2026-12-11 — Loyalty points built (v2.62.0)

Loyalty points are built and checked locally (earn, pay with points, returns, expiry, corrections, screens, Z report, assistants). Check on staging after deploy: turn points on, a POS sale to a customer, pay with points, a return, the Expire tab. Next: item 5 input VAT apportionment, then items 6 and 8, then the AI module.

## 2026-12-11 — Phase C checked on staging

v2.61.0 verification rounds work on staging. The Company-only sign-up still needs a fresh sign-up to check. Next: item 7 loyalty points; the AI module comes after item 8.

## 2026-12-11 — AI-native design written

AI_AGENTS_DESIGN covers the AI panel, Ask the books and the reconciliation agent (nothing built). Nine owner decisions are open in its section 15, including build order (D2) and pricing (D3).

## 2026-12-11 — Fixed assets phase C built (v2.61.0)

Asset verification rounds are built and checked locally; check on staging after deploy (start, count, approve with a signature, report, the Due filter). Next: item 7 loyalty points.

## 2026-12-11 — Decisions for items 5–8 and fixed assets

The owner accepted the recommendations. Where more than one approach is valid, it is a company setting with the recommendation as the default. Next: fixed assets phase C, then loyalty, input VAT, deferred revenue and online shop settlement.

## 2026-12-11 — Design docs for roadmap items 5–8

Design docs written for input VAT apportionment, deferred revenue, loyalty points and online shop settlement (nothing built). Owner decisions and accountant questions are listed in ROADMAP_REMAINING; fixed assets phase C, then items 5–8 one at a time, after the answers.

## 2026-12-11 — Registration: Company only for now (v2.60.3)

v2.60.3: sign-up offers Company (Pvt Ltd); personal finance and sole prop show Coming soon; icons replace emoji. Check with a fresh sign-up on staging after deploy.

## 2026-12-11 — Stocktake v2.60.2 checked on staging

v2.60.2 checked on staging: the Scheduled table fits at 1366 and 1920, and at 768 it scrolls inside its card. The stocktake section is closed; input VAT apportionment (roadmap item 5) is next.

## 2026-12-11 — Stocktake staging recheck 2 (v2.60.2)

v2.60.1 fixes confirmed on staging; v2.60.2 fits the Scheduled table at 1366; recheck after deploy.

## 2026-12-11 — Stocktake staging recheck (v2.60.1)

v2.60.1 staging recheck of stocktake fixes red errors, the dashboard dialog and the schedule table; recheck after deploy.

## 2026-12-10 — Stocktake complete (v2.60.0)

v2.60.0 stocktake section complete (Releases A–D): scheduled counts, campaigns, reminders and assistant read tools added; staging layout check of v2.59–2.60 next.

## 2026-12-10 — Stocktake Release C1 (v2.59.0)

v2.59.0 stocktake undo, category counts, count sheet search and scan, attempt history; scheduled counts, campaigns, reminders and AgentBridge read tools next.

## 2026-12-10 — Backup covers four more modules (v2.58.1)

v2.58.1: cheques, withholding tax, stocktakes and fixed assets are in Company → Backup; stocktake Release C next.

## 2026-12-10 — Withholding tax completed (v2.58.0)

v2.58.0 withholding tax checked on staging and completed; stocktake Releases C and D next.

## 2026-12-10 — Design system recheck 2 (v2.57.2)

v2.57.2 tablet table wrapping in tabs; recheck after deploy.

## 2026-12-10 — Design system recheck (v2.57.1)

v2.57.1 fixes found rechecking v2.57.0 on staging; recheck after deploy.

## 2026-12-10 — BookOne design system (v2.57.0)

v2.57.0: every new or restructured screen follows the BookOne design system (UI_DESIGN_RULEBOOK), enforced by design-system.test.ts; recheck on staging next.

## 2026-12-10 — Asset screens as tabs (v2.56.1)

v2.56.1 asset screens reworked after the staging pass; recheck on staging next.

## 2026-12-10 — Asset labels, photos and scan page (v2.56.0)

v2.56.0 fixed assets phase B complete; phase C (verification rounds) next.

## 2026-12-10 — Asset places, custodians and moves (v2.55.0)

v2.55.0 asset where/who with signatures and brand transfers; phase B part 2 (photos, files, QR, barcodes, labels, scan page) next.

## 2026-12-10 — Separate assets in one save (v2.54.0)

v2.54.0 many assets in one save; phase B (photos, tags, QR, locations) next.

## 2026-12-10 — Asset screens rework (v2.53.6)

v2.53.6 asset screens reworked; bulk asset creation next.

## 2026-12-10 — Stock Levels cost label (v2.53.5)

v2.53.5 Stock Levels cost label follows costing method; staging asset flow checked.

## 2026-12-10 — Purchases to asset accounts (v2.53.4)

v2.53.4 purchases can capitalise to asset accounts; staging check in progress.

## 2026-12-10 — Asset register list pattern (v2.53.3)

v2.53.3 asset lists match the Products list; staging check in progress.

## 2026-12-10 — Usual fixed asset categories (v2.53.2)

v2.53.2 adds the usual asset categories button; staging check in progress.

## 2026-12-10 — Fixed assets main menu (v2.53.1)

v2.53.1 Fixed assets has its own menu; staging check of v2.53.0 in progress.

## 2026-12-10 — Fixed assets module phase A (v2.53.0)

v2.53.0 Fixed assets phase A built (module off by default); staging check pending.

## 2026-12-10 — Withholding tax on supplier payments (v2.52.0)

v2.52.0: withholding tax built; DB tests and golden replay to run where Postgres is available; staging check pending.

## 2026-12-10 — Stock Levels values FIFO stock by its own lots (v2.51.4)

v2.51.4: Stock Levels FIFO valuation fixed; staging check pending.

## 2026-12-09 — Stocktake: plain costing names, no-location help, write-down quantity (v2.51.3)

- v2.51.3: stocktake wording after first staging posting. Follow-up: Stock Levels values at last cost even under FIFO.

## 2026-12-09 — Stocktake: leave a line out before posting; Jobs page no longer fails on an unknown job (v2.51.2)

- v2.51.2: stocktake leave-out before posting; Jobs page fix. Next: post a stocktake on staging (needs FIFO or average costing in the test company).

## 2026-12-09 — Stocktake help page builds again (v2.51.1)

- v2.51.1: fixes the v2.51.0 web build (help page text). Next: staging check of stocktake posting.

## 2026-12-09 — Inventory stocktake Release B: approve and post; count stock with no location (v2.51.0)

- v2.51.0: stocktake can be posted (shrinkage, surplus, damaged to quarantine, FIFO write-down) and stock with no location can be counted. Next: staging check of the posting screen; Release C (reversal, category scope, count sheet search); stocktake tables in the company archive.

## 2026-12-09 — Stocktake staging fixes; dialogs not covered by busy overlay; top bar at 768 (v2.50.2)

v2.50.2: stocktake staging fixes. Open: counting stock that has no location (Default) needs a CoreGuard design decision.

## 2026-12-09 — Back link compact everywhere; menu icon tooltips for every item (v2.50.1)

v2.50.1: Back link and menu tooltip fixes (owner report). Staging check of v2.50.x pending.

## 2026-12-09 — Inventory stocktake Release A: count and review (v2.50.0)

v2.50.0: Stocktake Release A (count and review, G14/G15/CG-I07, CoreGuard 2.10.0). Release B (posting) waits for the owner and accountant decisions in STOCKTAKE_DESIGN.md section 9. Staging check pending.

## 2026-12-09 — Customers and vendors: brand and location filters, last activity (v2.49.0)

v2.49.0: customers and vendors can be filtered by brand and location of their documents and sorted by last activity. Staging check pending.

## 2026-12-09 — Add product: long tabs scroll; descriptions in their own tab (v2.48.3)

v2.48.3: Add product descriptions reachable (Description tab, scrolling tabs). Check on staging after deploy.

## 2026-12-09 — Cheque screens checked on staging, five layout fixes (v2.48.2)

v2.48.2: cheque screens checked on staging (v2.48.1); five small layout fixes. AgentBridge cheque ability switch still unchecked on staging (no connected assistant).

## 2026-12-08 — CI fix: G13 in the guard manifest (v2.48.1)

v2.48.1 fixes the v2.48.0 CI failure (G13 missing from the guard manifest); staging check of cheques pending after the image is published.

## 2026-12-08 — Cheque management, AgentBridge cheque tools, ERP docs (v2.48.0)

Roadmap item 2 (cheques received) built in v2.48.0; staging check at three sizes pending after the image is published.

## 2026-12-08 — Expert reviews staging fixes (v2.47.3)

v2.47.3: staging fixes for Expert reviews. Next: recheck on staging, then the roadmap (cheques, WHT, Assets).

## 2026-12-08 — CoreGuard gate record for the v2.47.1 CI fix (v2.47.2)

v2.47.2: CI gate record for the v2.47.1 fix. Next: check Control Room → Expert reviews on staging.

## 2026-12-08 — CI fix for v2.47.0 (v2.47.1)

v2.47.1: CI fix for the expert certification release. Next: check Control Room → Expert reviews on staging.

## 2026-12-08 — Expert certification of the golden companies (v2.47.0)

Expert certification built (v2.47.0): reviewer portal, Control Room → Expert reviews, standards library, guard G12. Next: check the Control Room screen on staging, then the roadmap (cheques, WHT, Assets).

## 2026-12-03 — VAT on unlinked credit notes, discounts allowed, POS layout (v2.46.2)

v2.46.2: credit note VAT choice, discounts allowed, POS layout fix. Next: expert certification (v2.47.0).

## 2026-12-03 — Staging check of v2.46.0 and two screen fixes (v2.46.1)

v2.46.1: freight fields on Purchases and Cash purchases; linked amount credit notes save and show VAT. Next: expert certification (v2.47.0).

## 2026-12-03 — The 9 open golden differences are built (v2.46.0)

v2.46.0: all 12 golden companies match their keys; CGW-0001 closed

## 2026-12-03 — Exact VAT cents (found by property P01) (v2.45.1)

v2.45.0 has no image because property P01 found the VAT fault; v2.45.1 fixes it.

## 2026-12-03 — CoreGuard Steps 9 and 10: golden replay, property and mutation tests (v2.45.0)

Steps 9 and 10 are implemented. Open golden differences and waivers: CHG-20261203-coreguard-step-9. First ledger-core and checks mutation report: next record.

## 2026-12-03 — CoreGuard Step 12: separate database logins (v2.44.0)

CoreGuard Step 12 done in code. Staging needs the owner's SQL and passwords (docs/coreguard/DATABASE_LOGINS.md); until then CG-P03 stays red there. Next: Step 9 (golden replay), then Step 10.

## 2026-12-03 — CoreGuard Step 11: hash chain, remaining checks, exact stock costs (v2.43.0)

Step 11 done: hash chain and all 43 checks. Stock lots and the inventory account now agree after discounts, freight, bills at another price and returns. Next: Step 12, then 9 and 10.

## 2026-12-03 — CoreGuard Step 8 finished (v2.42.0)

Step 8 done in code. Next: Steps 11, 12, 9, 10.

## 2026-12-03 — CoreGuard Step 8a (v2.41.0)

CoreGuard Step 8 in progress (8a done). bookone-qa rulebook 1.1.0 has BR-1 to BR-6.

## 2026-12-02 — CoreGuard gate findings on Step 7 (v2.40.9)

Step 7 passes the gate. Next: Step 8.

## 2026-12-02 — CoreGuard 7i - every customer and supplier line names the party (v2.40.8)

Step 7 done in code. Next: Step 8, allocations and third-party payments.

## 2026-12-02 — CoreGuard 7h - sales and purchase documents on ledger-core (v2.40.7)

No file outside ledger-core writes to the ledger. Next: 7i, the party on control lines.

## 2026-12-02 — CoreGuard 7g: documents, receipts and payments on the posting service (v2.40.6)

Step 7g done locally.

## 2026-12-02 — CoreGuard 7f: stock on the posting service (v2.40.5)

Step 7f done locally.

## 2026-12-02 — CoreGuard 7e: incorporation on the posting service (v2.40.4)

Step 7e done locally.

## 2026-12-02 — CoreGuard 7d: hire money on the posting service (v2.40.3)

Step 7d done locally.

## 2026-12-02 — CoreGuard 7c: Simple Entry and reversals on the posting service (v2.40.2)

Step 7c done locally.

## 2026-12-02 — CoreGuard 7b: advances and opening balances on the posting service (v2.40.1)

Step 7b done locally.

## 2026-12-02 — CoreGuard Step 7a: the posting service (v2.40.0)

Next: move the writers one by one (7b-7h), then the party guard (7i) and Step 8. See [CHG-20261202-coreguard-step-7](changes/CHG-20261202-coreguard-step-7.md).

## 2026-12-02 — CoreGuard Step 6: gate, lab and certificate (v2.39.0)

Images now need a passed gate and lab. Next: staging update and certificate on the Health check screen; owner decides on branch protection (B3) and the lab in the container; Step 7. See [CHG-20261202-coreguard-step-6](changes/CHG-20261202-coreguard-step-6.md).

## 2026-12-02 — Old opening stock gets its location (v2.38.1)

Migration 069 repairs the 10 CG-I01 findings on staging at the next stack update. Next: recheck staging; Step 6. See [CHG-20261202-opening-stock-location-repair](changes/CHG-20261202-opening-stock-location-repair.md).

## 2026-12-02 — CoreGuard worker and Health check running on staging (v2.38.0)

7 companies checked; 2 have 10 findings, all from opening stock saved without a location before v2.37.1. Next: the owner decides on repairing those rows; confirm the daily check of 2026-12-03 01:30; then Step 6. See [CHG-20261202-coreguard-steps-4-5](changes/CHG-20261202-coreguard-steps-4-5.md).

## 2026-12-02 — CoreGuard Steps 4 and 5 in the code (v2.38.0)

Next: the owner runs `scripts/coreguard/create-db-logins.sql` on staging and sets the CoreGuard URLs in Portainer (B4), then the staging checks of Steps 4 and 5; then Step 6 (CI gate, lab, certificate). See [CHG-20261202-coreguard-steps-4-5](changes/CHG-20261202-coreguard-steps-4-5.md).

## 2026-12-02 — Cost of sales follows FIFO lots to the cent (v2.37.3)

Next: CoreGuard Steps 4 and 5. See [CHG-20261202-sales-fifo-cost](changes/CHG-20261202-sales-fifo-cost.md).

## 2026-12-02 — Stock write-offs follow FIFO cost (v2.37.2)

Next: Sentinel report on a copy of staging, then Step 4 (worker container). See [CHG-20261202-writeoff-fifo-cost](changes/CHG-20261202-writeoff-fifo-cost.md).

## 2026-12-02 — CoreGuard Step 3 deployed to staging (v2.37.0); stock and document gaps fixed (v2.37.1)

Staging showed `v2.37.0 · 4c41ae0`. Owner decision: use the golden answer keys now, as drafts, before accountant sign-off. Next: Sentinel report on a copy of staging, then Step 4 (worker container). See [CHG-20261202-stock-document-gaps](changes/CHG-20261202-stock-document-gaps.md).

## 2026-12-02 — CoreGuard Step 3: checks and CLI on master, CI passed (v2.37.0)

Next: the Sentinel report on a copy of staging (owner access needed), BR-6 in bookone-qa; then Step 4 (worker container). See [CHG-20261202-coreguard-step-3](changes/CHG-20261202-coreguard-step-3.md).

## 2026-11-28 — CoreGuard Step 2 complete (v2.36.1)

Guards live on staging; smoke test incl. archive restore passed. Next: BR-6 in bookone-qa, then Step 3 (sentinel checks and CLI). See [CHG-20261128-coreguard-step-2](changes/CHG-20261128-coreguard-step-2.md).

## 2026-11-28 — CoreGuard Step 2 live on staging (v2.36.1)

Guards 060–063 run on staging; smoke test passed except the archive-restore step. Next: restore check, BR-6 in bookone-qa, then Step 3 (sentinel checks). See [CHG-20261128-coreguard-step-2](changes/CHG-20261128-coreguard-step-2.md).

## 2026-11-28 — CoreGuard Step 2: database guards (v2.36.0)

Guards are written and tested in CI; merge waits for the staging preflight (0 duplicates) and owner action B4 (maintenance login). After deploy: fingerprint backfill and the staging smoke test. See [CHG-20261128-coreguard-step-2](changes/CHG-20261128-coreguard-step-2.md).

## 2026-11-28 — CoreGuard Step 1: writers guard-ready (v2.35.3)

Writers are atomic and exact, ready for the Step 2 database guards. Next: Step 2 (guards 060–063); owner action B4 (maintenance login on staging) is needed there. See [CHG-20261128-coreguard-step-1](changes/CHG-20261128-coreguard-step-1.md).

## 2026-11-28 — CoreGuard Step 0: Rule Zero and governance (v2.35.2)

CoreGuard (docs/coreguard/IMPLEMENTATION_GUIDE.md v2.1) is now binding through Rule Zero. Step 0 done in its own PR; next is Step 1 (make the existing writers guard-ready). See [CHG-20261128-coreguard-step-0](changes/CHG-20261128-coreguard-step-0.md).

## 2026-11-28 — Tablet fit: Advances, Modules, Journal; phone size dropped (v2.35.1)

Owner: tablet is the smallest size. Fixed sideways scroll at 768 on Advances and Modules, Journal row clipping. See [CHG-20261128-tablet-fit](changes/CHG-20261128-tablet-fit.md).

## 2026-11-28 — Calm Control Room: overview, companies, access, health check (v2.35.0)

Plain status and event words, registry filters, overview statement; Accounts head spacing. See [CHG-20261128-calm-control-room](changes/CHG-20261128-calm-control-room.md).

## 2026-11-28 — Calm Journal and Accounts; plain Advances wording; Company tab review fixes (v2.34.0)

Journal as expandable entries plus a debits/credits statement; Accounts calm head and Built-in tags; Advances wording; backup counts and role casing fixed. See [CHG-20261128-calm-journal-accounts](changes/CHG-20261128-calm-journal-accounts.md).

## 2026-11-28 — Calm Company tabs: details, tax, brands, locations, domains, backup (v2.33.0)

Folded lists with edit-in-place, registry controls, DNS record with Copy, restore folded; unused tax numbering fields folded with a pointer to Sales settings. See [CHG-20261128-calm-company-tabs](changes/CHG-20261128-calm-company-tabs.md).

## 2026-11-28 — Calm Sales, Purchase, Inventory and Rental settings (v2.32.0)

Settings kit with sticky Save, switches and registry selects; tills archive asks first; Jobs highlights at once. See [CHG-20261128-calm-settings-screens](changes/CHG-20261128-calm-settings-screens.md).

## 2026-11-27 — No browser pop-ups anywhere; Jobs Save always visible (v2.31.2)

All 11 window.confirm/prompt calls replaced by BookOne dialogs (askConfirm/askText), enforced by a test; rule book updated. See [CHG-20261127-no-browser-popups](changes/CHG-20261127-no-browser-popups.md).

## 2026-11-27 — CI fix for the Jobs screen source check (v2.31.1)

See [CHG-20261127-people-jobs-tooltips](changes/CHG-20261127-people-jobs-tooltips.md).

## 2026-11-27 — People and Jobs simplified; one sidebar tooltip; docs bubble stays on screen (v2.31.0)

Team and Groups merged into People; Jobs is a Company tab with plain descriptions and No access / View / Edit controls. See [CHG-20261127-people-jobs-tooltips](changes/CHG-20261127-people-jobs-tooltips.md).

## 2026-11-27 — Switches everywhere, Control Room module switches, plain Activity, Transactions head (v2.30.0)

Batch 2 of the calm-screens rollout. See [CHG-20261127-switches-modules-activity](changes/CHG-20261127-switches-modules-activity.md).

## 2026-11-27 — Sidebar hints, docs button, Company tabs, Commerce API, reverse confirmation (v2.29.0)

Batch 1 of the calm-screens rollout. See [CHG-20261127-shell-company-tabs-reverse](changes/CHG-20261127-shell-company-tabs-reverse.md).

## 2026-11-27 — Reports: professional statements with print/PDF and Excel; Dashboard charts (v2.28.0)

Four statements in the SLFRS for SMEs presentation with comparatives, checks and account notes; calm Reports screen with pictures; A4 print/PDF pack with basis of preparation and signatures; Excel export. Dashboard: sentence case, tone accents, Where the money went chart, coloured aging; still no page scroll. See [CHG-20261127-reports-statements-dashboard](changes/CHG-20261127-reports-statements-dashboard.md).

## 2026-11-27 — Commerce review fixes: linked products card, phone order cards, plain switches (v2.27.1)

Staging review of the Commerce redesign on the live store. See [CHG-20261127-commerce-calm-redesign](changes/CHG-20261127-commerce-calm-redesign.md).

## 2026-11-27 — Commerce Integrations redesigned as a calm screen (v2.27.0)

Plain store status line, Overview with one next step and an at-a-glance statement, Orders list and order side by side, plain wording, ?tab=products fixed, readable keys and activity, API log capped at 10. See [CHG-20261127-commerce-calm-redesign](changes/CHG-20261127-commerce-calm-redesign.md).

## 2026-11-27 — Print design editor: no sideways scrolling (v2.26.1)

The editor's left panel fits its width; part names show in full with their location underneath. See [CHG-20261127-calm-rulebook-agentbridge-print-designs](changes/CHG-20261127-calm-rulebook-agentbridge-print-designs.md).

## 2026-11-27 — Calm-screen rule book; AgentBridge redesign; print designs with assistant tools (v2.26.0)

Rule book docs/UI_DESIGN_RULEBOOK.md plus the .ux-* kit is now mandatory. AgentBridge screen redesigned. New Company → Print designs: 11 print items with compulsory parts, versions, person-only approve/use/delete, logo/signature/stamp images, an editor, and AgentBridge tools for assistants to create and version designs (no delete). See [CHG-20261127-calm-rulebook-agentbridge-print-designs](changes/CHG-20261127-calm-rulebook-agentbridge-print-designs.md).

## 2026-11-27 — Bank reconciliation: one progress count; added entries listed (v2.25.5)

Home and the reconcile screen both count items to decide (a matched pair is one item). The finished BookOne list now shows entries added from bank lines. See [CHG-20261127-bank-recon-ui-redesign](changes/CHG-20261127-bank-recon-ui-redesign.md).

## 2026-11-27 — Bank reconciliation: November finished end to end; report in plain words (v2.25.4)

November was matched, finished and reported on staging at 0 (the manual cheque match works on v2.25.3). The dock hides idle buttons when nothing is left, and the reconciliation report uses the same plain words as the workspace. See [CHG-20261127-bank-recon-ui-redesign](changes/CHG-20261127-bank-recon-ui-redesign.md).

## 2026-11-27 — Bank reconciliation: match a bank line by hand; cheque numbers kept (v2.25.3)

Picking a Bank-only line and a BookOne entry now shows Confirm match (it showed Create). Detailed view search finds entries waiting in a BookOne-only row, and waiting items carried from an earlier month can be matched by hand in both views. Imported statements keep the cheque or reference number. Import wording and one-step card fixes. November reached Left to explain 0 on staging; one cheque pair is left until deploy. See [CHG-20261127-bank-recon-ui-redesign](changes/CHG-20261127-bank-recon-ui-redesign.md).

## 2026-11-27 — Bank reconciliation: carry waiting items to the next month; screen polish (v2.25.2)

Items left waiting to clear are carried into the next month and matched when they reach the bank (no double entry); entries already matched in another month are never offered again; cheques match by number up to 7 days apart. Screen fixes from the staging review: exact fit, phone lists, compact home table and a what's-next card, centred one-question import steps, a plain totals statement and save wording. See [CHG-20261127-bank-recon-ui-redesign](changes/CHG-20261127-bank-recon-ui-redesign.md).

## 2026-11-27 — Bank reconciliation screens redesigned (v2.25.0)

Reconcile fills the window with one balance line (Left to explain), a To do filter and an action bar that says what to do; home shows your reconciliations with a how-it-works panel; import uses four named steps and a wider guide panel. Clearer match reasons, month names for one-month statements, search without already-matched entries; Simple Entry uses the shared dropdown and date controls. See [CHG-20261127-bank-recon-ui-redesign](changes/CHG-20261127-bank-recon-ui-redesign.md).

## 2026-11-27 — Bank reconciliation verified on staging; sample file public (v2.24.1)

The October test month now finishes as Reconciled (difference 0.00). The practice statement linked from the guide downloads without signing in. See [CHG-20261127-bank-recon-month-walkthrough](changes/CHG-20261127-bank-recon-month-walkthrough.md).

## 2026-11-27 — Bank reconciliation: works for new companies, plain words, beginner guide (v2.24.0)

A full October month was reconciled in the browser on staging (test company, synthetic statement). The run found that BookOne's balance ignored opening balances, so a new company could never finish; it now uses the ledger like Accounts. Bank charges, SMS fees, insurance and interest get the right category suggested; 'salaries' is recognised. Import and reconciliation screens use plain words, Opening balances shows a bank example, and a step-by-step guide with a downloadable sample statement was added. See [CHG-20261127-bank-recon-month-walkthrough](changes/CHG-20261127-bank-recon-month-walkthrough.md).

## 2026-11-27 — Commerce WP3–WP7 verified on staging; Developer tab times (v2.23.2)

Reservations (hold, all-or-nothing, extend, change, expiry, release), the feed filter, webhook delivery and retries, customers, order reads, validate, packing slip, stats, related and new arrivals were checked on staging with a temporary sandbox key (since revoked). Developer tab times now show Sri Lanka time like the Orders tab. See [CHG-20261126-commerce-wp3-wp7](changes/CHG-20261126-commerce-wp3-wp7.md).

## 2026-11-26 — CoreGuard cleanup for the new commerce tables (v2.23.1)

Tests only: CoreGuard teardown deletes API-call, webhook, customer and reservation rows before the test connection (v2.23.0 passed all tests but failed cleanup). See [CHG-20261126-commerce-wp3-wp7](changes/CHG-20261126-commerce-wp3-wp7.md).

## 2026-11-26 — Commerce WP3–WP7: reservations, webhooks, order details, customers, stats (v2.23.0)

Websites can hold stock during card checkout (the POS cannot sell held units), receive signed webhooks with retries, filter the change feed, send addresses, delivery, coupons and fees with orders, read full orders and invoice links, return lines, sync customers (matched to POS customers), and read sales stats, related products and new arrivals. Staff see webhooks, checkout holds and the API call log on Developer, and order details, Mark returned and a packing slip on Orders. OpenAPI 1.4.0, new Webhooks guide. See [CHG-20261126-commerce-wp3-wp7](changes/CHG-20261126-commerce-wp3-wp7.md) and [docs/commerce/RELEASE-WP3-WP7.md](commerce/RELEASE-WP3-WP7.md).

## 2026-11-26 — Commerce mapping preview no longer leaves Apply busy (v2.22.1)

Preview mapping runs on its own instead of through the form, so Apply mapping enables as soon as the preview is ready (fixes the CoreGuard failure on v2.22.0). See [CHG-20261126-commerce-wp2-pricing](changes/CHG-20261126-commerce-wp2-pricing.md).

## 2026-11-26 — Commerce WP2: price lists, sales, quantity prices, /pricing (v2.22.0)

Each website can sell at its own price list, with was prices, scheduled sales, quantity prices and customer-group lists (e.g. wholesale). New Commerce **Prices** tab with per-product editing and a bulk "sell price ±%" tool. Websites get `GET /pricing?sku=`, `customerGroup=`, `effectivePrice`, a `price` change event, and a non-blocking PRICE_MISMATCH warning on order validation. Developer docs, the operator guide and OpenAPI 1.3.0 updated. See [CHG-20261126-commerce-wp2-pricing](changes/CHG-20261126-commerce-wp2-pricing.md) and [docs/commerce/RELEASE-WP2.md](commerce/RELEASE-WP2.md).

## 2026-11-26 — Dropdowns stay open while scrolling (v2.21.1)

Shared select menus no longer close when the page or their own list scrolls; they follow the field and close only when it leaves the view (fixes the WP1 CoreGuard failure and the Payments dropdown closing on staging). See [CHG-20261126-commerce-wp1-catalog](changes/CHG-20261126-commerce-wp1-catalog.md).

## 2026-11-26 — Commerce WP1: Catalog API, variants, photos, channel publishing (v2.21.0)

Websites can import the products BookOne publishes to them (variants, photos, categories, product brands, weights, specifications, price, stock) through the new Catalog API, with paging, updatedSince, ETags and a public photo URL. Staff get an Online store tab and photo gallery on products, product brands, bulk publishing per website with a missing-weight list, a safety buffer and a sandbox sample catalog. Developer docs rewritten as a full custom-website integration guide plus a Catalog API page. See [CHG-20261126-commerce-wp1-catalog](changes/CHG-20261126-commerce-wp1-catalog.md) and [docs/commerce/RELEASE-WP1.md](commerce/RELEASE-WP1.md).

## 2026-11-26 — CoreGuard diagnostics for the commerce mapping check (v2.20.3)

Tests only: the commerce spec logs what keeps the Apply button busy; bank-recon uses an exact "Finished" match. See [CHG-20261126-commerce-wp0-web-orders](changes/CHG-20261126-commerce-wp0-web-orders.md).

## 2026-11-26 — Faster Commerce page load (v2.20.2)

Also records v2.20.1: CoreGuard commerce specs updated for the new Developer/Products tabs (the v2.20.0 image build failed on the old tab names).

Web orders load in one query per store and one tenant session; CoreGuard mapping check allows the preview to settle. See [CHG-20261126-commerce-wp0-web-orders](changes/CHG-20261126-commerce-wp0-web-orders.md).

## 2026-11-26 — Commerce WP0: web orders, held stock, clearer Commerce screen (v2.20.0)

Web orders now show on a new Orders tab with Confirm, Mark paid, Dispatch (courier + tracking), Delivered, Cancel and Refund. Cash-on-delivery and bank-transfer orders hold stock on receipt (also blocking POS when negative stock is blocked). New GET /payment-methods and order/mapping/publish change events. Commerce Integrations is reorganised into Overview, Orders, Products, Payments, Settings, Developer and Activity. See [CHG-20261126-commerce-wp0-web-orders](changes/CHG-20261126-commerce-wp0-web-orders.md) and the website release note [docs/commerce/RELEASE-WP0.md](commerce/RELEASE-WP0.md).

## 2026-11-26 — Payments card button layout (v2.19.1)

The Create clearing account button no longer stretches. See [CHG-20261126-commerce-payment-settings](changes/CHG-20261126-commerce-payment-settings.md).

## 2026-11-26 — Payments settings for store connections (v2.19.0)

Each commerce connection now has a Payments section: a default account for paid orders, an account per payment method the store sends (any gateway, bank transfer or COD), and a button to create a clearing account per gateway. Paid web orders settle there instead of staying open in receivables; unsettled ones show in Activity. See [CHG-20261126-commerce-payment-settings](changes/CHG-20261126-commerce-payment-settings.md).

## 2026-11-26 — Commerce race, numbering, returns, POS refunds (v2.18.1)

Fixed QA-1126-16..21: concurrent last-unit orders no longer oversell (per-product lock; commerce never goes negative; settings load by tenant); invoice numbers and party codes are allocated under a lock with unique indexes after a repair migration; commerce cancel/refund use the original customer and failures show in Activity with Retry; POS refunds need a manager; commerce VAT posts as a tax invoice when it matches, otherwise review; negative stock defaults to Block. See [CHG-20261126-commerce-race-returns-pos](changes/CHG-20261126-commerce-race-returns-pos.md).

## 2026-11-26 — QA retest fixes, 15 findings (v2.18.0)

Fixed QA-1126-01..15 from the bookone-qa retest (PR #129): OAuth consent 303; permission gates on discounts, domains, bank import/reconciliation and product archive; display-name duplicate parties plus an owner merge; duplicate file and duplicate supplier-invoice messages; clear AgentBridge commit refusals; permission refusals redirect instead of 500; and P3 copy/order fixes. See [CHG-20261126-qa-retest-fixes](changes/CHG-20261126-qa-retest-fixes.md).

## 2026-11-26 — Simple Entry ignores rental fleet bays (v2.17.12)

Simple Entry no longer lists the rental fleet bays (On rent, Repair, Wash) as locations, so companies without real locations are not forced to pick one. See [CHG-20261126-simple-entry-fleet-locations](changes/CHG-20261126-simple-entry-fleet-locations.md).

## 2026-11-26 — Journal memo uses tenant account name (v2.17.11)

Simple Entry journal lines now carry the workspace's own account name as the memo, matching the preview and stored category. See [CHG-20261126-category-inferrer-packs](changes/CHG-20261126-category-inferrer-packs.md).

## 2026-11-26 — Category name is the tenant's account name (v2.17.10)

The Simple Entry category preview and the stored transaction now name the account the entry actually posts to (the workspace's own account name), not the default chart name. Staging data was reset to empty on owner request; a pre-wipe backup is kept in the postgres volume. See [CHG-20261126-category-inferrer-packs](changes/CHG-20261126-category-inferrer-packs.md).

## 2026-11-26 — Category guesses follow the workspace chart (v2.17.9)

Simple Entry category suggestions in personal and sole-prop workspaces now use their own chart: business costs without a household account go to General Expense instead of Healthcare/Food & Household/Education, and household words (groceries, pharmacy, tuition) map to the matching personal accounts. Company behaviour is unchanged. See [CHG-20261126-category-inferrer-packs](changes/CHG-20261126-category-inferrer-packs.md).

## 2026-11-25 — Company CoA names, per-host links, additive schema push (v2.17.6)

Company workspaces created through sign-up no longer keep personal account names (6500 Healthcare → Office Supplies Expense; migration 052 repairs existing unposted accounts). Invite/print/redirect links use the host the user is on (allowlisted). Startup schema sync is additive-only: drizzle-kit 0.31 `push --force` had been dropping 92 RLS policies, disabling RLS on 92 tables and dropping 91 indexes on every boot before SQL migrations rebuilt them. See [CHG-20261125-coa-links-additive-push](changes/CHG-20261125-coa-links-additive-push.md).

## 2026-11-25 — Staging also served on staging.clossyan.com (v2.17.5)

Traefik now routes `staging.clossyan.com` as well as `bookone.clossyan.com` to the staging web container, and Better Auth trusts both origins via `BETTER_AUTH_TRUSTED_ORIGINS`. Test accounts for agents/QA live on the staging.clossyan.com host. See [CHG-20261125-staging-test-host](changes/CHG-20261125-staging-test-host.md).

## 2026-11-25 — Stop drizzle push dropping Better Auth tables (v2.17.4)

**Staging incident in v2.17.3:** drizzle-kit 0.31 `push --force` dropped the seven `auth_*` tables (SQL-only, not in the Drizzle schema); migration 005 recreated them empty. Staging logins and sessions were wiped; BookOne users (10), tenants (13) and accounting data are intact. v2.17.4 adds `tablesFilter: ['*', '!auth_*']` to `packages/db/drizzle.config.ts` plus a regression test. See [CHG-20261125-drizzle-push-auth-tables](changes/CHG-20261125-drizzle-push-auth-tables.md). Users re-register with the same email to regain access. No staging DB backup exists. Production must not get v2.17.3 without this fix.

## 2026-11-25 — Dependency security upgrades (v2.17.3)

Candidate **2.17.3** on `fix/v2173-dependency-security-upgrades` from origin/master `05bdd7c` / v2.17.2. Upgrades next 15.5.29, better-auth 1.7.28, drizzle-orm 0.45.4 / drizzle-kit 0.31.11, xlsx 0.20.3 (SheetJS CDN), vitest 4, plus pnpm overrides; `pnpm audit` goes from 68 advisories (7 critical) to 2 (1 moderate, 1 low). No source changes. See [CHG-20261125-dependency-security-upgrades](changes/CHG-20261125-dependency-security-upgrades.md). Deploy to staging first and check the entrypoint drizzle-kit push log. Login, Google OAuth, AgentBridge OAuth and XLSX import remain LIVE-UNVERIFIED. BookOne is not customer-ready.

## 2026-11-21 — Single-line sidebar nav rows (v2.17.2)

Candidate **2.17.2** on `fix/v2172-sidebar-single-line` from origin/master `b2e6ca2` / v2.17.1. Sidebar children show icon and name on one aligned line. Visible nav subtitles including View only and Opens in a new tab are removed. Documentation still opens in a new tab with an external-link icon and screen-reader announcement. See [CHG-20261121-sidebar-single-line](changes/CHG-20261121-sidebar-single-line.md). Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-21 — Documentation navigation freeze repair (v2.17.1)

Candidate **2.17.1** on `fix/v2171-docs-theme-navigation` from origin/master `6067a89` / v2.17.0. The docs theme observer skips class/`data-theme` writes that already match, so `/docs` child pages stay responsive after the URL updates. See [CHG-20261121-docs-theme-navigation](changes/CHG-20261121-docs-theme-navigation.md). Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — Docs, Commerce API, AgentBridge mapping, BookOne-first catalog (v2.17.0)

Candidate **2.17.0** on `feat/v2170-docs-api-mcp-catalog` (CI follow-up after `29f56c6` lint/ab04 red). Baseline origin/master `e6df41c` / v2.16.4. Public Developers & Integrations docs, Commerce OpenAPI 3.1 catalog bootstrap, AgentBridge mapping tools behind a separate grant, Woo plugin 1.2.0 draft publish, migration 051. Woo live checkout remains not-run. Real Codex/Claude mapping discovery is LIVE-UNVERIFIED. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — Commerce layout, setup evidence and stock fan-out (v2.16.4)

Candidate **2.16.4** on `feat/v2164-commerce-ui-sync-followup` from origin/master `a67a86e` / v2.16.3. Compact store selector, create-as-own-view, mapping empty states, review-first Activity, refuse zero-item publish, and fan-out stock events to other mapped connections at the same location. Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — Commerce first-visit and setup layout (v2.16.3)

Candidate **2.16.3** on `feat/v2163-commerce-live-ui` from origin/master `3fdd9f7` / v2.16.2. First visit uses a heading, purpose sentence and one New connection action. Setup shows Create a connection → Connect your website → Map products and test sync. Connected stores use a compact header, distinct credential and posting sections, and readable Mapping/Activity tables. Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — Commerce authorized posting ensures the customer without a session (v2.16.2)

Candidate **2.16.2** on `fix/v2162-commerce-authorized-ensure-party` from origin/master `2771a1e` / v2.16.1. Docker web image `44736222130` HTTP last-unit was still 202 `needs_review` (`No authenticated session with tenant context`) because `ensureParty` read cookies. This candidate passes the connection owner into `ensureParty`. Commerce UI from v2.16.0 is unchanged. Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — Commerce authorized posting uses connection owner scope (v2.16.1)

Candidate **2.16.1** on `fix/v2161-commerce-authorized-posting-scope` from origin/master `0a1c6f0` / v2.16.0. Docker web image `44735130720` Pilot custom-bank HTTP last-unit returned 202 `needs_review` because authorized commerce posting read the missing browser session for location scope. This candidate loads the connection owner scope instead. Commerce UI from v2.16.0 is unchanged. Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — Commerce UI and operations repair (v2.16.0)

Candidate **2.16.0** on `feat/v2160-commerce-ui-operations-repair` from origin/master `c4d3655` / v2.15.3. Fixes credential query-string leakage, invoice money mapping, restock line refs, claim-before-post, Commerce page layout/tabs/mapping preview/activity queue, Woo job durability and payment evidence. Plugin ZIP 1.1.0. CoreGuard HTTP last-unit requires posted + document + remaining 0. Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — CoreGuard commerce UI locator and journal cleanup (v2.15.3)

Candidate **2.15.3** on `fix/v2153-coreguard-commerce-ui-cleanup` from origin/master `c333f9d` / v2.15.2. Docker web image `44721171311` HTTP last-unit passed 202 in 156ms. Playwright then failed because `Commerce Integrations` matched nav and title, and cleanup hit `journal_entries.location_id`. This candidate scopes the title to `main` and deletes recon/journals/transactions before locations. Commerce C1–C3 product behaviour is unchanged. Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — CoreGuard commerce-results.json path (v2.15.2)

Candidate **2.15.2** on `fix/v2152-coreguard-commerce-results-path` from origin/master `b293d9e` / v2.15.1. Playwright wrote commerce evidence two directories above `apps/web`, so CoreGuard would miss `.local/commerce-results.json` after a passing HTTP last-unit. This candidate writes that file under `COREGUARD_ROOT/.local`. Commerce C1–C3 product behaviour is unchanged. Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — CoreGuard Playwright commerce contract (v2.15.1)

Candidate **2.15.1** on `fix/v2151-coreguard-commerce-playwright-contract` from origin/master `c3d742e` / v2.15.0. Docker web image `44720274005` and Production Check `44720274282` failed because the custom-bank Playwright contract required `coreguard-(custom-bank|bank-recon)` only. This candidate keeps commerce in CoreGuard Playwright and widens that contract. Regular e2e ignores the commerce spec. Commerce C1–C3 product behaviour is unchanged. Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — Commerce C1–C3 API, Woo plugin, HTTP client (v2.15.0)

Candidate **2.15.0** on `feat/v2150-commerce-c1-c3` from origin/master `d66d0b5` / v2.14.4. Adds Company Commerce Integrations, Commerce API v1, durable order intake, WooCommerce plugin ZIP 1.0.0, and an independent HTTP test client. Default posting is preview. Oversell policy is review. Reservation mode is disabled. HTTP 2xx is not accounting acceptance. CoreGuard requires the HTTP last-unit 202 result. Woo live checkout remains not-run. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-20 — Bank-recon live retest inbox, posting names, guided search (v2.14.4)

Candidate **2.14.4** on `fix/v2144-bank-recon-live-retest` from origin/master `7513520` / v2.14.3. Live retest of v2.14.3 showed inbox Rs. 0.00 against compare LKR 1,400.00, hardcoded 6800 · Bank fees, and guided Add to BookOne for bank-only. Inbox/compare now share the close formula and Unverified, create lists company account names, and guided searches BookOne first. Seeded CoreGuard still matches existing entries without journals and finishes after the fee and waiting 60. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — CoreGuard recon cleanup (v2.14.3)

Candidate **2.14.3** on `fix/v2143-coreguard-recon-cleanup` from origin/master `7e1b267` / v2.14.2. Docker web image `44573723494` CoreGuard Playwright bank-recon passed in 5.8s, then cleanup failed on recon book-transaction foreign keys. This candidate deletes recon and statement rows before transactions. Import/match/finish behaviour is unchanged. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — Bank-recon CoreGuard ERP import (v2.14.2)

Candidate **2.14.2** on `fix/v2142-bank-recon-erp-import` from origin/master `23efc95` / v2.14.1. Docker web image `44572345551` CoreGuard **Pilot custom-bank** failed Playwright bank-recon: company tenants cannot use `/cashbook/import`. This candidate drives the seeded journey through `/reconciliation/import` and a dedicated file input. Import/match/finish behaviour is unchanged. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — Bank recon Studio web lint (v2.14.1)

Candidate **2.14.1** on `fix/v2141-bank-recon-web-lint` from origin/master `2b4be31` / v2.14.0. Production Check `44571222338` failed web `tsc`. Docker web image `44571222119` CoreGuard oracle/postgres passed, then `next build` failed on the same Studio `||` / `??` mix. This candidate types those two expressions. Bank-recon import/match/finish behaviour is unchanged. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — Bank reconciliation simple compare (v2.14.0)

Candidate **2.14.0** on `feat/v2140-bank-recon-simple-compare` from origin/master `274050f` / v2.13.4. ISO bank files stage with canonical dates. The default compare workbench is Bank statement on the left and BookOne on the right, with Confirm match for existing records and Review & finish only after the difference is explained. Seeded CoreGuard proves import+match create no journals, then fee create + waiting 60 lets Finish succeed at BookOne 1,460 − 60 = bank 1,400. Custom-bank CoreGuard stays. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — Pilot CoreGuard Linux SelectField pick (v2.13.4)

Candidate **2.13.4** on `fix/v2134-pilot-coreguard-linux-select` from origin/master `1c0b008` / v2.13.3. Docker web image `44563210797` failed the unmasked **Pilot custom-bank** step: opening Account line 2 stayed on 2500 after a Playwright force-click of 3000. This candidate picks the filtered option with a native click. Custom-bank amounts and Viewer read-only stay. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — Pilot CoreGuard custom-bank integrated lane (v2.13.3)

Candidate **2.13.3** on `feat/v2133-pilot-coreguard-custom-bank` from origin/master `5a96baf` / v2.13.2. Adds the integrated CoreGuard lane `pnpm coreguard:pilot` that drives actual BookOne against a disposable `bookone_test` database: custom bank 1101, opening 300, internal transfer 100, Viewer read-only, company isolation. Simple Entry From/To includes custom 11xx banks. Setup-order CSV/opening rehearsal and AgentBridge unpaid domestic bill fixture are included. Encrypted restore stays LAST. Live Codex/Claude stay blocked. Owner deploys after the Docker web image is green. Independent staging QA pending. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — Accounts/Advances layout follow-up (v2.13.2)

Candidate **2.13.2** on `fix/v2131-ui-02-accounting-layout` from origin/master `870ccfa` / v2.13.0. Independent desktop review of live v2.13.0 found displaced labels and grouping issues on all six Accounts/Advances routes. v2.13.1 Docker web image failed CoreGuard Playwright UI-02 filter baseline on Linux; this candidate keeps Search/Class/Status on one nowrap row at laptop widths. Shared controls stay. Layout repairs: aligned filters and dates, bounded form shells, grouped identity vs facts vs edit, shared opening tracks, compact empty allocate. COA-01 posting behaviour is unchanged. Owner deploys after the Docker web image is green. Independent staging QA pending. Real Codex/Claude stay unverified. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — Accounts/Advances UI consistency and UI-02 gate (v2.13.0)

Candidate **2.13.0** on `feat/v2130-ui-02-coa-consistency` from origin/master `f2bfed6` / v2.12.2. Live v2.12.2 Accounts/Advances used native selects, native dates, and raw subtype identifiers. This candidate restyles those six routes onto shared BookOne controls and adds CoreGuard UI-02 (AST lint + browser fixture) as a Docker web image publication prerequisite. COA-01 posting behaviour is unchanged. Owner deploys after the Docker web image is green. Independent staging QA pending. Real Codex/Claude stay unverified. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — CoA prerender login redirect (v2.12.2)

Candidate **2.12.2** on `fix/v2122-coa-01-prerender` from origin/master `3efd103` / v2.12.1. Production Check on v2.12.1 passed lint then failed `next build` prerendering `/accounts/import` without a session. This candidate loads tenant first and redirects to login on CoA and Advances pages. COA-01 posting behaviour is unchanged. Owner deploys after the Docker web image is green. Independent staging QA pending. Real Codex/Claude stay unverified. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — CoA web lint types (v2.12.1)

Candidate **2.12.1** on `fix/v2121-coa-01-web-lint` from origin/master `57fcb60` / v2.12.0. Production Check on v2.12.0 failed web `tsc` for account-detail classification fields and advance cash-code literals. This candidate types those surfaces. COA-01 behaviour is unchanged. Owner deploys after the Docker web image is green. Independent staging QA pending. Real Codex/Claude stay unverified. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — Company Chart of Accounts COA-01 (v2.12.0)

Candidate **2.12.0** on `feat/v2120-coa-01-chart-of-accounts` from origin/master `b35762d` / v2.11.5. Business companies maintain a full chart of accounts, add banks and advances, post a balanced opening separately from account create, and see custom 11xx banks in cash/dashboard/cash-flow. Permission catalog stays v2. AgentBridge scopes are unchanged. Taxable advances are refused. Owner deploys after the Docker web image is green. Independent staging QA pending. Real Codex/Claude stay unverified. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — Compact desktop dashboard overview (v2.11.5)

Candidate **2.11.5** on `fix/v2115-dashboard-db02-compact` from origin/master `9ed27aa` / v2.11.4. Live v2.11.4 `/dashboard` required scrolling through duplicate company heading, tall metric cards and always-visible daily tables. This candidate keeps DB-01 metric definitions and makes the default desktop overview fit one viewport. Owner deploys after the Docker web image is green. Independent staging QA pending. Real Codex/Claude stay unverified. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — AgentBridge MCP protocol negotiation (v2.11.4)

Candidate **2.11.4** on `fix/v2114-agentbridge-11-mcp-negotiation` from origin/master `2edf473` / v2.11.3. Live v2.11.3 Codex OAuth succeeded, then `initialize` failed with `UNSUPPORTED_PROTOCOL` for `2025-06-18`. This candidate accepts that protocol, keeps older versions, negotiates unknown versions, and returns Streamable HTTP notification 202 plus `MCP-Protocol-Version` handling. Capabilities stay tools-only. This is not a live-tested Codex tool inventory. Owner deploys after the Docker web image is green, then retries initialize on the existing authorized connector. Independent staging QA pending. Real Codex/Claude stay unverified until that retry. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — AgentBridge exact callback preservation (v2.11.3)

Candidate **2.11.3** on `fix/v2113-agentbridge-10-callback-preservation` from origin/master `45d1f2f` / v2.11.2. Live v2.11.2 Codex login stored `localhost` while Codex redeemed `127.0.0.1` (`redirect_mismatch`, request `4b22d15c`). Next.js NextURL rewrites nested loopback hosts in the authorize query. This candidate reads the Fetch Request URL so the exact callback survives consent, sign-in `from=`, persist and token exchange. Exact redirect matching is unchanged. This is not a live-tested Codex login. Owner deploys after the Docker web image is green, then retries the saved Codex login with a new code. Independent staging QA pending. Real Codex/Claude stay unverified until that retry. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-19 — AgentBridge token-exchange diagnostic (v2.11.2)

Candidate **2.11.2** on `fix/v2112-agentbridge-09-token-diagnose` from origin/master `b7e7499` / v2.11.1. Live v2.11.1 Codex login still returned generic `invalid_grant`. This candidate records a sanitized request id and reason enum for the actual rejection branch, and makes tenant-bound codes win over a tenant hint. Exact redirect matching is unchanged. This is not a live-tested Codex fix; the coding environment cannot query staging token logs. Owner deploys after the Docker web image is green, then retries the saved Codex login and reads the Company AgentBridge last-attempt reason. Independent staging QA pending. Real Codex/Claude stay unverified until that retry. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-18 — AgentBridge login repair and consent UX (v2.11.1)

Candidate **2.11.1** on `fix/v2111-agentbridge-09-login-consent` from origin/master `514e51b` / v2.11.0. Token exchange no longer marks an authorization code used before client, exact redirect, PKCE and expiry checks. Company → AgentBridge no longer labels a consent-only row as an authenticated client. BookOne-owned consent is branded; Codex’s loopback completion page stays client-owned. Keep Inbox OFF, draft-only ON, posting-stop ON. Owner deploys after the Docker web image is green, then retries the saved Codex login. Independent staging QA pending. Real Codex/Claude stay unverified until that retry. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-18 — Company AgentBridge connections UI (v2.11.0)

Candidate **2.11.0** on `feat/v2110-agentbridge-08-company-connections` from origin/master `58eea1a` / v2.10.2. Company → AgentBridge is the place to configure AI access, copy Codex or Claude connection prompts, and manage connected clients. AB-07 login discovery stays. Keep Inbox OFF, draft-only ON, posting-stop ON. Owner deploys after the Docker web image is green, then retries the saved Codex login. Independent staging QA pending. Real Codex/Claude stay unverified until that retry. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-18 — Codex MCP login discovery (v2.10.2)

Candidate **2.10.2** on `fix/v2102-agentbridge-07-codex-login` from origin/master `a12c182` / v2.10.1. Real Codex CLI opened `{issuer}/authorize` and got a 404 because unauthenticated discovery 307'd to `/login`. This candidate publishes OAuth/MCP metadata without a session and aliases `/authorize` to the implemented consent handler. Keep Inbox OFF, draft-only ON, posting-stop ON. Owner deploys after the Docker web image is green, then retries the saved Codex login. Independent staging QA pending. Real Codex/Claude stay unverified until that retry. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-18 — Unblock GitHub Actions web build and DB-01 postgres (v2.10.1)

Candidate **2.10.1** on `fix/v2101-ci-web-build` from origin/master `f3a3b8d` / v2.10.0. Production Check and Docker web image failed on v2.9.0 and v2.10.0 (`node:crypto` in the client connection screen, `'use server'` object exports on `/dashboard`, turbo stripping `DATABASE_URL`, tenant-b isolation expected 0 vs fixture 9999). Keep Inbox OFF, draft-only ON, posting-stop ON. Owner deploys after the Docker web image is green. Independent staging QA pending. Real Codex/Claude stay unverified. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-18 — Persistent AgentBridge signing and connection screen (v2.10.0)

Candidate **2.10.0** on `feat/v210-agentbridge-connect` from origin/master `bcac32a` / v2.9.0. Internal generate-once PKCS8 signing on a named volume so the usual Portainer Re-pull serves JWKS. Connection details live at `/purchase/inbox/connections`. Keep Inbox OFF, draft-only ON, posting-stop ON. Owner deploys after the Docker web image is green. Independent staging QA pending. Real Codex/Claude stay unverified. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-18 — Business overview dashboard DB-01 (v2.9.0)

Candidate **2.9.0** on `feat/v290-dashboard-db01` from origin/master `9a719dc` / v2.8.3. `/dashboard` is a labelled business overview with metric contracts in [DASHBOARD_METRICS.md](DASHBOARD_METRICS.md). CoreGuard Dashboard DB-01 is a Docker web image publication prerequisite. AgentBridge signing PEM_FILE stays. Keep Inbox OFF, draft-only ON, posting-stop ON. Owner deploys after the Docker web image is green. Independent staging QA pending. Real Codex/Claude stay unverified. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-18 — Staging AgentBridge signing file + compose forwarding (v2.8.3)

Candidate **2.8.3** on `fix/v283-agentbridge-signing` from origin/master `e9160f3` / v2.8.2. Compose now forwards AgentBridge public URL, issuer, kid, and a read-only signing-key file. `oauthSigningPem` loads `AGENT_BRIDGE_OAUTH_SIGNING_PEM_FILE`. Feature-branch PR only — owner deploys; do not silently redeploy. Operator steps: [AGENT_BRIDGE_SIGNING_STAGING.md](AGENT_BRIDGE_SIGNING_STAGING.md). Keep Inbox OFF, draft-only ON, posting-stop ON. After owner deploy, public JWKS must be a nonempty RSA list. Real Codex/Claude stay unverified until independent client sessions pass. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-18 — Self-host Noto Serif Sinhala so Production Check can build (v2.8.2)

origin/master merged PR #19 as **2.8.1** `756f9fb`. Production Check `44234985424` failed `next/font/google` (Google CSS `/l/font?kit=` URLs without extensions). Docker web image on that merge succeeded. This candidate vendors Noto Serif Sinhala and uses `next/font/local`, and declares JWKS `runtime` on the well-known route. See [CHG-20261118-local-sinhala-font](changes/CHG-20261118-local-sinhala-font.md). Keep Inbox OFF, draft-only ON, posting-stop ON. After Docker web image is green, owner Portainer Re-pull ON. Independent remaining-only AgentBridge mission stays `docs/qa/CODING-AGENTBRIDGE-06-QA.md`. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-18 — AgentBridge AB-06 independent acceptance repair (v2.8.1)

Candidate **2.8.1** on `fix/v281-agentbridge-06` from origin/master `43233f0` / v2.8.0. Focused repair of independent v2.8.0 service acceptance failures (concurrency, facts hash, category label, approval binding, upload session, archive health, production OAuth). Merged as origin/master `756f9fb`. Independent remaining-only mission `docs/qa/CODING-AGENTBRIDGE-06-QA.md`. After owner deployment of 2.8.2, independent QA retests posting, real Codex/Claude, and recovery LAST. See [CHG-20261118-agentbridge-06](changes/CHG-20261118-agentbridge-06.md) and [AGENT_BRIDGE.md](AGENT_BRIDGE.md). Keep Inbox OFF, draft-only ON, posting-stop ON. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-17 — AgentBridge v1 unpaid service bill workflow AB-05 (v2.8.0)

Candidate **2.8.0** on `fix/v280-agentbridge-05` from origin/master `9eb13da` / v2.7.4. Complete AgentBridge v1 unpaid domestic service/expense bill path with no OCR required, plus staging UI defects AB05-UI-01/02/03. Feature-branch PR only — do not merge or enable existing-company posting. Independent remaining-only mission `docs/qa/CODING-AGENTBRIDGE-05-QA.md`. Codex, Claude, staging financial workflow and recovery LAST are not independently qualified. See [CHG-20261117-agentbridge-05](changes/CHG-20261117-agentbridge-05.md) and [AGENT_BRIDGE.md](AGENT_BRIDGE.md). Keep Inbox OFF, draft-only ON, posting-stop ON. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-16 — AgentBridge approve/post permission keys AB-04 (v2.7.4)

Independent retest of v2.7.3 `382f0d8` found catalog `agent_bridge.approve` / `agent_bridge.post` grants that `allows(..., 'write')` did not recognize for Owner, Accountant and Purchasing (QA draft PR #123). This candidate uses an explicit-key rule plus a persisted `.write` alias so those standard jobs can approve and post. Viewer stays read-only. Flags stay off. Staging remains unchanged. See [CHG-20261116-agentbridge-04](changes/CHG-20261116-agentbridge-04.md). Owner deploys after independent qualification. Do not enable posting until then. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-16 — AgentBridge authorization, reconciliation, restore AB-03 (v2.7.3)

Independent retest of v2.7.2 `2967526` reproduced Viewer stale-scope posting, lost-response document drift, and restore attachment lookup failure (QA draft PR #122). This candidate intersects token scopes with current grants, reconciles receipt and document together, and remaps blob keys with the shared storage-pointer rule. Flags stay off. See [CHG-20261116-agentbridge-03](changes/CHG-20261116-agentbridge-03.md). Owner deploys via Docker web image then Portainer Re-pull ON. Do not enable posting until qualification. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-16 — Type AgentBridge operation receipts for web lint (v2.7.2)

v2.7.1 `4e9b7ba` quality job failed `tsc` on `mapOp` receipt `never`. This candidate types receipts as `OperationReceipt` so the Docker web image can build. Flags stay off. See [CHG-20261116-agentbridge-02-lint](changes/CHG-20261116-agentbridge-02-lint.md). Owner deploys via Docker web image then Portainer Re-pull ON. Do not enable posting until qualification. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-16 — AgentBridge grouped repair AB-02 (v2.7.1)

Independent review of v2.7.0 `ab54e34` reproduced seven acceptance failures (QA draft PR #121). This candidate fails closed on blocking issues at approval and posting, claims one operation per proposal, rejects tokens without finite expiry, refuses agent-minted human approval, implements the OCR HTTP adapter, keeps tenant scope on every store call, and dumps AgentBridge records in tenant archive (connections excluded). Flags stay off. See [CHG-20261116-agentbridge-02](changes/CHG-20261116-agentbridge-02.md). Owner deploys via Docker web image then Portainer Re-pull ON. Do not enable posting until qualification. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-16 — AgentBridge Foundation AB-01 (v2.7.0)

Document Inbox and the shared AgentBridge purchase-bill service land behind company flags that default off. List clipping and docs isolation from UI-NAV-01 stay. See [CHG-20261116-agentbridge-01](changes/CHG-20261116-agentbridge-01.md) and [AGENT_BRIDGE.md](AGENT_BRIDGE.md). Owner deploys via Docker web image then Portainer Re-pull ON. Live OCR, production IdP, and external MCP clients stay BLOCKED. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-16 — Remove sidebar Tiles; keep list clipping fix (v2.6.1)

Sidebar List/Tiles toggle and tile navigation are gone. Accounting View-only children still show Documentation fully; docs still open in a new tab. See [CHG-20261116-remove-nav-tiles](changes/CHG-20261116-remove-nav-tiles.md). Owner deploys via Docker web image then Portainer Re-pull ON. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-16 — UI-NAV-01 sidebar clipping, docs isolation, List/Tiles (v2.6.0)

Accounting View-only children no longer clip Documentation. Documentation opens in a new tab; same-tab history Back restores BookOne chrome. Sidebar List/Tiles toggle defaults to List. See [CHG-20261116-ui-nav-01](changes/CHG-20261116-ui-nav-01.md). Owner deploys via Docker web image then Portainer Re-pull ON. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-15 — Simple Entry write comes from the server home page (v2.5.30)

v2.5.29 Docker web image and Production Check failed compile because client Simple Entry imported `@/lib/access` (`next/headers`). Home now derives `jobCanWrite(tenant, 'Simple Entry')` on the server and passes `canWrite`. Viewer still sees the read-only Record hint. See [CHG-20261115-simple-entry-canwrite](changes/CHG-20261115-simple-entry-canwrite.md). Owner deploys via Docker web image then Portainer Re-pull ON. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-15 — Mission1 grouped register auth, payment validation, purchase VAT preview, labels, VAT summary (v2.5.29)

Mission1 on live `v2.5.28 · 48e4407`: Viewer could see register/VAT Save on `/company/sales` because register actions used `requireTenantContext` without `assertPermission`. Payment helpers parsed `1abc` as 1 and previewed mixed `-1`+cap as a different total than submit. Unsaved claimed purchase 2×60 showed Total 120 with no VAT row. POS service memo showed `18.000000000000004%`. Converted QT/SO displayed “Tax invoice” beside the quote/order number. Reports had no VAT summary. This candidate gates register writes on `company.sales_settings.write`, shares one validated payment batch, shows purchase net/VAT/gross from the posting policy, formats VAT memos, separates document type from tax treatment, and adds a bookkeeping VAT summary on Reports. See [CHG-20261115-mission1-grouped](changes/CHG-20261115-mission1-grouped.md). Owner deploys via Docker web image then Portainer Re-pull ON. Do not replay CONT11 or the POS 118 refund. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-14 — POS linked-return preview uses original VAT (v2.5.28)

CONT10 on deployed `v2.5.27 · dae17ab`: TAX POS sale 2×100 net 200 / VAT 36 / gross 236 accepted. Return lookup of that ticket showed sold 2 / left 2, but selecting one unit previewed refund **100** instead of **118**. No refund was posted. This candidate uses the original ticket stored tax profile for linked-return cart, modal and Complete refund. Commercial/zero-VAT and free returns stay net-only. See [CHG-20261114-pos-linked-return-vat](changes/CHG-20261114-pos-linked-return-vat.md). Owner deploys via Docker web image then Portainer Re-pull ON. Do not repair QA history. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-12 — Purchase input VAT at PO/GRN-to-bill conversion (v2.5.27)

Source qualification of the PO→GRN→bill journey found no supported Claim input VAT choice on PO new, PO convert, or GRN-to-bill convert (direct purchase already had it). This candidate stores informational input-VAT intent on PO/GRN, copies it through conversion, and lets the operator override on the bill. VAT-registered 10×60 Claim posts inventory 600 / input VAT 108 / AP 708 on the bill only. Commercial/no-input stays 600. Non-VAT explicit claims are refused with zero posting. Review branch `fix/v2527-purchase-vat-conversion` — do not merge or deploy in this request. See [CHG-20261112-purchase-vat-conversion](changes/CHG-20261112-purchase-vat-conversion.md). Do not grant fixtures or replay prior money. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-12 — VAT conversion profile and manual POS print (v2.5.26)

Grouped coding candidate from combined qualification 15 passed / 4 blocked / 3 inconclusive on product `a6eda60` / v2.5.25. VAT-registered quotes and orders store intended invoice kind and sale channel without posting tax. Convert copies that profile; convert-to-invoice can override. Tax invoices post output VAT; commercial does not. Ineligible tax invoices are refused with zero posting. POS print mode `manual` skips autoprint, thermal write, and drawer kick on sale, refund, and Z-close. Default print mode stays `browser`. Payment receipts stay on `/sales/payments/receipt?payment=<paymentTransactionId>`. See [CHG-20261112-vat-pos-print](changes/CHG-20261112-vat-pos-print.md). Owner deploys via Docker web image then Portainer Re-pull ON. Do not grant fixtures or replay 11 Nov money. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-11-04 — Rapid04 follow-up hire continuity, bays, Activity (v2.5.25)

Rapid04 follow-up on live v2.5.24 · `e5bb589` after fixture PR93. Charge invoices keep the hire order status. After-return hire invoices do not re-reserve or void the deposit event. Owner can create On rent / Wash / Repair through Locations Type or Create missing hire bays. Activity lists rental booking/event/stock-level rows. Review branch `fix/v2525-rapid04-followup` — do not merge or deploy in this request. See [CHG-20261104-rapid04-followup](changes/CHG-20261104-rapid04-followup.md). A/B accounts already exist; do not recreate them. Fleet 20@50 and after-return settings on A remain unprepared until qualified on this candidate. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-30 — Rapid04 rental permission, agreed charges, cash tender (v2.5.24)

Rapid04 qualification on baseline v2.5.23 · `b89dd78`. Dispatch/return/extend/release now fail closed without `rental.dispatch.write` and rental module. Dirty return is stock-only. Agreed 4450/4400 uses **Invoice hire charges**. Deposit tender defaults to Cash 1000. Charge invoices link the hire document without converting it. Original QA Inventory-off ceiling is unchanged. Review branch `fix/v2524-rapid04-qualification` — do not merge or deploy in this request. See [CHG-20261030-rapid04-rental-security](changes/CHG-20261030-rapid04-rental-security.md). Staging Pro+rental fixture AUTH is separate. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-29 — Rapid02 grouped settlement, allocation UX, activity, return tender (v2.5.23)

Rapid02 on v2.5.22 · `211771e`: 18 passed / 3 failed / 2 inconclusive. Supplier cash refunds posted correct cash/stock/expense but left credits open/paid0. This candidate settles **new** cash refunds (`refunded`, paid=total, balance 0), adds per-source over-balance feedback on both payment forms, adds `/journal/audit`, exposes ordinary sales-return tender, and documents the rental Inventory/Rental module ceiling. Historical Rapid02 refund rows are not rewritten. Review branch `fix/v2523-rapid02-consolidated` — do not merge or deploy in this request. See [CHG-20261029-rapid02-consolidated](changes/CHG-20261029-rapid02-consolidated.md). Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-24 — List BODY return-focus, return paid help, order source link (v2.5.22)

Light07 attempt2 of v2.5.21 · `7458a9c`: 13 passed / 1 operator checkpoint failure / 22 blocked. List Archive cancel now ignores a captured BODY and restores the surviving row Actions button. Sales-return paid/partial badges expose help. Sales orders show a visible source-quotation link on View and `/sales/orders/[id]`. Order print, list/trial export, and actor/audit UI remain unsupported. See [CHG-20261024-light06-focus-order-source](changes/CHG-20261024-light06-focus-order-source.md). Review branch only — do not merge or deploy in this request. Preserve Light07 S600/P200 and converted Q/order 600. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-23 — List return focus and layout-width status help (v2.5.21)

Light05 recovery review of v2.5.20 · `de45536`: 9 passed / 2 failed / 16 blocked / 3 inconclusive. List Archive cancel now returns focus to the surviving row Actions button instead of BODY. Status help at 320/305 layout is capped to 289px so both 8px gutters fit. See [CHG-20261023-light05-list-focus-help](changes/CHG-20261023-light05-list-focus-help.md). Applicable UX refs: UXW-005/018. Do not deploy across an active Light mission. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-22 — Raw header discount, dialog focus, tooltip placement, credit print (v2.5.20)

PR54/PR55 coding mission on inspected master v2.5.19 · `3e9ffee`. Quote header 150% is refused from preserved raw type/value instead of saving a clamped 10 draft. ConfirmDialog and StatusHelp use the existing primitives with focus trap and measured placement. Sales credit print is CREDIT NOTE. Product create/edit is view-only without inventory write. Required-supplier refusal keeps a durable alert. See [CHG-20261022-pr54-header-dialog-credit](changes/CHG-20261022-pr54-header-dialog-credit.md). Do not deploy across an active Light mission. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-21 — Bill-picker remount and split-return source prices (v2.5.19)

Light03 fresh attempt on v2.5.18 · a4a6d65: 18 passed / 2 failed / 2 blocked. Client bill-picker selection now remounts remaining qty/price/vendor instead of leaving empty lines. Added linked-return catalog rows lock the source unit price (catalog 10 does not replace source 100). Branch `fix/v2519-light03-picker-split-price` is on master as `4c3a304`. See [CHG-20261021-light03-picker-split-price](changes/CHG-20261021-light03-picker-split-price.md). Applicable UX refs: UXW-009/010/011; adjacent UXW-002/004/006/012. INV0032 open 300 preserved. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-21 — Incremental UI/UX QA contract (documentation only)

Owner-requested existing-design preservation and shared UX workbook adoption on product v2.5.19 · `4c3a304` without overwriting Light03 code. See [UI_UX_CHANGE_GUIDE](UI_UX_CHANGE_GUIDE.md) and [CHG-20261021-ux-incremental-contract](changes/CHG-20261021-ux-incremental-contract.md). Root AGENTS/.claude, existing list guide, QA contract and CHG template now require scoped compatible changes, external UX/UXW/WB refs, shared-consumer impact and actual evidence. External 48 UX workflows remain draft/unbound/not-run. UXQ-001–004 stay unresolved. No UI code/VERSION/deployment change in this documentation commit. Independent QA retests the existing Light03 build. Backup last. BookOne is not customer-ready.

## 2026-10-18 — Visible partial purchase-return entry (v2.5.18)

Light02 coding mission on frozen v2.5.16 · b2c5205: 12 passed / 2 failed / 4 blocked. This candidate keeps the v2.5.17 required-number correction and 256.50 draft hydration and adds a visible remaining-qty purchase-return path (bill picker, list Return, detail Create return → `/purchase/returns/new?from=`). Independent example: return 1@60 is Dr AP 60 Cr Inventory 60; leftover bills 120+120; stock 4/240. Branch `fix/v2517-pr46-idempotency-hydration` — do not deploy onto remaining frozen Light02 `b2c5205`. See [CHG-20261018-light02-purchase-return-entry](changes/CHG-20261018-light02-purchase-return-entry.md). Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-18 — Rejected-attempt idempotency, draft hydration, return breakdown (v2.5.17)

QA PR #46 coding mission on v2.5.16 · b2c5205. Conclusive create refusals release the pending idempotency claim so a corrected retry can post once; in-flight claims stay busy and committed success replays. Draft invoices restore SKU, product class and line discounts. Return View shows persisted gross/discount/net, header, allocationAdjustment, VAT and credit. Invalid return quantity is a distinct preview state. Bill conversion takes an entered supplier invoice number. Branch `fix/v2517-pr46-idempotency-hydration` — do not deploy while Light02 is executing on frozen `b2c5205`. See [CHG-20261018-pr46-idempotency-hydration](changes/CHG-20261018-pr46-idempotency-hydration.md). Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-18 — Preview header cap, residual line representation, retain fields on error (v2.5.16)

QA PR #44 review of v2.5.15: source diagnostics 13 checks, 7 passed / 6 failed. Linked-return preview now shares remaining-header cap and residual math with posting. Legacy 1.01/1.04 credits keep an explicit last-line allocation adjustment. Failed commercial creates keep submitted dates, notes and selects. See [CHG-20261018-preview-cap-residual-form-retain](changes/CHG-20261018-preview-cap-residual-form-retain.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.16 · <sha7>`. Isolated upgrade cases remain blocked. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-18 — Closing residual 1.01, aggregate return qty, taxed full credit, retained stock error (v2.5.15)

QA HANDOFF on v2.5.14: 87 bounded manual checks, 70 passed / 11 failed / 6 inconclusive. Closing linked returns take leftover source net so the last of 6.95 after 5.94 previews and posts 1.01. Return rows of the same SKU are aggregated (2+2 vs 3 refused). A discounted taxable full return keeps header 13.50 and credits 302.67. Stock shortage keeps the invoice form. See [CHG-20261018-residual-duplicate-tax-form](changes/CHG-20261018-residual-duplicate-tax-form.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.15 · <sha7>`. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-17 — Linked return party, residual rounding, source price, retained validation (v2.5.14)

QA HANDOFF on v2.5.13: 95 bounded manual checks, 88 passed / 6 failed / 1 inconclusive. Source-linked sales and purchase returns inherit and lock the original party; a different party is rejected before mutation. Linked return unit prices are locked so preview matches the posted source credit. The last remaining unit of a 2.99 source previews and posts 0.99. Invalid 150% line discount keeps the entered invoice form. See [CHG-20261017-return-party-rounding-validation](changes/CHG-20261017-return-party-rounding-validation.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.14 · <sha7>`. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-17 — Historical aging, return preview, subtotal labels (v2.5.13)

QA HANDOFF on v2.5.12: 67 bounded manual checks, 61 passed / 4 failed / 2 inconclusive. As-of aging reconstructs later settlements so a 17 Oct receipt of 1 does not reduce 16 Oct AR (181; aggregate 251). Partial-return preview matches posted credits (85.50 / 171). Quote and invoice Subtotal labels show line-net 270 against Discount 13.50 and Total 256.50. Stored totals and journals are unchanged. See [CHG-20261017-aging-return-preview-subtotal](changes/CHG-20261017-aging-return-preview-subtotal.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.13 · <sha7>`. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-16 — Broad-workflow findings (v2.5.12)

QA HANDOFF on v2.5.11: 62 bounded manual checks, 45 passed / 17 failed → nine findings (five P1s). PO remaining now includes GRN-sourced bills and rejects over-receipt. Purchase returns reject a second full return. New line discounts default to percent (3×100 / 10% / header 5% = 256.50). Payment print is allocation-backed. As-of aging excludes later-issued documents. Convert duplicate-bill and over-balance payment return visible errors without posting. Linked return preview copies header discount. Percentage discounts above 100% refuse. See [CHG-20261016-broad-workflow-findings](changes/CHG-20261016-broad-workflow-findings.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.12 · <sha7>`. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-16 — Restricted DB company settings and platform catalog (v2.5.11)

QA HANDOFF on v2.5.10: 303 campaign assertions pass; 129 PostgreSQL pass; HTTPS 23 pass / 2 fail / 1 blocked. BUG-0053 own-invoice GET now passes. `getCompanySettingsData` no longer bootstraps memberships outside tenant context. Platform Admin listing uses a privileged catalog; lookup functions are hardened in forward migration 043. See [CHG-20261016-restricted-settings-platform](changes/CHG-20261016-restricted-settings-platform.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.11 · <sha7>`. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-15 — Restricted DB own invoices (v2.5.10)

QA HANDOFF on v2.5.9: 303 campaign assertions pass; 13/13 owner-DB HTTP pass; HTTP-102 fail (restricted-DB own invoice 307 `/login`) with ten dependents blocked. `getTenantInfo` now re-pins tenant GUC for the `tenants` row after `requireTenantContext` returns. See [CHG-20261015-restricted-tenant-guc](changes/CHG-20261015-restricted-tenant-guc.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.10 · <sha7>`. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-15 — HTTP permissions, session identity, BS as-of (v2.5.9)

QA HANDOFF on v2.5.8: HTTP 9 passed / 8 failed / 9 blocked; PostgreSQL 127 passed / 2 failed. Viewer wrote company details and four settings forms. Product now splits period P&L from as-of balance sheet, seeds Starter modules on additional companies, asserts Viewer-denied settings writes, repairs Owner jobs only, and resolves credential identity without BYPASSRLS. See [CHG-20261015-http-permissions-session](changes/CHG-20261015-http-permissions-session.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.9 · <sha7>`. Restore remains unverified. Backup testing stays last. BookOne is not customer-ready.

## 2026-10-15 — Physical browser reports, receipt, PO vendor, SO preview (v2.5.8)

QA HANDOFF on v2.5.7: physical browser 19 pass / 4 fail; campaign 300 pass / 1 fail (RT-060). Balance Sheet now includes unclosed current earnings so assets 1520 equal liabilities 400 + equity 1120. Receipt print is a client boundary. First PO alternative vendor name saves. Sales-order View uses sales-order labels. See [CHG-20261015-physical-browser-reports-print](changes/CHG-20261015-physical-browser-reports-print.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.8 · <sha7>`. Restore remains unverified. BookOne is not customer-ready.

## 2026-10-15 — Module-off historical document reads (v2.5.7)

QA STATUS on v2.5.6: 292 checks, 291 passed, 1 failed (BUG-0043 / RT-047). Live stamp confirmed **v2.5.6 · d5377d8**. Backup page opens; restore is disabled on a company with records (empty-tenant gate, not restore acceptance). Owner historical invoice detail is now allowed after Sales-off while create/pay stay denied; Warehouse, scope-fault, deny-override and Viewer writes are unchanged. See [CHG-20261015-module-off-historical-read](changes/CHG-20261015-module-off-historical-read.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.7 · <sha7>`. Restore remains unverified. BookOne is not customer-ready.

## 2026-10-14 — QA batch all-or-nothing, returns, VAT, scope (v2.5.6)

QA STATUS on v2.5.5: 292 checks, 273 passed, 19 failed (13 groups). Product now rolls back mixed payment batches, fingerprints payment keys, requires files-pack `dataSha256` when the restore stored it, restores original return cost/discount/tax, charges VAT from classification, refuses excessive discounts and repeat refunds, settles cash credits on liquid tender, and fail-closes document detail plus shop-scope metadata errors. See [CHG-20261014-qa-batch-atomicity-sales-scope](changes/CHG-20261014-qa-batch-atomicity-sales-scope.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.6 · <sha7>`. Restore remains unverified. Browser workflows still pending Admin grant. BookOne is not customer-ready.

## 2026-10-14 — QA campaign atomicity, auth, restore pair (v2.5.5)

Unified QA campaign (bookone-qa PR #15) on v2.5.3: 242 passed, 13 failed, 4 skipped; original 60 source + 49 DB still green. Nine new defect groups. Product now serializes AR payments, completes payment idempotency without `id`, denies Viewer rental-money and stock-transfer writes, rolls back failed deposit/transfer, pairs files packs on `dataSha256` when present, and refuses empty journals / posted AR without a transaction. See [CHG-20261014-qa-campaign-atomicity-auth](changes/CHG-20261014-qa-campaign-atomicity-auth.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.5 · <sha7>`. Restore remains unverified. Full coverage still unfinished (137 workflows; 57 partial, 80 none).

## 2026-10-14 — Archive backup owner-only + restore integrity (v2.5.4)

QA HANDOFF-20261014-backup-plan on v2.5.3: 60 source + 49 PostgreSQL pass; archive helpers 15/1 fail (BUG-0021 Admin resolver). Privileged backup keys now skip RBAC-off full-access. Restore enforces stock/layers and AR/AP vs documents and refuses to complete an invalid files pack. Legacy v2.4.0 pairing is exportId-only. See [CHG-20261014-archive-backup-owner-integrity](changes/CHG-20261014-archive-backup-owner-integrity.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.4 · <sha7>`. Restore remains unverified.

## 2026-10-14 — Form overlay audit (v2.5.3)

Document `submit` capture removed. Client writes use `withFormPending`. AGENTS.md **Form busy overlay** is mandatory for new forms. See [CHG-20261014-form-busy-overlay-audit](changes/CHG-20261014-form-busy-overlay-audit.md). Portainer Re-pull ON after Docker web image. Quote `v2.5.3 · <sha7>`.

## 2026-10-14 — Stuck form overlay (v2.5.2)

“Working… please wait” stayed up after backup, reverse, and sometimes login. Client pending never cleared. See [CHG-20261014-form-busy-overlay-stuck](changes/CHG-20261014-form-busy-overlay-stuck.md). Portainer Re-pull ON after Docker web image is green. Quote `v2.5.2 · <sha7>`.

## 2026-10-14 — Backup page NoSuchKey (v2.5.1)

Company → Backup crashed with MinIO `NoSuchKey` (digest 182952617) when no prepared archive object existed. See [CHG-20261014-tenant-archive-backup-nosuchkey](changes/CHG-20261014-tenant-archive-backup-nosuchkey.md). Portainer Re-pull ON after Docker web image is green. Quote `v2.5.1 · <sha7>`.

## 2026-10-14 — Tenant archive files pack, transformers, reminder (v2.5.0)

Owner applies the matching attachments pack after data restore, sees missing receipts, and gets a 30-day backup reminder. See [CHG-20261014-tenant-archive-files](changes/CHG-20261014-tenant-archive-files.md). Portainer Re-pull ON after Docker web image is green. Quote `v2.5.0 · <sha7>`.

## 2026-10-13 — Tenant archive restore + Control Room nav (v2.4.0)

Owner restores encrypted company data into an empty tenant (phase 2). Control Room menu children show for platform super_admin. Files pack apply shipped later in v2.5.0. See [CHG-20261013-tenant-archive-restore](changes/CHG-20261013-tenant-archive-restore.md). Portainer Re-pull ON after Docker web image is green. Quote `v2.4.0 · <sha7>`.

## 2026-10-13 — Tenant archive export (v2.3.0)

Owner-held company backup phase 1: paired encrypted downloads at Company → Backup. Restore shipped later in v2.4.0. See [CHG-20261013-tenant-archive-export](changes/CHG-20261013-tenant-archive-export.md).

## 2026-10-13 — Physical SKU, posting atomicity, bill approve (v2.2.5)

QA RUN-15 on v2.2.4: foreign SKU on invoice, leftover txn/empty journal, Viewer bill approve. See [CHG-20261013-physical-sku-atomicity-approval](changes/CHG-20261013-physical-sku-atomicity-approval.md). Portainer Re-pull ON after Docker web image is green. Quote `v2.2.5 · <sha7>`.

## 2026-10-13 — Reserved Drizzle client (v2.2.4)

v2.2.3 empty module nav / dashboard `parsers` TypeError: reserved postgres.js clients lack `options`. See [CHG-20261013-reserved-drizzle](changes/CHG-20261013-reserved-drizzle.md). Portainer Re-pull ON after Docker web image is green. Quote `v2.2.4 · <sha7>`.

## 2026-10-13 — Reports, dates, receipt, RLS, reversal (v2.2.3)

QA RUN-12 on v2.2.2: payments pass; `30 Feb 2026` still rolled over; credit 100 inflated reported income; receipt signer, tenant helper, and double reversal still failed. See [CHG-20261013-runtime-reports-dates](changes/CHG-20261013-runtime-reports-dates.md). Portainer Re-pull ON after Docker web image is green. Quote `v2.2.3 · <sha7>`.

## 2026-10-13 — Payment allocation, tender, bank dates (v2.2.2)

QA RUN-10: quality gate verified (A 15/15); remaining source findings B-007 Viewer allocation, B-011 revenue tender, F-004 impossible bank dates. `allocateDocumentPayment` now asserts write + liquid tender; `parseStatementDate` rejects non-calendar dates. See [CHG-20261013-allocation-tender-date](changes/CHG-20261013-allocation-tender-date.md). Portainer Re-pull ON after Docker web image is green. Quote `v2.2.2 · <sha7>`.

## 2026-10-13 — Quality + GHCR gate (v2.2.1)

QA RUN-08: Batch A 14/15, remaining A-014 / BUG-0008 (Docker published while quality was red). Type errors fixed; Docker web image now requires same-workflow lint+typecheck+build+test, including manual dispatch. See [CHG-20261013-quality-release-gate](changes/CHG-20261013-quality-release-gate.md). Portainer Re-pull ON after Docker web image is green. Quote `v2.2.1 · <sha7>`.

## 2026-10-13 — QA finance + sidebar (v2.2.0)

QA PR #5 finance handoff: Viewer reversal denied; cash flow nets sale+reversal; Open AR ignores unposted/archived drafts; Reports period label; Production Check gates GHCR. Sidebar shows first name + job, centered version, logo to dashboard. See [CHG-20261013-finance-qa-and-sidebar](changes/CHG-20261013-finance-qa-and-sidebar.md). Portainer Re-pull ON after Docker web image is green.

## 2026-10-13 — On-screen version (v2.1.0)

Sidebar bottom-left shows `v2.1.0 · <sha>`. Agents must bump `VERSION` before product commits. See [VERSIONING.md](VERSIONING.md) and [CHG-20261013-on-screen-version](changes/CHG-20261013-on-screen-version.md). Portainer Re-pull ON after Docker web image is green.

## 2026-10-13 — Viewer hard deny (QA PR #5)

QA still created customers and invoice drafts as Viewer after `85bb2f3`. Primary Viewer is now read-only even with extra grants. Login shows `build <sha>`. See [CHG-20261013-viewer-hard-deny](changes/CHG-20261013-viewer-hard-deny.md). Pull GHCR after Docker web image is green (Re-pull ON).

## 2026-10-12 — Viewer write denial (BUG-0003 / BUG-0004)

QA PR #4: Viewer created a customer and saved invoice draft `INV-20261012-0001`. Product now denies those writes on the server and hides New/Edit/Archive. See [CHG-20261012-viewer-write-denial](changes/CHG-20261012-viewer-write-denial.md). Pull the new GHCR image after **Docker web image** is green.

## 2026-10-12 — GHCR web image (VPS only pulls)

GitHub Action **Docker web image** pushes `ghcr.io/dinu-sri/bookone-web:latest`. Staging and prod compose have no `web` `build:`. Wait for the Action to go green, then Portainer Update with Re-pull ON. Infra stays `pull_policy: missing`. See [CHG-20261012-ghcr-web-image](changes/CHG-20261012-ghcr-web-image.md).

## 2026-10-12 — QA BUG-0001 / BUG-0002

Simple Entry cash sale posts to 4000. Viewer invoice write denial is a toast/readable page, not a Next.js error. See [CHG-20261012-qa-bugs-0001-0002](changes/CHG-20261012-qa-bugs-0001-0002.md). Rebuild web to pick up.

## 2026-10-12 — Tenant portable archive (design freeze)

Superseded 2026-10-13: phase 1 export shipped in v2.3.0. Restore remains unbuilt. Spec: [TENANT_BACKUP_ARCHIVE.md](TENANT_BACKUP_ARCHIVE.md).

## 2026-10-12 — Remove Control Room test tools; grant admin by email

Health Check is an empty placeholder. Control Room Audit, company reset, demo seed APIs/scripts, and leftover E2E docs (`docs/E2E_*`, `REMOVE_INBUILT_E2E.md`, `PRODUCTION_SMOKE_TEST.md`) are gone. Schema/migration `019` is kept. `PLATFORM_ADMIN_EMAIL` (comma-separated) promotes those users to `super_admin` on signup and login so Control Room appears. Owner must set the env in Portainer and rebuild web. See [CHG-20261012-remove-test-ops](changes/CHG-20261012-remove-test-ops.md).

## 2026-10-12 — Portainer web image install hotfix

Wave 1b is on `master`. Production Check going green does not build the Portainer image. `Dockerfile.web` now uses Debian slim (glibc, same as Actions) and a full workspace copy. Pull latest `master` and rebuild **web only** (never MinIO). Then run bookone-qa denial tests S-0031–S-0033.

## 2026-10-12 — Inbuilt E2E cleanup Wave 1b (product delete)

Branch `chore/remove-inbuilt-e2e` removes the inbuilt runner, `/e2e`, `/api/e2e/**`, and e2e Docker. Tests live in https://github.com/Dinu-Sri/bookone-qa (`0ed1195`). Do not merge to `master` until reviewed. After deploy, run QA denial tests S-0031–S-0033. Operator: stop `bookone-staging-e2e` and the `bookone-e2e.clossyan.com` tunnel. Health-check, company reset, seeds, migrations, MinIO, `/ops/logs` stay.

## 2026-10-12 — Inbuilt E2E cleanup Wave 1a (QA companion)

QA branch `qa/chg-20261012-e2e-denial` at `0ed1195` asserts `/e2e` and `/api/e2e/**` cannot start runs or return artifacts (S-0031/S-0032/S-0033/S-0578). `agent-browse` lives in bookone-qa. Discovery 770; unit 94 passed / 4 skipped. Wave 1b product delete is on this BookOne branch. Health-check, company reset, seeds, and package unit tests stay.

## 2026-10-12 — Inbuilt E2E cleanup Wave 0 (preservation)

Branch `chore/remove-inbuilt-e2e`. Inventory vs https://github.com/Dinu-Sri/bookone-qa (`b9e13bc`) recorded in [CHG-20261012-remove-inbuilt-e2e](changes/CHG-20261012-remove-inbuilt-e2e.md). Tests are preserved in QA (94 unit passed / 4 skipped; 771 browser tests discovered). Public `/e2e` is still live. Wave 1a companion now exists at bookone-qa `0ed1195`. Health-check, company reset, seeds, and package unit tests stay.

## 2026-10-11 — External QA handover

Canonical public QA project: https://github.com/Dinu-Sri/bookone-qa. All development agents must follow [QA_CHANGE_CONTRACT.md](QA_CHANGE_CONTRACT.md) and maintain [change records](changes/README.md). Inbuilt product test consoles, company reset, demo seeds, and Control Room health-check runners are removed. Staging test data is owner-authorized; production is outside QA access.

---

# BookOne v2 — Master Status, Workflows & Operations Guide

> **Audience:** Anyone joining the project (yourself, future AI agents, or a teammate).
> **Last updated:** 2026-06-16
> **Live URL:** https://bookone.clossyan.com
> **Admin access:** Use the approved secret store; never put credentials in this public repository.

This is the single canonical document for **what's built, what's running, what broke and how we fixed it, how to deploy, how to develop locally, and what's next.** It is the companion to `AGENTS.md` (which is AI-specific) and `docs/DEPLOYMENT_WORKFLOW.md` (which is the operational runbook).

---

## Table of Contents

1. [What is BookOne v2](#1-what-is-bookone-v2)
2. [Architecture at a glance](#2-architecture-at-a-glance)
3. [Implementation master plan — done vs in-progress](#3-implementation-master-plan--done-vs-in-progress)
4. [Repository layout](#4-repository-layout)
5. [Data model (PostgreSQL)](#5-data-model-postgresql)
6. [Storage: R2 (Cloudflare)](#6-storage-r2-cloudflare)
7. [Environments & secrets](#7-environments--secrets)
8. [Local development](#8-local-development)
9. [Production deployment — Portainer stack](#9-production-deployment--portainer-stack)
10. [Deployment errors we hit and exactly how we fixed them](#10-deployment-errors-we-hit-and-exactly-how-we-fixed-them)
11. [Code-level conventions & rules](#11-code-level-conventions--rules)
12. [Testing & verification](#12-testing--verification)
13. [What's next (open work)](#13-whats-next-open-work)
14. [Glossary](#14-glossary)

---

## 1. What is BookOne v2

BookOne v2 is a **multi-tenant SaaS accounting & ERP** application, rebuilt from scratch in Next.js 15 (TypeScript, App Router) on top of the proven double-entry accounting logic of the original PHP system. It is built for non-accountants:

- **Simple Entry** is a 4-tile screen (Money In / Money Out / Move Money / Invoice/Bill) with a date, party, amount, free-text description, and a receipt upload.
- **The engine** maps that minimal input to a proper double-entry journal with the right debit/credit accounts, balanced to the cent.
- The user **never** sees "debit" or "credit" in the UI; they just see the result and can override the inferred category if they disagree.

The product positioning and design philosophy is documented in `docs/ACCOUNTING_ENGINE_DESIGN.md`.

---

## 2. Architecture at a glance

```
┌─────────────────────────────────────────────────────────────────┐
│  Browser → Cloudflare DNS → Cloudflare Tunnel (cloudflared)    │
│                                     │                          │
│                                     ▼                          │
│  VPS (Linux)                                                        │
│  ┌─────────────────────────────────────────────┐                │
│  │  Docker stack (Portainer)                        │                │
│  │  ┌────────────┐                                │                │
│  │  │ Traefik    │  ← TLS / routing              │                │
│  │  └─────┬──────┘                                │                │
│  │        ▼                                        │                │
│  │  ┌────────────┐  ┌────────────┐  ┌──────────┐ │                │
│  │  │ bookone-   │  │ bookone-   │  │ bookone- │ │                │
│  │  │ web :3100  │  │ postgres   │  │ redis    │ │                │
│  │  │ (Next.js)  │  │ :5432      │  │ :6379    │ │                │
│  │  └─────┬──────┘  └────────────┘  └──────────┘ │                │
│  │        │                                        │                │
│  │  ┌────────────┐  ┌────────────┐                │                │
│  │  │ bookone-   │  │ cloudflared│  (tunnel)     │                │
│  │  │ minio/S3   │  │            │                │                │
│  │  │ (optional) │  │            │                │                │
│  │  └────────────┘                                │                │
│  └─────────────────────────────────────────────┘                │
└─────────────────────────────────────────────────────────────────┘
                            │
                            ▼
                  ┌────────────────────┐
                  │  Cloudflare R2      │  (receipts)
                  │  bookone-receipts   │
                  └────────────────────┘
```

**Tech stack:**

| Layer | Choice | Why |
|-------|--------|-----|
| Frontend + API | Next.js 15 App Router | SSR + server actions, RSC, type-safe |
| Language | TypeScript (strict) | Catch errors at compile time |
| Monorepo | pnpm workspaces + Turborepo | Fast, isolated, native TypeScript |
| DB | PostgreSQL 16 | RLS, JSON, mature |
| ORM | Drizzle ORM | Type-safe SQL builder, no runtime overhead |
| Auth | Better Auth | Email/password, Google login, verification/reset emails, organization foundation |
| Storage | Cloudflare R2 (S3-compatible) | 10 GB free, no egress fees |
| File upload | AWS SDK v3 (S3 client) | Works with both MinIO and R2 |
| Reverse proxy | Traefik v3 | Auto-TLS, Docker provider |
| Tunnel | Cloudflare Tunnel | No open ports on VPS |
| CI | GitHub Actions | build + lint + typecheck on every push |
| Observability (planned) | Sentry + PostHog | Errors + product analytics |

---

## 3. Implementation master plan — done vs in-progress

Each phase corresponds to a commit on `master`. Replay them in order if you ever need to rebuild from scratch.

### Current checkpoint - 2026-06-21

- Period filtering is wired through Dashboard, Transactions, Journal, Reports, and Reconciliation from the header period picker.
- Bank reconciliation now persists CSV imports, statement lines, automatic matches, and manual Reconciled/Unmatched decisions.
- Period close is implemented through `period_locks`; locked months block new direct entries for that month.
- Reversing entries are available from Transactions and post an opposite journal in the current open period.
- Transaction review now supports search, party, account, low confidence, missing receipt, and unreconciled filters.
- Receipt viewing uses private R2 presigned download URLs from the Transactions page.
- Browser tests live in https://github.com/Dinu-Sri/bookone-qa.
- Customer/vendor parties are reusable records instead of only free-text names.
- Invoices and bills are real AR/AP documents with journal posting and payment allocation.
- Reports v1 now exposes Profit & Loss, Balance Sheet, Cash Flow, General Ledger, and Trial Balance.
- Journal is now the first accounting-engine audit surface: check every posted entry, balance status, debit/credit totals, and ledger integrity before trusting reports or reconciliation.
- Company reset and demo seed tools were removed from the product.
- Settings now includes the company setup foundation: legal company profile, tax identifiers, financial years, brands, locations, tenant memberships, additional company creation, and company switching through tenant-session refresh.

| # | Phase | Status | Commit | Notes |
|---|-------|--------|--------|-------|
| 0 | Legacy audit & architecture docs | ✅ | (pre-monorepo) | README, ACCOUNTING_LOGIC, CHANGELOG |
| 1 | Monorepo scaffold + AGENTS + deployment docs | ✅ | `937de9b` scaffold v2 | pnpm, Turborepo, docker/, docs/ |
| 2 | Docker pipeline working (Traefik, compose, Dockerfile) | ✅ | `3baa35a` | Port 3100 to avoid team-tasks-app |
| 3 | Auto-init entrypoint (migrations + RLS + seed on deploy) | ✅ | `2ded922` | No manual `pnpm db:migrate` needed |
| 4 | Phase 1 — Pure accounting engine + 12 tests | ✅ | `dabfec6` | packages/accounting |
| 5 | Phase 2 — Drizzle schema (9 tables + RLS) | ✅ | `79c517a` | packages/db |
| 6 | Phase 3 — Better Auth login + tenant bridge | ✅ | (current) | Email/password, Google login, verification/reset emails, and BookOne tenant mapping |
| 7 | Phase 4 — `recordEntry` server action | ✅ | `71be731` | Engine + DB transaction + audit |
| 8 | Phase 5 — Login page + entry form wiring | ✅ | `70b136c` | /login + form to recordEntry |
| 9 | Production deploy issues — middleware, cache, pnpm | ✅ | `3e331ea` `ad5fbdb` | Login worked |
| 10 | **Phase A** — Real account selector, date picker, R2 receipts, category override | ✅ | `233b1e2` | apps/web/src/app/actions/* |
| 11 | **Phase B + C** — Dashboard, Transactions, Journal, Reports, Accounts, Reconciliation, Settings | ✅ | `a4d8224` | 7 read pages with real DB data |
| 12 | Period filter actually scopes data | ✅ | (local) | Dashboard / Transactions / Journal / Reports / Reconciliation use `?period=YYYY-MM` or `?period=all` |
| 13 | Multi-company foundation | in progress | (local) | Tenant memberships, additional company creation, and active-company switching are available in Settings |
| 14 | Bank reconciliation wizard (CSV upload) | in progress | (local) | CSV upload preview, exact date/amount matching, and manual Reconciled/Unmatched statuses added; persistence still next |
| 15 | Onboarding wizard (Onborda) | ⏳ | — | First-run tour |
| 16 | Sentry + PostHog | ⏳ | — | Env keys not configured yet |
| 17 | Worker service (apps/workers) | ⏳ | — | Disabled in compose, no source yet |
| 18 | BullMQ cron / scheduled jobs | ⏳ | — | Period close jobs |
| 19 | AI Assistant (OpenAI) | ⏳ | — | Tables exist in `migrations/006_ai_assistant*.sql` |
| 20 | Multi-user invitations | ⏳ | — | Settings page shows 1 user only |
| 21 | Stripe + PayHere billing | ⏳ | — | Env vars reserved in .env.example |

**Recommended next step:** Phase 14 (bank reconciliation CSV upload and matching wizard).

---

## 4. Repository layout

```
BookOne v2
├── apps/
│   ├── web/                        # Next.js 15 App Router (the live app)
│   │   └── src/
│   │       ├── app/                # Routes (/, /login, /dashboard, ...)
│   │       │   ├── actions/        # Server actions (recordEntry, accounts, ...)
│   │       │   ├── dashboard/
│   │       │   ├── transactions/
│   │       │   ├── journal/
│   │       │   ├── reports/
│   │       │   ├── accounts/
│   │       │   ├── reconciliation/
│   │       │   ├── settings/
│   │       │   ├── login/
│   │       │   ├── design-system/
│   │       │   ├── layout.tsx
│   │       │   ├── page.tsx        # Simple Entry
│   │       │   └── globals.css
│   │       ├── components/
│   │       │   ├── layout/bookone-shell.tsx  # Topbar + sidebar
│   │       │   └── ui/bookone-ui.tsx        # Button, Card, Badge, ...
│   │       ├── lib/entry-schema.ts
│   │       ├── lib/demo-data.ts
│   │       └── middleware.ts        # Local middleware (NOT re-exported)
│   └── workers/                    # Disabled — no source yet
├── packages/
│   ├── accounting/                 # Pure TS double-entry engine + inference
│   │   ├── src/
│   │   │   ├── chart-of-accounts.ts            # 20 accounts, 5 types
│   │   │   ├── inference/                      # Tier 1 regex rules
│   │   │   ├── engine/                         # Balanced journal generator
│   │   │   └── index.ts
│   │   └── test/engine.test.ts     # 12 vitest cases, all passing
│   ├── auth/                       # Better Auth + tenant session bridge
│   ├── db/                         # Drizzle ORM, migrations, RLS
│   │   ├── src/schema/             # 9 tables
│   │   ├── src/seed.ts             # Admin user + 20 accounts
│   │   ├── src/db.ts               # Lazy DB connection
│   │   ├── src/helpers.ts          # setTenantContext, withTenantContext
│   │   └── migrations/
│   │       ├── 001_enable_rls.sql
│   │       ├── 005_performance_indexes.sql
│   │       └── 006_ai_assistant*.sql
│   ├── modules/                    # Future: feature flags per tenant
│   └── ui/                         # (currently unused — apps/web has its own)
├── docker/
│   ├── docker-compose.prod.yml     # Production stack definition
│   ├── Dockerfile.web              # Multi-stage build, BUILD_DATE arg
│   ├── Dockerfile.worker           # (unused)
│   └── entrypoint.sh               # Auto-init: migrate → RLS → seed → start
├── docs/
│   ├── ARCHITECTURE_PLAN.md
│   ├── ACCOUNTING_ENGINE_DESIGN.md
│   ├── DEPLOYMENT_WORKFLOW.md      # Operational runbook
│   ├── PORTAINER_SETUP.md         # Env var reference
│   ├── PRODUCTION_RULES.md
│   ├── KNOWN_ERRORS.md
│   ├── TASK_LOG.md
│   ├── CLOUDFLARE_R2_SETUP.md      # Receipts setup guide
│   ├── ENTITY_TIERS_AND_TAX_ARCHITECTURE.md  # Personal / sole prop / pvt ltd strategy
│   └── PROJECT_STATUS.md           # ← THIS FILE
├── ai/                             # AI context (auto-generated)
├── .github/
│   ├── copilot-instructions.md
│   └── workflows/production-check.yml
├── AGENTS.md                       # AI agent instructions (canonical)
├── .env.example                    # Template — NEVER commit .env
├── pnpm-workspace.yaml
├── turbo.json
├── tsconfig.base.json
└── package.json
```

---

## 5. Data model (PostgreSQL)

9 tables, all with `tenant_id UUID NOT NULL`, RLS enforced.

| Table | Purpose | Key columns |
|-------|---------|-------------|
| `tenants` | Workspace (1 per company) | `id`, `name`, `slug`, `plan` |
| `users` | Auth + role | `id`, `tenant_id`, `email`, `password_hash`, `role` |
| `accounts` | Chart of accounts | `id`, `code`, `name`, `type`, `normal_side` |
| `parties` | (Future) Customers, suppliers, employees | `id`, `tenant_id`, `name`, `type` |
| `transactions` | User-entered entries | `id`, `accounting_type`, `direction`, `amount`, `party`, `category_*`, `receipt_ref` |
| `journal_entries` | One per transaction | `id`, `transaction_id`, `memo`, `entry_date`, `is_balanced` |
| `journal_lines` | Debit/credit lines | `id`, `journal_entry_id`, `account_id`, `side`, `amount` |
| `settlement_allocations` | (Future) Invoice ↔ payment matching | `id`, `invoice_id`, `payment_id`, `amount` |
| `audit_log` | Every mutation | `id`, `user_id`, `action`, `table_name`, `record_id`, `new_values` |
| `bank_statement_imports` | Uploaded bank statement batches | `id`, `tenant_id`, `period`, `file_name`, `status`, `row_count` |
| `bank_statement_lines` | Statement rows and match decisions | `id`, `import_id`, `matched_transaction_id`, `transaction_date`, `amount`, `status` |
| `period_locks` | Closed accounting periods | `id`, `tenant_id`, `period`, `status`, `locked_at` |
| `business_documents` | Customer invoices and vendor bills | `id`, `party_id`, `transaction_id`, `document_type`, `status`, `total`, `balance_due` |
| `business_document_lines` | Invoice/bill line detail | `id`, `document_id`, `account_id`, `description`, `quantity`, `unit_price`, `line_total` |
| `tenant_memberships` | User access to companies | `id`, `tenant_id`, `user_id`, `role`, `status` |
| `company_profiles` | Legal company identity | `id`, `tenant_id`, `legal_name`, `registration_number`, `country`, `base_currency` |
| `tax_profiles` | Tax IDs and document defaults | `id`, `tenant_id`, `tin`, `vat_number`, `invoice_prefix`, `bill_prefix` |
| `financial_years` | Company fiscal years | `id`, `tenant_id`, `label`, `start_date`, `end_date`, `status` |
| `brands` | Trading brands under a company | `id`, `tenant_id`, `name`, `code`, `status` |
| `locations` | Branches, warehouses, counters, offices | `id`, `tenant_id`, `brand_id`, `name`, `location_type`, `status` |

**RLS policy:** `USING (tenant_id = current_setting('app.current_tenant_id')::uuid)`. Set at the start of every request via `withTenantContext()` (server) or middleware (Edge).

**Migrations:** Use `pnpm --filter @bookone/db db:migrate` (which runs `drizzle-kit push`). In production, the entrypoint script runs this automatically on every container start.

---

## 6. Storage: R2 (Cloudflare)

Receipts are stored in **Cloudflare R2** under the `bookone-receipts` bucket.

| Property | Value |
|----------|-------|
| Endpoint | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| Region | `auto` |
| Force path-style | `true` |
| Public access | ❌ Disabled (private bucket) |
| Auth model | Presigned URLs (10 min) |
| Path layout | `tenants/<tenantId>/receipts/<userId>/<uuid>-<safeName>` |
| Allowed MIME | JPEG, PNG, WebP, HEIC, HEIF, PDF |
| Max size | 10 MB |

**Why R2:** Free 10 GB tier, no egress fees, full S3 API, same code works against MinIO if we ever need to self-host.

**Setup:** See `docs/CLOUDFLARE_R2_SETUP.md` for the 5-minute walkthrough.

---

## 7. Environments & secrets

| Variable | Used for | Where set |
|----------|----------|-----------|
| `DATABASE_URL` | Postgres connection | Portainer stack env |
| `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Compose healthcheck + Postgres image | Portainer stack env |
| `BETTER_AUTH_SECRET` | Better Auth session signing | Portainer stack env (32+ bytes, base64) |
| `BETTER_AUTH_URL` | Better Auth callback URL | `https://bookone.clossyan.com` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google login | Google Cloud OAuth client |
| `REDIS_URL` | Cache / future BullMQ | `redis://redis:6379` |
| `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_REGION`, `S3_FORCE_PATH_STYLE` | R2 / MinIO | Portainer stack env |
| `OPENAI_API_KEY` | AI assistant (Phase 19) | not yet set |
| `SENTRY_DSN` | Error tracking (Phase 16) | not yet set |
| `NEXT_PUBLIC_POSTHOG_KEY` | Product analytics (Phase 16) | not yet set |
| `CLOUDFLARE_TUNNEL_TOKEN` | Cloudflared | Portainer stack env |
| `LETSENCRYPT_EMAIL` | Traefik ACME | Portainer stack env |
| `BUILD_DATE` | Forces Docker cache invalidation on rebuild | Portainer stack env (number) |

**Local `.env`** is in `.gitignore`. Template is in `.env.example`. To set up a teammate:

```bash
cp .env.example .env
# fill in BETTER_AUTH_SECRET: openssl rand -base64 32
# fill in DB_*
docker compose -f docker/docker-compose.yml up -d postgres redis
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm dev
```

---

## 8. Local development

**Prerequisites:** Node.js 20+, pnpm 9+, Docker Desktop (for Postgres + Redis).

```bash
# 1. Clone and install
git clone https://github.com/Dinu-Sri/BookOne.git
cd BookOne
pnpm install

# 2. Set up env
cp .env.example .env
# Edit .env: set BETTER_AUTH_SECRET, leave DB_ defaults

# 3. Start backing services
docker compose -f docker/docker-compose.yml up -d

# 4. Initialize DB (schema + RLS + seed)
pnpm --filter @bookone/db db:migrate
pnpm exec tsx scripts/init-db.ts

# 5. Start dev server
pnpm dev
# → http://localhost:3000
```

**Useful commands:**

```bash
pnpm test                                # Run all vitest suites
pnpm --filter @bookone/accounting test   # Just the accounting engine
pnpm --filter @bookone/web typecheck     # TypeScript check
pnpm --filter @bookone/web build         # Production build (no start)
pnpm --filter @bookone/db db:studio      # Open Drizzle Studio (DB GUI)
```

---

## 9. Production deployment — Portainer stack

**Source of truth:** GitHub `master` → Action **Docker web image** pushes GHCR → Portainer pulls `ghcr.io/dinu-sri/bookone-web:latest`.

**In Portainer:**

1. **Stacks → bookone → Editor**
2. Repository: `https://github.com/Dinu-Sri/BookOne`
3. Compose path: `docker/docker-compose.prod.yml` ← **must be the prod file, not dev**
4. Environment variables: see Section 7 above. **Do not include quotes around values unless the value contains spaces.**
5. Wait until GitHub Action **Docker web image** is green (it tags the image with the commit SHA as `BUILD_DATE`).
6. Click **Update the stack** with **Re-pull image and redeploy** ON.

**What happens on `Update`:**

1. Portainer pulls latest `master` compose
2. Docker pulls `ghcr.io/dinu-sri/bookone-web:latest` (no VPS `next build`)
3. `entrypoint.sh` runs inside the new container:
   - Waits for Postgres
   - Runs `drizzle-kit push` (additive migrations only)
   - Applies RLS policies via `scripts/init-db.ts`
   - Seeds admin user + 20 accounts (idempotent)
4. `next start` on port 3100
5. Traefik routes `bookone.clossyan.com` → `bookone-web:3100`

**Manual overrides** (only if auto-init fails):

```bash
docker exec -it bookone-web sh
pnpm --filter @bookone/db db:migrate
pnpm exec tsx scripts/init-db.ts
```

---

## 10. Deployment errors we hit and exactly how we fixed them

A chronological log of every blocker we hit during deployment and the exact fix. Use this when something breaks again.

### 10.1 Missing `pnpm-lock.yaml` → CI install fails

- **Symptom:** GitHub Actions `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL` on `pnpm install --frozen-lockfile`
- **Fix:** Run `pnpm install` locally, commit `pnpm-lock.yaml`.
- **Lesson:** The repo's CI branch was `master`; the workflow was set to run on `main` only. Fixed to `master`.

### 10.2 Portainer shows only Postgres, Redis, MinIO

- **Symptom:** Stack shows 3 services instead of all 6.
- **Cause:** Portainer was using `docker/docker-compose.yml` (the dev file) instead of `docker/docker-compose.prod.yml`.
- **Fix:** In Portainer, change the compose path. The dev file is intentionally minimal.

### 10.3 Traefik YAML escape error

- **Symptom:** Container restart loop with `yaml: found character that cannot start any token`.
- **Cause:** A Traefik label contained a value with an unescaped `:` character.
- **Fix:** Properly quote the label value: `key="value with : inside"`.

### 10.4 Worker service fails to build

- **Symptom:** `pnpm --filter @bookone/worker build` fails with "no source files".
- **Fix:** Disabled the worker service in `docker-compose.prod.yml` (commented out). Will re-enable when `apps/workers/` has real code.

### 10.5 `next build` filter mismatch

- **Symptom:** `next build` runs in the wrong directory or skips web.
- **Cause:** `turbo.json` filter was `web`, the workspace package is `@bookone/web`.
- **Fix:** Aligned all filters to the workspace package name.

### 10.6 `next start` arg parsing

- **Symptom:** `Invalid project directory ... /app/apps/web/-H`.
- **Cause:** `pnpm --dir apps/web start -- -H 0.0.0.0` is invalid syntax.
- **Fix:** `pnpm --dir apps/web exec next start -H 0.0.0.0 -p 3100` (use `exec`, not `start`).

### 10.7 Docker build context issues

- **Symptom:** Build hangs on `COPY . .` or fails with "no such file or directory".
- **Fixes applied:** Added `.dockerignore`, made the `public/` dir exist with `.gitkeep`, reordered `COPY` and `RUN` layers to invalidate cache properly.

### 10.8 DATABASE_URL password mismatch

- **Symptom:** `password authentication failed for user "bookone"`.
- **Cause:** `DATABASE_URL` contained `<db-user>:<db-password>` but the Postgres container was created with a different password.
- **Fix:** Make sure `DATABASE_URL`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` in Portainer all match what the `postgres` service in compose expects. `DATABASE_URL` should be:
  `postgres://${DB_USER}:${DB_PASSWORD}@postgres:5432/${DB_NAME}`

### 10.9 Login page shows, no design, login button does nothing

- **Symptom:** HTML loads, no CSS, every JS chunk returns **307 redirect to /login**, console shows `Unexpected token '<'`.
- **Root cause:** `apps/web/src/middleware.ts` was `export { middleware, config } from '@bookone/auth';` — a re-export across the workspace boundary. Next.js 15's bundler dropped the `config.matcher` during the re-export, so the middleware ran on EVERY path including `/_next/static/*`. Each chunk request got redirected to `/login` and the browser tried to parse HTML as JS.
- **Fix (3e331ea):** Make `apps/web/src/middleware.ts` a local file with a minimal cookie-presence check (no `auth()` call, to avoid pulling bcryptjs into the Edge bundle). Matcher: `'/((?!_next/static|_next/image|favicon.ico|favicon.webp|logo.webp|api/auth).*)'`

### 10.10 Cloudflare CDN caching stale HTML

- **Symptom:** After deploy, browser still shows old HTML referencing deleted JS chunks.
- **Cause:** Custom `Cache-Control: no-cache` header in `next.config.js` interacted badly with Cloudflare's edge cache.
- **Fix (3e331ea):** Removed the custom header. Next.js's default cache headers are correct: `immutable` for `/_next/static`, short max-age for HTML. A visible build stamp (`build: v10`) in the HTML forces a fresh fetch.

### 10.11 Port conflicts

- **Symptom:** `bind: address already in use` on port 3000, then 3001.
- **Cause:** Another app (team-tasks-app) is on the VPS.
- **Fix:** Switched to port 3100. `docker-compose.prod.yml`, `Dockerfile.web`, and `entrypoint.sh` all updated.

### 10.12 Docker build cache not invalidating

- **Symptom:** Code changes don't appear after redeploy.
- **Fix:** Added `ARG BUILD_DATE` in `Dockerfile.web`, set via Portainer env. Increment the value to force a fresh build.

### 10.13 `tsx: not found` inside the container

- **Symptom:** Entrypoint script fails with `tsx: not found` when running as `nextjs` user.
- **Cause:** pnpm store is not writable by the non-root user.
- **Fix:** Export `PNPM_HOME=/app/.pnpm-store`, `npm_config_cache=/app/.cache/npm` in entrypoint; `chown` these dirs in Dockerfile to `nextjs:nodejs` before `USER nextjs`.

### 10.14 `categoryOverride` typecheck error after extending the engine

- **Symptom:** `Property 'categoryOverride' does not exist on type ... & { direction: 'invoice_bill' }`.
- **Cause:** Added `categoryOverride` to the Zod schema but not to the matching TypeScript interface in `packages/accounting/src/inference/types.ts`.
- **Fix:** Always update both the Zod variants AND the TS union interfaces in lockstep. Documented in `/memories/nextjs.md`.

---

## 11. Code-level conventions & rules

(Enforced by `AGENTS.md`. Re-stated here for visibility.)

1. **No hardcoded localhost / secrets** in source. Use `process.env.*`.
2. **Never bypass tenant isolation.** Every DB query that touches tenant data MUST be inside `withTenantContext(user.tenantId, ...)`.
3. **Never `DELETE`** — set `voided = true` / `voidedAt = timestamp`.
4. **Every financial mutation must create journal entries** (via the engine).
5. **Use DB transactions** for multi-table mutations. If one step fails, all roll back.
6. **Schema changes are additive migrations only.** Never modify a migration file after it's been deployed. Create a new one with the next sequence number.
7. **Audit everything** financial in `audit_log`.
8. **Respect period locks.** Locked periods cannot be directly edited — create a reversing entry.

Additional BookOne-specific conventions:

- **Server actions live in `apps/web/src/app/actions/<domain>.ts`** and are the only way client components talk to the DB.
- **Pages can be Server Components** (read data via `getX()` server action) **or Client Components** (form interactions). Prefer Server Components for read paths.
- **Middleware must be a local file** in `apps/web/src/middleware.ts` — never re-exported from a workspace package (lesson 10.9).
- **Build stamp**: every meaningful user-facing change should bump `build: vN` in `login/page.tsx` so a quick visual confirms a fresh deploy.

---

## 12. Testing & verification

| Layer | How | When |
|-------|-----|------|
| Accounting engine | `pnpm --filter @bookone/accounting test` — 12 vitest cases | On every change to `packages/accounting` |
| TypeScript | `pnpm --filter <pkg> typecheck` | Before commit |
| Production build | `pnpm --filter @bookone/web build` | Before commit |
| Live deploy | Redeploy in Portainer, open https://bookone.clossyan.com | After push |
| RLS isolation | `pnpm exec tsx scripts/test-rls.ts` (TODO: write) | After any schema migration |
| End-to-end | Playwright (planned, not yet wired) | Pre-release |

**Manual smoke test (use after every deploy):**

1. Open https://bookone.clossyan.com/login
2. Sign in with an authorized staging test account from the approved secret store.
3. Verify the build stamp in the corner is the latest
4. Click Dashboard → should show real metrics
5. Click Simple Entry → fill in form, submit → "Entry recorded. Journal #..."
6. Click Journal → see the new entry with balanced lines
7. Click Reports → see the P&L reflect the new entry
8. Click Accounts → see updated balances

---

## 13. What's next (open work)

### Strategic: entity tiers (Personal · Sole prop · Pvt Ltd)

**Canonical design:** [`ENTITY_TIERS_AND_TAX_ARCHITECTURE.md`](./ENTITY_TIERS_AND_TAX_ARCHITECTURE.md)  
**UX flows (personal / sole lite):** [`ENTITY_UX_FLOWS.md`](./ENTITY_UX_FLOWS.md)

Registration buckets: **personal**, **sole_prop** (lite → full ERP + personal), **company** (full ERP, no personal). One multi-tenant core; `entity_kind` + `book_domain` + existing modules; UX = tiles + Excel-like sheet + optional Sinhala gloss; phased delivery starting with schema then personal UX.


In rough priority order, picking up from where we are today:

| Priority | Item | Effort | Impact |
|----------|------|--------|--------|
| 🔴 High | **Entity tiers Phase 1** — `entity_kind` + `book_domain` schema (see ENTITY_TIERS doc) | multi-day | Unlocks personal / sole prop market |
| 🔴 High | Bank reconciliation CSV upload | 1 day | Closes the period-close loop |
| 🟡 Med | Onboarding tour (Onborda) | 1 day | First-time UX |
| 🟡 Med | Sentry + PostHog wiring | 0.5 day | Observability |
| 🟢 Low | Multi-tenant switcher (user_tenants join table) | 2 days | For orgs with multiple companies |
| 🟢 Low | Stripe / PayHere billing | 3 days | Self-serve plan upgrades |
| 🟢 Low | AI Assistant (OpenAI) | 2 days | "What did I spend on rent in Q2?" |
| 🟢 Low | Worker service (BullMQ) | 1 day | Cron jobs, async tasks |
| 🟢 Low | Multi-user invitations | 1 day | Team collaboration |

Tell me which to pick up and I'll plan the work.

---

## 14. Glossary

| Term | Meaning |
|------|---------|
| **Account** | A ledger account (e.g. "Cash on Hand" code 1000). One of asset / liability / equity / revenue / expense. |
| **Journal entry** | A dated group of debits and credits that together balance to zero. |
| **Debit / Credit** | The two sides of a journal line. Whether a debit or credit increases a balance depends on the account's `normalSide` (asset/expense = debit-normal, liability/equity/revenue = credit-normal). |
| **RLS** | Row-Level Security — PostgreSQL feature that hides rows from a query based on a `current_setting(...)` value. |
| **Simple Entry** | The 4-tile UI for non-accountants. The "what happened?" screen. |
| **Engine** | The TypeScript function `inferTransaction()` that maps a Simple Entry to a balanced journal. |
| **Category override** | User picking a different expense account than what the engine inferred. Stored with `categorySource = 'override'`. |
| **R2** | Cloudflare's S3-compatible object storage, 10 GB free tier. |
| **Period** | A calendar month. The app groups reports by period. Locked periods are read-only. |
| **Tenant** | A workspace / company. All data in BookOne is tenant-scoped via RLS. |
| **BookOne** | This product. |

---

*Last reviewed: 2026-06-16 by GitHub Copilot.*
*If you find anything missing or wrong, edit this file. It is the single source of truth.*

