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
- Fixed: the startup schema step could be stopped on a slow server because its tool wrote too much progress output.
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
- Checks: `pnpm lint`, `pnpm typecheck`, `pnpm turbo run test --continue` 12/12; CoreGuard Postgres suite 97 files / 675 tests (incl. `website-pages.postgres.test.ts` 5/5); lab PASS; gate `--base cb8f081` CI-1 to CI-12 passed.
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

## 2026-12-13 — Input VAT on shared costs (v2.65.0, roadmap item 5)

Built item 5 from docs/INPUT_VAT_APPORTIONMENT_DESIGN.md: settings (Company → Sales settings), "VAT on this bill is for" on cash purchases and bills, posting with the claim row in the same transaction, returns at the bill's share, undo, Purchase → Input VAT with the year-end adjustment, the VAT summary line and AgentBridge `list_input_vat`. CoreGuard 2.21.0: migration 083, guard G20, CG-T04, CG-T05, CG-T02 revision 2. Golden: GC-011 and GC-012's eight apportionment events now run; all 12 companies pass. Checked in the dev app at three sizes; six layout findings fixed. Record: docs/changes/CHG-20261213-input-vat-apportionment.md.

## 2026-12-13 — Loose ends from the staging checks (v2.64.4)

v2.64.3 checked on staging (the dock clears the rows beside the AI panel). v2.64.4: an asset "already in the opening balances" is refused unless the books hold it (the cause of ZZ-TEST VAT's six CG-F01/F02 findings); the health group reads "Customers, suppliers and assets"; the dashboard aging says "open invoices" and explains a gap to the 1300 balance, and credit POS sales count as open items; React #418 fixed (POS printer status after mount, Colombo time for the dashboard stamp and header date); the cheque deposit form gives way to "Deposited" at once; a reconciliation entry on an account it cannot use is refused instead of moved to 4300/6800. Balance-sheet accounts for reconciliation entries and the agent need their own design. CHG-20261213-staging-loose-ends.

## 2026-12-13 — v2.64.2 checked on staging; dock no longer covers rows (v2.64.3)

Staging v2.64.2 · 85e9593: the returned cheque and CHQ-RTN-0001 both read −12,500; Refresh rebuilt the suggestions (matched 6, including the customer advance); a recheck on the v2.64.2 worker found nothing for CG-L15. v2.64.3: beside the docked AI panel at 1366 the stacked workbench kept its full-window height (the container rule was less specific than the height rule), so the action dock covered the last BookOne rows; the container rule now uses the same selector. CHG-20261213-recon-ledger-sign.

## 2026-12-13 — v2.64.1 CI failure fixed (v2.64.2)

v2.64.2: the Docker image workflow failed on coreguard-bank-recon: the new ledger subquery was ambiguous in selects from transactions alone (Drizzle leaves their columns unqualified), so opening a reconciliation, Refresh and the import's candidates failed. The subquery now uses its own aliases and names "transactions"."id"; new test bank-ledger-sign.test.ts; the browser test reproduced and passed locally. CHG-20261213-recon-ledger-sign.

## 2026-12-13 — v2.64.0 checked on staging; reconciliation reads the bank's ledger (v2.64.1)

v2.64.1: v2.64.0 checked on staging with the live model (Ask the books figures match the reports; the agent on a 10-line ZZ-TEST statement made 5 sensible suggestions; add-entry, Not right, Tasks tab and AI Settings work). Found: a dishonoured cheque (an invoice_bill row marked money_in against the bank, ledger Cr bank) showed as money in, so the cheque deposit was offered as its match and could have been confirmed. The workbench, statement import and agent now sign BookOne entries from their ledger lines on the bank; new CoreGuard check CG-L15 (high) finds a confirmed match the ledger does not support (CoreGuard 2.20.0). Also: the workbench fits beside the docked AI panel (header wraps, stacks below 900px of its own width), and the Tasks card says Run AI again after a run. CHG-20261213-recon-ledger-sign.

## 2026-12-12 — Built-in AI, Release B: the reconciliation agent (roadmap item 9, v2.64.0)

v2.64.0: the reconciliation agent. "Reconcile with AI" in the workbench (or the AI panel's new Tasks tab) runs it in the background with progress and Stop; it reads the open lines, BookOne entries, past reconciliations and accounts, and records suggestions (matches, groups, entries to add with their account, transfers, waiting to clear, duplicates, questions) that a person confirms or sets aside with "Not right"; it proposes saved rules that the rules engine applies once a person saves them. Company → AI Settings: when it runs (on request, also after each import, off) and a trial mode that keeps its suggestions hidden for comparison. Permission `ai.reconcile.run`. Migration 088 and guard G24 for AI cases (a person confirms each, in a later step), CG-X01–X03 (CoreGuard 2.19.0). Checked locally with a stand-in model (one wrong suggestion refused); found and fixed: a group confirm left the entry's case open, task times read as text, the foreign key in deploy order, the 768 workbench overlap (older), the pilot clean-up order. Staging check with the live model after deploy. CHG-20261212-ai-reconcile-agent.

## 2026-12-12 — AI checked on staging; Anthropic questions fixed (v2.63.2)

Staging v2.63.1 · 5250eb5: Control Room → AI, the saved Anthropic key and Test connection (Haiku 5.5 "OK" in 599 ms) work, and so do the panel and the Orbit mark; every question failed at once. Cause: Anthropic's strict tool schemas reject `minimum`/`maximum` (on `account_ledger.page`), and Release A had only run end to end against the OpenAI-compatible stand-in. v2.63.2: the Anthropic adapter sends cleaned schemas (bounds kept in descriptions, our own validation unchanged), and Control Room → AI Overview lists recent failures with the provider's own message. Lint, typecheck and tests pass. CHG-20261212-ai-staging-fix.

## 2026-12-12 — AI mark "Orbit" and AI keys in the stacks (v2.63.1)

v2.63.1: BookOne's own AI mark, three violet abacus beads on a ring, replaces the sparkles icon in the header button, the panel header, the welcome screen, a new run status line, the over-budget block and the failure note. It moves with the run (thinking, reading a report, writing, done, error; waiting for Release B) at 0.75x, idle at 1x (owner), and becomes a mascot for the first hello, the limit and failures (later: all matched, month closed). Own code, one animation loop, still frames with "reduce motion". Fixed on the way: a run that ended with an error status now shows as failed; the 20 px mark's ring was invisible; the mark was blank for a frame on mount. The staging and production compose files now pass `PLATFORM_SECRETS_KEY` (and optional provider keys) to the web container; before, a Portainer stack value would not have reached the app. PORTAINER_SETUP and .env.example document them. CHG-20261212-ai-mark-orbit.

## 2026-12-12 — Built-in AI, Release A (roadmap item 9, v2.63.0)

v2.63.0: `packages/ai`, our own agent loop with Anthropic and OpenAI-compatible adapters (OpenAI, DeepSeek, OpenRouter) and no SDK; migration 087 and guard G24 (CoreGuard 2.18.0); Control Room → AI (on/off, encrypted provider keys, models and approved roles, defaults, USD rate, budgets per plan and per company, all audited); the AI panel (header button and Ctrl+J, docked at 1100 px and wider, history, streaming with report chips, Stop, feedback, Think harder, budget banner); Ask the books (read-only report tools that check the job's permissions, every figure linked); Company → AI Settings (switches, keep period, a lower limit, models per role, the data notice for providers other than Anthropic). New permission `ai.assistant.use` and screen keys `company.ai_settings.*`. Checked end to end against a local stand-in model at 1920, 1366×768 and 768; eight findings fixed. Evals wait for a live key. CHG-20261212-ai-release-a.

## 2026-12-11 — Loyalty points checked on staging; refund fix (v2.62.1)

Staging v2.62.0 · d0fa5e1: points turned on; a sale earned 25; a sale paid 25 points + LKR 275; its return gave 25 back and took 2 back; Liability matches 2430 (LKR 25); Z preview kept points out of cash. Finding: the refund sheet asked the cashier to pay out LKR 300 while LKR 275 posted (25 went back as points). v2.62.1: the refund sheet shows "Points back N · pay out LKR X"; return receipts and slips show points given back, paid out and taken back; the sale receipt's points figure follows the posted lines; Expire date style. CHG-20261211-loyalty-staging-check.

## 2026-12-11 — Loyalty points (roadmap item 7, v2.62.0)

v2.62.0: POS sales to a named customer earn points (Dr 4070 · Cr 2430); points pay part of a later bill on the POS pay sheet; returns give spent points back first and take back what the returned part earned; monthly expiry run; corrections with a reason; Sales → Loyalty points (Liability, Customers, Expire points, Settings, What it posts) and a customer Points tab; receipt and Z report lines; AgentBridge `list_loyalty_points` and `loyalty_liability`. Settings for the valid alternatives (allocation face value or SLFRS 15 relative price with breakage; VAT on the full price or the money part). CoreGuard 2.17.0: migration 085 and guard G22, checks CG-A16 and CG-A17, CG-A05 revision 3 (points count as tender on POS bills). Golden GC-011 now replays its loyalty events: 28 passed, 4 waiting (input VAT apportionment). Dev app checked at 1920, 1366×768 and 768; six layout findings fixed, including the party form showing under an extra tab (also fixes the supplier Withholding tax tab). CHG-20261211-loyalty-points.

## 2026-12-11 — Phase C checked on staging (v2.61.0)

Staging v2.61.0 · fcc7090: a one-asset round started, counted by scan, approved with a signature and closed with nothing posted; report and Due count correct; layout fits at 1366 and stacks at 768. The sign-up tiles need a fresh sign-up to check. Report wording "1 assets" fixed for the next version. AI module to be built after item 8 (owner). CHG-20261211-assets-phase-c-staging-check.

## 2026-12-11 — Design doc: AI-native BookOne (roadmap item 9)

New AI_AGENTS_DESIGN: right-side AI panel (header icon between the date selector and notifications, history and sessions), Ask the books (read only, every figure cited), reconciliation agent (suggested cases only; a person confirms). Migration 087, guard G24, proposed checks CG-X01–X03. Docs only, no version bump.

## 2026-12-11 — Fixed assets phase C: verification rounds (v2.61.0)

v2.61.0: verification rounds (start, count by scan or row with photos, review decisions, approve with signature; write-offs and moves post on approval through the Disposals and Move cores), reminders setting and Due filter, dashboard items, printable report, AgentBridge `list_asset_verifications`. Migration 082, guard G19, check CG-F07 (warning), CoreGuard 2.16.0. Checked in the dev app at 1920, 1366 and 768 (seven layout and wording findings fixed, including a signature pad that took no ink inside a tab). CHG-20261211-assets-phase-c-verification.

## 2026-12-11 — Decisions for items 5–8 and fixed assets

Section 12 of the four design docs rewritten as decided tables (Fixed or Setting, with the default). The two fixed-assets questions are settled: depreciation start is the existing setting, and the low-value threshold is a new setting, off by default, built in phase E. Build order recorded in ROADMAP_REMAINING. Docs only.

## 2026-12-11 — Design docs for roadmap items 5–8

New: INPUT_VAT_APPORTIONMENT_DESIGN, DEFERRED_REVENUE_DESIGN, LOYALTY_POINTS_DESIGN, ECOMMERCE_SETTLEMENT_DESIGN. Each doc has its own migration (082–085), DB guard (G19–G22) and Sentinel check IDs (CG-T04/T05, CG-A14–A19). The order, CG-T02 and golden-input notes are in ROADMAP_REMAINING. Docs only, no version bump.

## 2026-12-11 — Registration: Company only for now (v2.60.3)

v2.60.3: onboarding tiles for personal finance and sole prop disabled with a Coming soon badge and refused by the server action; Company preselected; lucide icons (Wallet, Store, Building2) in place of emoji. CHG-20261211-onboarding-company-only.

## 2026-12-11 — Stocktake v2.60.2 staging check

Staging v2.60.2 · dcdbb68: the Scheduled table is 732 of 732px at 1366 with every action visible, and fits on one row at 1920; at 768 it scrolls inside its card. No new findings. CHG-20261211-stocktake-staging-recheck.

## 2026-12-11 — Stocktake staging recheck 2 (v2.60.2)

v2.60.2: schedule row actions stack below 1600px so the Scheduled table fits at 1366 without a sideways scroll. CHG-20261211-stocktake-staging-recheck.

## 2026-12-11 — Stocktake staging recheck (v2.60.1)

v2.60.1: inline error messages red; dashboard dialogs centred; location picker wording and required star; schedule table widths at 1366. CHG-20261211-stocktake-staging-recheck.

## 2026-12-10 — Stocktake scheduled counts, campaigns, reminders, assistant tools (v2.60.0)

v2.60.0: scheduled and repeating counts with reminders (Scheduled tab, dashboard), several places counted together as a campaign, AgentBridge stocktake read tools behind the new Stocktakes ability. Stocktake section complete. CHG-20261210-stocktake-schedules-assistants.

## 2026-12-10 — Stocktake Release C1 (v2.59.0)

v2.59.0: undo a posted stocktake (G15 via migration 080, CG-I08 revision 2, CoreGuard 2.15.0); count a product category; count sheet tabs, search and barcode scan; count attempts tab; posted stocktakes listed under Finished. CHG-20261210-stocktake-release-c.

## 2026-12-10 — Backup covers four more modules (v2.58.1)

v2.58.1: company backup includes cheques, withholding tax, stocktakes and fixed assets (with photos, documents and signatures); Postgres round-trip test. CHG-20261210-backup-four-modules.

## 2026-12-10 — Withholding tax completed (v2.58.0)

v2.58.0: staging check of withholding tax end to end; IRD schedule (tab, print, CSV); supplier Withholding tax tab; certificate basis; menu access fix for Withholding tax and Print designs with a test. CHG-20261210-withholding-complete.

## 2026-12-10 — Second design system recheck (v2.57.2)

v2.57.2: tables in tabs wrap on tablets; section headings never break. CHG-20261210-design-system-recheck-2.

## 2026-12-10 — Design system staging recheck (v2.57.1)

v2.57.1: tabs on their own scrolling row under 1100 px, red attention counts, statements capped at 640 px, page titles without a doubled BookOne (38 screens, now tested). CHG-20261210-design-system-recheck.

## 2026-12-10 — BookOne design system and shared tabs (v2.57.0)

v2.57.0: design system section in the UI rule book with a ratchet test; shared ScreenTabs and PagedTable; Control Room and Health check in tabs; depreciation tables paged; one-line dropdowns; list_assets gives brand, place and custodian. CHG-20261210-design-system-tabs.

## 2026-12-10 — Asset screens as tabs (v2.56.1)

v2.56.1: staging pass with 40 ZZ-TEST assets; asset page and Areas and departments as tabs, blue main buttons, rental bays no longer asset places, wrapping toasts, full-width forms, photo drop area, labels toolbar. CHG-20261210-asset-screens-tabs.

## 2026-12-10 — Asset labels, photos and scan page (v2.56.0)

v2.56.0: asset photos and files (private, R2), QR code per asset behind /a/<code>, new label with the old code still resolving, Code 128 barcode, labels 50×25 mm and A4 3×8 from the register and the asset page, phone scan page. CHG-20261210-asset-labels.

## 2026-12-10 — Asset places, custodians and moves (v2.55.0)

v2.55.0: areas and departments, move/assign/return with phone signature, append-only asset history, brand transfer entry for moves between brands, migration 079, guard G18, CoreGuard CG-F08/CG-F09 (2.14.0). CHG-20261210-asset-tracking.

## 2026-12-10 — Separate assets in one save (v2.54.0)

v2.54.0: Separate assets count on Add asset (direct and from a purchase): N tagged assets, totals split to the cent, one opening entry. CHG-20261210-asset-separate-copies.

## 2026-12-10 — Asset screens rework (v2.53.6)

v2.53.6: categories list + own add/edit screens, add-from-purchase screen, save and add another, no sub-screen headings, shared print styles. CHG-20261210-asset-screens-rework.

## 2026-12-10 — Stock Levels cost label (v2.53.5)

v2.53.5: Stock Levels shows FIFO lots / average / last purchase under each unit cost by costing method. CHG-20261210-stock-levels-cost-label.

## 2026-12-10 — Purchases to asset accounts (v2.53.4)

v2.53.4: purchase screens offer each fixed asset category's cost account (marked fixed asset) so assets can be bought and then added to the register. CHG-20261210-asset-purchase-accounts.

## 2026-12-10 — Asset register list pattern (v2.53.3)

v2.53.3: Asset register and Disposals use the Products list pattern - search, status/category/date filters, sorting, 10 a page, quick view, Actions menu, print; read-only jobs see no write actions. CHG-20261210-asset-register-list.

## 2026-12-10 — Usual fixed asset categories (v2.53.2)

v2.53.2: Asset categories offers Start with the usual categories - creates missing 1500-1550, 6950, 6960 accounts and three straight-line categories. CHG-20261210-asset-standard-categories.

## 2026-12-10 — Fixed assets main menu (v2.53.1)

v2.53.1: Fixed assets is its own main menu (Asset register, Add asset, Depreciation, Disposals, Asset categories) plus Company -> Asset Settings, hidden when the module is off; new Disposals list; one permission assets.register. CHG-20261210-fixed-assets-menu.

## 2026-12-10 — Fixed assets module phase A (v2.53.0)

v2.53.0: Fixed assets phase A - categories, register (add from purchase or opening), monthly depreciation, disposals with gain or loss, month-close and undo checks; guard G17, checks CG-F01-F06; AgentBridge list_assets; GC-003 E02/E08b/E14/E19 pass. Also adds v2.52.0's withholding CHECKs on push-first starts. CHG-20261210-fixed-assets.

## 2026-12-10 — Withholding tax on supplier payments (v2.52.0)

Roadmap item 3: supplier WHT rate and monthly threshold, Pay Vendors keeps the tax (Dr AP full / Cr bank / Cr 2180), register with certificates, pay a month to the IRD, AgentBridge list_withholding. CoreGuard 2.12.0: G16, CG-T03. GC-006 E12x/E12/E20/E22 off waiting. CHG-20261210-withholding-tax.

## 2026-12-10 — Stock Levels values FIFO stock by its own lots (v2.51.4)

Stock Levels now values each place by its open FIFO lots (written-down quarantine stock shows its lower cost); average and last cost unchanged. CHG-20261210-stock-levels-fifo-value.

## 2026-12-09 — Stocktake: plain costing names, no-location help, write-down quantity (v2.51.3)

- Staging v2.51.2: first real stocktake posting (STK-20261210-0001: ADJ 100, TRF 1 to quarantine, WDN 60; journal balanced). Wording fixes: costing change blocker uses Inventory settings names; Start screen says no-location stock counts as Default; write-down qty without decimals; confirm says the count date. CHG-20261210-stocktake-staging-wording.

## 2026-12-09 — Stocktake: leave a line out before posting; Jobs page no longer fails on an unknown job (v2.51.2)

- Staging v2.51.1 check: a found item that is not a product blocked posting but could not be left out once awaiting posting; now Leave out works there and raises the version. Damaged note no longer mentions average costing under last-price costing. Team Jobs page with ?role= of another company (log digest 2462135565) now opens the default job. CI pilot now runs stocktake-posting-postgres. CHG-20261210-stocktake-leave-out-jobs-page.

## 2026-12-09 — Stocktake help page builds again (v2.51.1)

- v2.51.0 CI web build failed on the stocktake help page: MDX read '<location>' as a tag. Text now '(location name) · Damaged'. CHG-20261209-stocktake-help-mdx.

## 2026-12-09 — Inventory stocktake Release B: approve and post; count stock with no location (v2.51.0)

- Stocktake Release B per docs/STOCKTAKE_DESIGN.md section 11 (owner decision 2026-12-09): an Owner or Admin posts a handed-over count in one operation (ADJ difference at FIFO or average cost, TRF of damaged stock to '<place> · Damaged' quarantine, FIFO write-down WDN to a value per unit, one journal); counters cannot post their own count except the company owner (recorded). Stock with no location is countable ('Default (no location)').
- CoreGuard 2.11.0: migration 076 extends G14 (no-location holds) and G15 (posted state, posting links and write-downs append-only); new check CG-I08; CG-I07 revision 2; golden GC-010 E22-E23 (owner's example: shrinkage 1,500 + write-down 1,500, stock 47,000).
- Tests: posting plan and blockers, approve key, stocktake-posting-postgres (3 flows, Sentinel silent), posting panel layout at 1920/1366/768. CHG-20261209-stocktake-release-b.

## 2026-12-09 — Stocktake staging fixes; dialogs not covered by busy overlay; top bar at 768 (v2.50.2)

v2.50.2: staging check of v2.50.1. Count sheet boxes under headings; Working overlay paused while a question dialog is open (ask.tsx + lib/form-pending); adjustment/transfer show the G14 hold message instead of an error page (saveStockDocForm/StockDocForm); rental places not offered for stocktake; Damaged status word; shared top bar at 768. Open: stock with no location cannot be counted (needs CoreGuard decision). CHG-20261209-stocktake-staging-fixes.

## 2026-12-09 — Back link compact everywhere; menu icon tooltips for every item (v2.50.1)

v2.50.1: Back link (FormBackLink) no longer stretches across ux-page screens (stocktakes, cheques, expert reviews); hints for Stocktakes, Modules, Access, ERP Health Check; nav-hints test and ui-back-link layout test; rulebook rules Back link and Menu icon tooltips. CHG-20261209-back-link-nav-hints.

## 2026-12-09 — Inventory stocktake Release A: count and review (v2.50.0)

Stocktake Release A (v2.50.0): Inventory → Stocktakes with full, selected and spot counts at one location; database count hold G14 refuses every stock write at the held location; G15 keeps states and count evidence; CG-I07; blind counting, good/damaged, found items, recount, leave out, close or hand over; nothing posted. CoreGuard 2.10.0. CHG-20261209-stocktake-release-a.

## 2026-12-09 — Customers and vendors: brand and location filters, last activity (v2.49.0)

- Parties lists: Brand and Location filters (from the brand and location of each party's documents, both on one document when both are set) and a sortable Last activity column.
- Test first: packages/auth/test/party-activity.test.ts. Docs: sales/customers-and-vendors. Record: docs/changes/CHG-20261209-party-activity-filters.md

## 2026-12-09 — Add product: long tabs scroll; descriptions in their own tab (v2.48.3)

- Add product / Edit product: Short and Long description move to a new Description tab; any long tab now scrolls above the Save bar (the fieldset blocked the height limit; now display: contents).
- Test first: e2e/ui-product-form.spec.ts failed at 1920 and 1366, then 3/3; added to the CI UI browser step.
- Record: docs/changes/CHG-20261209-product-form-scroll.md

## 2026-12-09 — Cheque screens checked on staging, five layout fixes (v2.48.2)

- Staging check of cheques on v2.48.1: record, deposit, returned with fee and debit note, post-dated, cancel, tabs and totals all worked; Health check shows G13 in place.
- Fixed: At a glance amounts wrapping and missing gap; visible per-row 'Pays on' label in the deposit table; cancel button below the input; debit-note dates wrapping at 768.
- Not checked: AgentBridge Cheque register switch (needs a connected assistant). Record: docs/changes/CHG-20261208-cheque-management.md.

## 2026-12-08 — CI fix: G13 in the guard manifest (v2.48.1)

The v2.48.0 image workflow failed: the Health check showed G13 as missing because its trigger and function were not in the guard manifest, so CG-P01 did not watch them. Added both (CoreGuard 2.9.1, lock regenerated); a registry test now checks every ratchet guard has a manifest trigger. Checks: CoreGuard Postgres 330/330, workspace lint/typecheck/test exit 0. Record: docs/changes/CHG-20261208-cheque-management.md.

## 2026-12-08 — Cheque management, AgentBridge cheque tools, ERP docs (v2.48.0)

Cheque register for customer cheques (post-dated, deposit on the date, returned with fee and recharge, cancel), returned-cheque items and customer debit notes; guard G13, check CG-A13, CG-A05 rev 2 (CoreGuard 2.9.0); GC-010 E07/E11/E12/E13b run. AgentBridge abilities cheque_read/cheque_write with list_cheques, get_cheque_summary, record_received_cheque. ERP docs for cheques, advance VAT, credit notes, freight VAT, supplier rebate, POS mixed, hire deposit, accuracy and expert certification. Checks: workspace lint/typecheck/test exit 0, CoreGuard Postgres 329/329, golden 12/12. Record: docs/changes/CHG-20261208-cheque-management.md.

## 2026-12-08 — Expert reviews staging fixes (v2.47.3)

Staging check of Control Room → Expert reviews: sign-off only when a company is ready, invite and library forms full width (they were clipped in the side column), tab strip no longer shows a scrollbar (also on company tabs).

## 2026-12-08 — CoreGuard gate record for the v2.47.1 CI fix (v2.47.2)

The CI gate (CI-1) needs a change record with a CoreGuard impact section in the same diff as a migration edit. Added the v2.47.1 note to CHG-20261208-expert-certification.

## 2026-12-08 — CI fix for v2.47.0 (v2.47.1)

Two auth-package tests failed in CI after v2.47.0: the guard-message test now includes G12, and the 073 migration comment no longer reads as a table named 'do' to the push-filter test. Lint, typecheck and all tests pass locally.

## 2026-12-08 — Expert certification of the golden companies (v2.47.0)

Experts are invited from Control Room → Expert reviews (link and one-time password, 24h to no limit), set up their own account with qualifications, and approve or do not approve each golden event citing a Sri Lankan standard from the library. One approval certifies an event; disputes go to the owner. Guard G12 keeps decisions append only; the review tables are platform only. CoreGuard 2.8.0.

## 2026-12-03 — VAT on unlinked credit notes, discounts allowed, POS layout (v2.46.2)

Fixed the three items left by the v2.46.0 staging check: POS payment box no longer under the status message; unlinked credit notes can take back VAT; 4060 Discounts allowed offered and created on first use. UI rule book: every UI test checks layout.

## 2026-12-03 — Staging check of v2.46.0 and two screen fixes (v2.46.1)

Staging check of v2.46.0 in Chrome: 6 of 8 features pass. Fixed F1 (no freight field on local purchases) and F2 (linked credit note with an amount line refused by the screen). Added expert certification and assets module designs and the next-work order.

## 2026-12-03 — The 9 open golden differences are built (v2.46.0)

CHG-20261208-golden-gaps: advance VAT, freight VAT, POS split payment, hire deposit on an invoice, settlement discount and supplier rebate credit notes; CoreGuard 2.7.0; golden 12/12

## 2026-12-03 — Exact VAT cents (found by property P01) (v2.45.1)

VAT that ends on half a cent is rounded up everywhere; the last return of an invoice takes exactly the VAT that is left. First full mutation report recorded.

## 2026-12-03 — CoreGuard Steps 9 and 10: golden replay, property and mutation tests (v2.45.0)

The 12 golden companies run through the real actions and are compared to the cent; properties P01-P13 against an independent model; weekly mutation tests. Fixed: own inventory accounts on purchases, 1-cent differences on multi-line documents, date and accounts when applying an advance.

## 2026-12-03 — CoreGuard Step 12: separate database logins (v2.44.0)

The app runs on a login that cannot change posted history or turn off company separation (bookone_app); start-up work that needs more uses the owner, platform or maintenance login. Every use of the platform login is on an allowlist the gate checks (CI-12). Migration 071 adds the missing company policies. Also fixes the CI of v2.43.0 (CG-P03). Evidence in CHG-20261203-coreguard-step-12.

## 2026-12-03 — CoreGuard Step 11: hash chain, remaining checks, exact stock costs (v2.43.0)

Guard G08 (hash chain), the 18 remaining checks (43 in total), and six stock-cost faults the checks found. CHG-20261203-coreguard-step-11.

## 2026-12-03 — CoreGuard Step 8 finished (v2.42.0)

Step 8: third-party payments and refunds (BR-2), advances before invoices (BR-3), missing hire items to 5150, physical sale at zero cost refused (BR-4). CHG-20261203-coreguard-step-8.

## 2026-12-03 — CoreGuard Step 8a (v2.41.0)

Migration 066 (G11, allocations immutable), checks CG-A04/A09/A10/A12, allocation service in ledger-core. Waiver CGW-0001; lab default on staging matches production. CHG-20261203-coreguard-step-8.

## 2026-12-02 — CoreGuard gate findings on Step 7 (v2.40.9)

The financial surface list keeps its old entry; month locks are cleaned up by a CoreGuard test helper.

## 2026-12-02 — CoreGuard 7i - every customer and supplier line names the party (v2.40.8)

Guard G10, checks CG-A08, A11 and I06; Simple Entry, opening balances, advances and incorporation name the party.

## 2026-12-02 — CoreGuard 7h - sales and purchase documents on ledger-core (v2.40.7)

Sales, purchases, POS, returns, goods receipts, conversions and bill approval post through ledger-core; one key per form.

## 2026-12-02 — CoreGuard 7g: documents, receipts and payments on the posting service (v2.40.6)

Moved Documents, receipts and supplier payments to ledger-core; one key per form; corrected payments can be retried.

## 2026-12-02 — CoreGuard 7f: stock on the posting service (v2.40.5)

Moved opening stock, stock documents, hire stock moves, cost lots and sample catalog to ledger-core, once per form.

## 2026-12-02 — CoreGuard 7e: incorporation on the posting service (v2.40.4)

Moved the incorporation opening entry to ledger-core; snapshot taken from the old writer first.

## 2026-12-02 — CoreGuard 7d: hire money on the posting service (v2.40.3)

Moved hire deposits, refunds and charges to ledger-core; applied deposit read under the lock.

## 2026-12-02 — CoreGuard 7c: Simple Entry and reversals on the posting service (v2.40.2)

Moved recordEntry and reversals to ledger-core with one key per form; bank lines have a stable key.

## 2026-12-02 — CoreGuard 7b: advances and opening balances on the posting service (v2.40.1)

Moved advances and opening balances to ledger-core; one key per opened form; equal advances on one day are both saved.

## 2026-12-02 — CoreGuard Step 7a: the posting service (v2.40.0)

`packages/ledger-core`, migration 064 (operation keys, one live posting per document), and a snapshot of what every writer posts. No writer moved yet. Record: CHG-20261202-coreguard-step-7.

## 2026-12-02 — CoreGuard Step 6: CI gate, lab runner, certificate (v2.39.0)

Rules CI-1 to CI-11, `pnpm coreguard:gate`, `pnpm coreguard:lab`, certificate in both images and on the Health check screen. Record: CHG-20261202-coreguard-step-6.

## 2026-12-02 — Opening stock location repair (v2.38.1)

Migration 069 adds one transfer per product whose opening stock was saved without a location before v2.37.1. Record: CHG-20261202-opening-stock-location-repair.

## 2026-12-02 — CoreGuard Steps 4 and 5 checked on staging (v2.38.0, docs only)

Worker healthy, Health check screen shows live data, a requested check took under 30 seconds. 10 CG-I01 findings from 5 older opening-stock movements without a location; not repaired. Record: CHG-20261202-coreguard-steps-4-5.

## 2026-12-02 — CoreGuard Step 4 (worker container) and Step 5 (Health check screen) (v2.38.0)

The worker checks every company on a schedule; Control Room → Health check shows the results. Open: database logins on staging (owner action B4) and the staging checks. See [CHG-20261202-coreguard-steps-4-5](changes/CHG-20261202-coreguard-steps-4-5.md).

## 2026-12-02 — Cost of sales is the exact FIFO lot cost (v2.37.3)

Open: purchase returns credit the billed price while lots leave in FIFO order. See [CHG-20261202-sales-fifo-cost](changes/CHG-20261202-sales-fifo-cost.md).

## 2026-12-02 — Stock write-offs post at FIFO lot cost (v2.37.2)

FIFO companies: a write-off posts the exact cost of the lots used (GC-001 E12). Open: write-offs posted earlier are not corrected; sales round the lot cost per unit. See [CHG-20261202-writeoff-fifo-cost](changes/CHG-20261202-writeoff-fifo-cost.md).

## 2026-12-02 — Stock movement locations, posted legacy documents, golden keys (v2.37.1)

Opening stock, adjustments and assigning unassigned stock now record their location. `createDocument` sets `posted_at`, and a sales invoice goes to receivables. The 12 golden answer keys are in the repository as drafts. Open: repair of older rows, GC-001 E12 (write-off at FIFO cost). See [CHG-20261202-stock-document-gaps](changes/CHG-20261202-stock-document-gaps.md).

## 2026-12-02 — CoreGuard Step 3: Sentinel checks and CLI (v2.37.0)

18 read-only checks, each with a detector test; per-company runner; registry, ratchet and ruleset lock; `pnpm coreguard:sentinel`. The pilot now fails on any Sentinel finding. The backup validator shares the AR/AP definitions. CI passed on `4c41ae0`. Open: findings report on a copy of staging, BR-6 in bookone-qa. See [CHG-20261202-coreguard-step-3](changes/CHG-20261202-coreguard-step-3.md).

## 2026-11-28 — CoreGuard Step 2 complete: archive restore verified on staging (docs only)

Restore into an empty ZZ-TEST company: 396 rows, ledger identical to the source and balanced, 8 bypass_log rows by the maintenance login. All Step 2 "Done when" items met. See [CHG-20261128-coreguard-step-2](changes/CHG-20261128-coreguard-step-2.md).

## 2026-11-28 — CoreGuard Step 2 smoke test on staging; Closed months picker fix (v2.36.1)

Staging preflight 0/0, B4 verified, backfill ran (0 rows); smoke test passed (invoice, payment, entry + reversal, close October, posting refused by G05, reopen with reason). Archive restore step still open. Picker no longer blank after closing a month. See [CHG-20261128-coreguard-step-2](changes/CHG-20261128-coreguard-step-2.md), [CHG-20261128-closed-months-picker](changes/CHG-20261128-closed-months-picker.md).

## 2026-11-28 — CoreGuard Step 2: database guards (v2.36.0)

Migrations 060–063 (guards G01–G07, G09, close/reopen protocol) copied verbatim; maintenance login for archive restore and pilot cleanup; Accounts → Closed months (reopen needs a reason); duplicate app period checks removed; guard errors shown as plain messages and logged; 55 guard/flow cases in `@bookone/coreguard`. Waiting on owner: staging preflight and B4. See [CHG-20261128-coreguard-step-2](changes/CHG-20261128-coreguard-step-2.md).

## 2026-11-28 — CoreGuard Step 1: writers guard-ready (v2.35.3)

Every ledger/stock/allocation action is one DB transaction (db() joins the active transaction; nested ones are savepoints); balance checks are exact integer cents with no tolerance; journal_lines.party_id and transactions.source_kind/source_id added. See [CHG-20261128-coreguard-step-1](changes/CHG-20261128-coreguard-step-1.md).

## 2026-11-28 — CoreGuard Step 0: Rule Zero and governance (v2.35.2)

Rule Zero is the first section of AGENTS.md and the first line of every agent file. Guide v2.1, financial surface list, CHG template section, CODEOWNERS added; production rules 0/3/8/10 rewritten. Docs only. See [CHG-20261128-coreguard-step-0](changes/CHG-20261128-coreguard-step-0.md).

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

- Record: [CHG-20261126-simple-entry-fleet-locations.md](changes/CHG-20261126-simple-entry-fleet-locations.md). Fresh companies were forced to pick "On rent" as Location. 709 unit tests passed.

## 2026-11-26 — Journal memo uses tenant account name (v2.17.11)

- Staging found the v2.17.10 debit line memo still had the pack name; `recordEntry` now regenerates the journal after the rename. 707 unit tests passed.

## 2026-11-26 — Category name is the tenant's account name (v2.17.10)

- Simple Entry preview, `transactions.category_name` and audit now use the tenant's own account name for the inferred code. See [CHG-20261126-category-inferrer-packs](changes/CHG-20261126-category-inferrer-packs.md).
- Staging DB wiped at owner request (all users/tenants/data); pg_dump backup in the postgres volume `zz_backups/pre-wipe-20261126.dump`.
- Checks: typecheck exit 0; 706 unit tests passed.

## 2026-11-26 — Category guesses follow the workspace chart (v2.17.9)

- Record: [CHG-20261126-category-inferrer-packs.md](changes/CHG-20261126-category-inferrer-packs.md). Baseline `37c3ae7` / v2.17.8.
- `inferCategory` takes the tenant entity kind; personal/sole-prop no longer map office supplies → Healthcare, salary → Food & Household, bank charges → Education.
- Checks: typecheck exit 0; 704 unit tests passed.

## 2026-11-25 — Additive push via pull + generateMigration (v2.17.8)

- v2.17.7 additive push failed: drizzle-kit pushSchema drops bind params. Now pull snapshot + generateMigration + filterAdditive (idempotent IF NOT EXISTS). Verified read-only on staging: 359 → apply 8 no-op index creates, skip 351.

## 2026-11-25 — Entrypoint uses additive schema push (v2.17.7)

- v2.17.6 entrypoint still ran `drizzle-kit push --force` directly; now runs `scripts/push-additive.ts`. Test locks the entrypoint. See [CHG-20261125-coa-links-additive-push](changes/CHG-20261125-coa-links-additive-push.md).

## 2026-11-25 — Company CoA names, per-host links, additive schema push (v2.17.6)

- Record: [CHG-20261125-coa-links-additive-push.md](changes/CHG-20261125-coa-links-additive-push.md). Baseline `6c870c6` / v2.17.5.
- CoA: `coaRenamesForEntity` in onboarding + `052_company_coa_names.sql`. Links: `publicOrigin()` allowlisted host. Startup: `db:migrate` → `scripts/push-additive.ts` (pushSchema + `filterAdditive`), `pg` added to @bookone/db.
- Checks: typecheck exit 0; 693 unit tests passed. Not run locally against Postgres.
- Next: redeploy staging; check [1/3] log, pg_policies count across restart, new company sign-up CoA names.

## 2026-11-25 — Staging also served on staging.clossyan.com (v2.17.5)

- Record: [CHG-20261125-staging-test-host.md](changes/CHG-20261125-staging-test-host.md). Baseline `3c1ceba` / v2.17.4.
- Change: staging web router matches `WEB_HOST` or `WEB_HOST_TEST` (default staging.clossyan.com); `BETTER_AUTH_TRUSTED_ORIGINS` passed through and parsed into Better Auth `trustedOrigins`.
- Checks: `@bookone/auth` 173 passed; auth/web typecheck exit 0.
- Next: redeploy staging; create ZZ-TEST account on staging.clossyan.com; smoke test.

## 2026-11-25 — Stop drizzle push dropping Better Auth tables (v2.17.4)

- Record: [CHG-20261125-drizzle-push-auth-tables.md](changes/CHG-20261125-drizzle-push-auth-tables.md). Baseline `debf4f6` / v2.17.3.
- Incident: staging entrypoint `[1/3]` printed `[✓] Changes applied`; `[2/3]` showed no `already exists` notice for any `auth_*` table while `company_domains` (same file) had one. Staging Postgres: `auth_users`/`auth_accounts`/`auth_sessions`/`auth_members` = 0, `users` = 10, `tenants` = 13.
- Fix: `tablesFilter: ['*', '!auth_*']` in `packages/db/drizzle.config.ts`. New `packages/auth/test/drizzle-push-table-filter.test.ts` fails if any SQL-only table is left unprotected. VERSION 2.17.4.
- Checks: new test 3 passed (fails without the filter); `@bookone/auth` 173 passed; db/auth typecheck exit 0.
- Next: Owner redeploys staging. Verify `auth_*` rows survive a web container restart. Consider a staging pg_dump schedule and dropping `--force`.

## 2026-11-25 — Dependency security upgrades (v2.17.3)

- Record: [CHG-20261125-dependency-security-upgrades.md](changes/CHG-20261125-dependency-security-upgrades.md). Baseline product `05bdd7c` / v2.17.2.
- Change: next ^15.5.29, better-auth ^1.7.28, drizzle-orm ^0.45.4, drizzle-kit ^0.31.11, xlsx 0.20.3 from cdn.sheetjs.com, vitest ^4.1.12, sharp ^0.35.5, zod ^4.6.7; root `pnpm.overrides` for postcss, nanoid, js-yaml, image-size, source-map-js, zod, postcss-selector-parser, vite; `@types/node` added to `@bookone/db`. VERSION 2.17.3.
- Checks: `pnpm typecheck` exit 0; `pnpm test` **673 passed** (5 skipped); `pnpm --filter @bookone/web build` exit 0; `pnpm audit` 2 remaining (esbuild via drizzle-kit dev tooling, fast-xml-parser via AWS SDK). Not run: app against Postgres, drizzle-kit push diff, live login/OAuth/XLSX import.
- Next: Reviewable PR, CI green, Owner deploys to staging with Re-pull ON, inspect entrypoint `[1/3]` push output, run staging smoke before production.

## 2026-11-21 — Single-line sidebar nav rows (v2.17.2)

- Record: [CHG-20261121-sidebar-single-line.md](changes/CHG-20261121-sidebar-single-line.md). Baseline product `b2e6ca2` / v2.17.1. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Sidebar children render icon and name on one aligned line. Visible “View only”, “Opens in a new tab”, “Dispatch Note”, “Terminal”, and Cashbook “Personal · Business” subtitles are gone. Documentation still uses `target="_blank"` plus `aria-label="Documentation (opens in a new tab)"` and the external-link icon. Inbox/CoA/Team keep on-screen View only copy. VERSION 2.17.2. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/auth` `test/ui-nav-01.test.ts` **11 passed** (single-line source locks, docs new-tab announcement, screen View only copy retained, Owner/Viewer filterVisibleSuites). Playwright `ui-nav-01.spec.ts` **11 passed**: last Accounting child inside panel; consistent single-line height; Owner/Viewer rows match without View only; closed panel `inert`; keyboard focus; 1366×600 nav scroll; zoom 125/150/200; 1440/1366/768/390 last child reachable; collapsed titles; Documentation popup leaves the original tab; long names ellipsis with full accessible name. Docs history spec still skips unless `UI_NAV_BASE_URL` is set. Staging Owner/Viewer login remains LIVE-UNVERIFIED.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image **Build & push** is green. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-21 — Documentation navigation freeze repair (v2.17.1)

- Record: [CHG-20261121-docs-theme-navigation.md](changes/CHG-20261121-docs-theme-navigation.md). Baseline product `6067a89` / v2.17.0. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: `DocsThemeBoundary` no longer re-adds an already-present html class or rewrites `#bookone-docs` theme attributes that already match. Chromium was looping MutationObserver callbacks after a no-op `classList.add`, so `/docs` child links updated the URL and then stopped answering clicks. VERSION 2.17.1. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/auth` ui-nav-01 source lock on guarded class/`data-theme` writes. Playwright `ui-nav-01-docs.spec.ts` covers Developers → Custom Website API → Back; that case skips unless `UI_NAV_BASE_URL` is set.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image **Build & push** is green. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — v2.17.0 CI follow-up (mapping combobox above catalog publish)

- Record: [CHG-20261120-docs-api-mcp-catalog](changes/CHG-20261120-docs-api-mcp-catalog.md). Same VERSION 2.17.0. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Docker web image `44777738366` Pilot custom-bank failed CoreGuard commerce mapping: `SKU-1 ·` never appeared after clicking **BookOne product**. The new **Publish from BookOne** table sat above **Link existing products** on the 390px Mapping tab, so SelectField closed on the scroll that followed the click. Mapping CoreGuard controls stay first. Production Check `44777738488` succeeded.
- Checks: `@bookone/auth` commerce-gate asserts Link existing products appears before Publish from BookOne.
- Next: Fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image **Build & push** is green.

## 2026-11-20 — v2.17.0 CI follow-up (mapping scopes type + AB-04 catalog)

- Record: [CHG-20261120-docs-api-mcp-catalog](changes/CHG-20261120-docs-api-mcp-catalog.md). Same VERSION 2.17.0 on `feat/v2170-docs-api-mcp-catalog` from `29f56c6`. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Production Check `44775995830` and Docker web image `44775995904` failed on `29f56c6`. Saving **Allow catalog mapping** no longer `push`es `commerce_read` onto the old connection-scope union. AB-04 `ACTION_PERMISSIONS` now includes `agent_bridge.commerce_read` and `agent_bridge.commerce_propose` so Owner/Admin `allKeys()` stays additive at CATALOG_VERSION 2.
- Checks: `@bookone/web` `tsc --noEmit` after removing stale `.next/types`. `@bookone/auth` 168 passed / 5 skipped including ab04-permissions and commerce-gate.
- Next: Fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image **Build & push** is green. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — Docs, Commerce API, AgentBridge mapping, BookOne-first catalog (v2.17.0)

- Record: [CHG-20261120-docs-api-mcp-catalog](changes/CHG-20261120-docs-api-mcp-catalog.md). Baseline product `e6df41c` / v2.16.4. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Public **Developers & Integrations** nav and OpenAPI 3.1 with catalog bootstrap routes. AgentBridge `commerce_read` / `commerce_propose` mapping tools behind an explicit connection grant. Company Commerce **Link existing products** and **Publish from BookOne**. Woo plugin 1.2.0 creates drafts from `/catalog/candidates` then acknowledges. GET `/products` stays mapped-only. VERSION 2.17.0. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/commerce` 24/24 including catalog classify/queue/ack/mapped-only products. `@bookone/agent-bridge` 158/158 including commerce-tools (purchase actor has no mapping tools; propose cannot apply). `@bookone/auth` commerce-gate + agent-bridge-permissions 8/8. Standalone `node apps/docs/build.mjs` 31 pages. Live unauthenticated `GET /docs/getting-started` 200 and `GET /api/search?query=invoice` 200 on current v2.16.4 image. Plugin ZIP `bookone-commerce-1.2.0.zip` sha256 `0972fa26ea35bad6212b94b69eb2a7e8c681aa7806bfb07e3d02656f32aed6bc`. Woo live checkout remains not-run. Codex/Claude mapping discovery remains LIVE-UNVERIFIED.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent C4 store pilot. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — Commerce layout, setup evidence and stock fan-out (v2.16.4)

- Record: [CHG-20261120-commerce-ui-sync-followup](changes/CHG-20261120-commerce-ui-sync-followup.md). Baseline product `a67a86e` / v2.16.3. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Compact store selector above all tabs, create as its own view, empty catalog Open Products, last mapping change label, refuse zero-item publish, fan-out inventory events to other mapped connections at the same location. VERSION 2.16.4. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/commerce` 19/19 including zero-item publish refusal and two-connection fan-out. `@bookone/auth` commerce-gate and UI-02 17/17. CoreGuard locators keep heading `Commerce Integrations`, Issue scoped key, Arrow/Home/End tabs, stale-preview Apply disabled. Woo live checkout remains not-run. Local `pnpm --filter @bookone/web typecheck` only reported stale `.next/types` cashbook/import pages, not commerce sources.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent C4 store pilot. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — Commerce first-visit and setup layout (v2.16.3)

- Record: [CHG-20261120-commerce-ui-followup](changes/CHG-20261120-commerce-ui-followup.md). Baseline product `3fdd9f7` / v2.16.2. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Empty Commerce shows a heading, purpose line, three setup stages and one New connection button. The form opens on click with Cancel. Connected stores use a compact header, separate credentials and posting, and Mapping/Activity tables. Location options use location type, not the name, for fleet ineligibility. Mapping apply revalidates the current preview. VERSION 2.16.3. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/auth` commerce-gate and UI-02 lint. CoreGuard commerce heading, keyboard tabs, preview invalidation, last-unit posted. Woo live checkout remains not-run.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent C4 store pilot. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — Commerce authorized posting ensures the customer without a session (v2.16.2)

- Record: [CHG-20261120-commerce-authorized-ensure-party](changes/CHG-20261120-commerce-authorized-ensure-party.md). Baseline product `2771a1e` / v2.16.1. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: `ensureParty` accepts the connection owner so authorized commerce posting does not call `requireTenantContext`. Docker web image `44736222130` still failed HTTP last-unit with `No authenticated session with tenant context`. VERSION 2.16.2. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/auth` commerce-gate. Woo live checkout remains not-run.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent C4 store pilot. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — Commerce authorized posting uses connection owner scope (v2.16.1)

- Record: [CHG-20261120-commerce-authorized-posting-scope](changes/CHG-20261120-commerce-authorized-posting-scope.md). Baseline product `0a1c6f0` / v2.16.0. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: `createCommercialDocumentWithUser({ alreadyAuthorized: true })` resolves brand/location from the connection owner instead of the browser session. CoreGuard HTTP last-unit can post without cookies. VERSION 2.16.1. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/auth` commerce-gate. Docker web image `44735130720` Pilot custom-bank HTTP last-unit was 202 `needs_review`. Woo live checkout remains not-run.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent C4 store pilot. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — Commerce UI and operations repair (v2.16.0)

- Record: [CHG-20261120-commerce-ui-operations-repair](changes/CHG-20261120-commerce-ui-operations-repair.md). Baseline product `c4d3655` / v2.15.3. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Commerce keys return to a one-time dialog, never `?issued=`. Paid invoices carry discounts and shipping through `createCommercialDocumentWithUser` and store the real document number. Restock refunds require original line refs. Orders are claimed before posting. Company Commerce uses `active` tabs, a connection list, Preview then Apply mapping, and a review queue. Woo jobs use a claimed table, `is_paid()` evidence, and plugin ZIP 1.1.0. CoreGuard HTTP last-unit requires posted + document + zero stock. VERSION 2.16.0. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/commerce` vitest 17/17 including discounts, partial restock, stale version, interrupted retry. `@bookone/auth` commerce-gate 4/4. Plugin ZIP `bookone-commerce-1.1.0.zip` sha256 `64de7bcc3dcd95f77a0514f31752f15685dbd7b99dd2b10ecca0370df1a7d785`. Woo live checkout remains not-run. Rotate keys issued before 2.16.0.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent C4 store pilot. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — CoreGuard commerce UI locator and journal cleanup (v2.15.3)

- Record: [CHG-20261120-coreguard-commerce-ui-cleanup](changes/CHG-20261120-coreguard-commerce-ui-cleanup.md). Baseline product `c333f9d` / v2.15.2. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Playwright scopes `Commerce Integrations` to `main`. Cleanup deletes recon, journals and transactions before locations so a posted last-unit invoice does not block Pilot teardown. VERSION 2.15.3. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/auth` commerce-gate. Linux v2.15.1 HTTP last-unit 202 in 156ms. Woo live checkout remains not-run.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent C4 store pilot. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — CoreGuard commerce-results.json path (v2.15.2)

- Record: [CHG-20261120-coreguard-commerce-results-path](changes/CHG-20261120-coreguard-commerce-results-path.md). Baseline product `b293d9e` / v2.15.1. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Playwright writes `.local/commerce-results.json` under `COREGUARD_ROOT` so CoreGuard can require HTTP last-unit firstStatus 202 after `pnpm --dir apps/web` browser tests. VERSION 2.15.2. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/auth` commerce-gate. Commerce product behaviour is unchanged. Woo live checkout remains not-run.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent C4 store pilot. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — CoreGuard Playwright commerce contract (v2.15.1)

- Record: [CHG-20261120-coreguard-commerce-playwright-contract](changes/CHG-20261120-coreguard-commerce-playwright-contract.md). Baseline product `c3d742e` / v2.15.0. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: custom-bank contract still requires Playwright `custom-bank` and `bank-recon` and now accepts `|commerce`. Regular e2e `testIgnore` excludes `coreguard-commerce.spec.ts`. Docker web image `44720274005` and Production Check `44720274282` failed `@bookone/auth` at the old exact regex. VERSION 2.15.1. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/auth` custom-bank contract and commerce-gate. Commerce product behaviour is unchanged. Woo live checkout remains not-run.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent C4 store pilot. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — Commerce C1–C3 API, Woo plugin, HTTP client (v2.15.0)

- Record: [CHG-20261120-commerce-c1-c3](changes/CHG-20261120-commerce-c1-c3.md). Baseline product `d66d0b5` / v2.14.4. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Company → Commerce Integrations issues scoped keys, maps SKUs and publishes absolute BookOne stock. Durable `POST /api/commerce/v1/orders` with Idempotency-Key returns 202 and posts through `createCommercialDocumentWithUser`. Woo plugin ZIP 1.0.0 with HPOS. Independent HTTP client. CoreGuard requires `.local/commerce-results.json` firstStatus 202. VERSION 2.15.0. Migration 050. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/commerce` vitest. `@bookone/auth` commerce-gate. Plugin package script. CoreGuard Playwright commerce + existing custom-bank and bank-recon. Woo live checkout remains not-run.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent C4 store pilot. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-20 — Bank-recon live retest inbox, posting names, guided search (v2.14.4)

- Record: [CHG-20261120-bank-recon-live-retest](changes/CHG-20261120-bank-recon-live-retest.md). Baseline product `7513520` / v2.14.3. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: inbox and compare share `bankClose − bookClose + outstandingNet` and show Unverified when a current comparison is missing. Create category resolves eligible company accounts by actual name. Guided bank-only starts with Search BookOne. Live prior statement was not matched, posted, excluded, or finished. VERSION 2.14.4. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/statement-import` finish/comparison/posting-label tests. CoreGuard Playwright bank-recon asserts inbox 85.00, guided Search BookOne, and 6800 · General Expense. CI evidence is the unmasked CoreGuard **Pilot custom-bank** step.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent disposable-company bank-recon review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — CoreGuard recon cleanup (v2.14.3)

- Record: [CHG-20261119-coreguard-recon-cleanup](changes/CHG-20261119-coreguard-recon-cleanup.md). Baseline product `7e1b267` / v2.14.2. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: `cleanupPilotSeed` deletes recon cases, outstanding items, statement lines/imports, and profiles before `transactions`. Docker web image `44573723494` Playwright bank-recon passed in 5.8s then cleanup hit `bank_reconciliation_case_book_transactions`. VERSION 2.14.3. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: v2.14.2 Production Check succeeded. Docker lint/typecheck/build/test succeeded. Playwright 3 passed (bank-recon 5.8s, custom-bank Owner 3.7s, Viewer 884ms) then cleanup failed.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent disposable-company bank-recon review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — Bank-recon CoreGuard ERP import (v2.14.2)

- Record: [CHG-20261119-bank-recon-erp-import](changes/CHG-20261119-bank-recon-erp-import.md). Baseline product `23efc95` / v2.14.1. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: bank-recon Playwright opens `/reconciliation/import` and `bis-file-input`. Docker web image `44572345551` failed CoreGuard **Pilot custom-bank** because `/cashbook/import` redirects company tenants to `/` and the ISO CSV attached to another file input. VERSION 2.14.2. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: v2.14.1 Production Check succeeded. Docker lint/typecheck/build/test succeeded. Custom-bank Playwright 2 passed. Bank-recon Playwright failed waiting for Which bank? after 30s.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent disposable-company bank-recon review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — Bank recon Studio web lint (v2.14.1)

- Record: [CHG-20261119-bank-recon-web-lint](changes/CHG-20261119-bank-recon-web-lint.md). Baseline product `2b4be31` / v2.14.0. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: Studio save confirmation no longer mixes `||` with `??`. Statement arithmetic difference formats only when the value is a number. Production Check `44571222338` and Docker web image `44571222119` failed web `tsc` on `studio-wizard.tsx`. VERSION 2.14.1. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: local `@bookone/web` `tsc` no longer reports `studio-wizard.tsx` (remaining hits are local `.next/types` PageProps noise absent from a clean CI checkout). Docker web image `44571222119` CoreGuard **Pilot custom-bank** on v2.14.0: oracle 6 passed, auth 9 passed including bank-recon postgres; `next build` failed on the same wizard mix so Playwright did not run.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent disposable-company bank-recon review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — Bank reconciliation simple compare (v2.14.0)

- Record: [CHG-20261119-bank-recon-simple-compare](changes/CHG-20261119-bank-recon-simple-compare.md). Baseline product `274050f` / v2.13.4. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: ISO/serial CSV dates stay canonical through preview and save. Studio always confirms the bank, skips a one-sheet file with a Change reason, shows Date · Description · Bank reference · Money · Running balance, and shows the statement equation 1,000 + 625 − 225 = 1,400 before save. Compare is Bank left / BookOne right with Confirm match, Search BookOne before create, and Review & finish only when eligible. Matching existing records does not create journals. Finish uses `bankClose − bookClose + outstandingNet`. Seeded CoreGuard `bank-recon.v1` (1102, opening 1,000, +500/−200/+125, BookOne-only +60, fee created in the run) lives inside `pnpm coreguard:pilot`. VERSION 2.14.0. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/statement-import` 41 passed including ISO/serial/invalid and finish eligibility. `@bookone/accounting` bank-recon oracle 3 passed. `@bookone/auth` custom-bank contract 3 and UI-02 lint 6 passed. CoreGuard browser evidence is CI `pnpm coreguard:pilot`.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent disposable-company bank-recon review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — Pilot CoreGuard Linux SelectField pick (v2.13.4)

- Record: [CHG-20261119-pilot-coreguard-linux-select](changes/CHG-20261119-pilot-coreguard-linux-select.md). Baseline product `1c0b008` / v2.13.3. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: opening Account line 2 pick uses a native option click after filtering by code so Linux Chromium applies 3000. Docker web image `44563210797` failed CoreGuard **Pilot custom-bank** with combobox still showing 2500. VERSION 2.13.4. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `pnpm coreguard:pilot` with `COREGUARD_PILOT_BROWSER=1` PASS after native option click: Playwright 2 passed (Owner 11.7s, Viewer 2.3s); oracle 3; auth 8 including postgres. Docker web image `44563210797` first failure preserved (line 2 stayed on 2500). CI evidence is the unmasked CoreGuard **Pilot custom-bank** step.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent disposable-company custom-bank review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — Pilot CoreGuard custom-bank integrated lane (v2.13.3)

- Record: [CHG-20261119-pilot-coreguard-custom-bank](changes/CHG-20261119-pilot-coreguard-custom-bank.md). Evidence [qa/coreguard/ACCEPTANCE.md](qa/coreguard/ACCEPTANCE.md). Baseline product `5a96baf` / v2.13.2. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: integrated CoreGuard lane `pnpm coreguard:pilot` against disposable `bookone_test` (migrate, synthetic seed, oracle/contract/postgres, optional Chromium, cleanup). Custom-bank slice: create 1101, opening 300 vs 3000, transfer 100 to 1100, balances 200/100, spendable 300, external flow 0. Simple Entry tenders include 11xx. Viewer read-only. Setup-order CSV/opening rehearsal. AgentBridge unpaid domestic LKR bill fixture. Recovery LAST. VERSION 2.13.3. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/accounting` coreguard-custom-bank-oracle + setup-order 5 passed. `@bookone/auth` allowlist+contract 7 passed; postgres custom-bank 1 passed with `COREGUARD_PILOT=1`. `@bookone/agent-bridge` coreguard + invoice-intake 4 passed. `pnpm coreguard:pilot` with `COREGUARD_PILOT_BROWSER=1` PASS: Playwright 2 passed (Owner custom-bank 11.0s, Viewer 2.2s) after a same-session `next build`; oracle 3; auth 8 including postgres. First browser failures kept: FormShell title is a span (not heading `New account`); `getByText('1101')` strict-mode on account detail; SelectField closes on scroll-into-view; Simple Entry Amount label is unassociated. CI evidence is the unmasked CoreGuard **Pilot custom-bank** step.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent disposable-company custom-bank review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — Accounts/Advances layout follow-up (v2.13.2)

- Record: [CHG-20261119-ui-02-accounting-layout](changes/CHG-20261119-ui-02-accounting-layout.md). Evidence [qa/ui02-layout/ACCEPTANCE.md](qa/ui02-layout/ACCEPTANCE.md). Baseline product `870ccfa` / v2.13.0. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: six Accounts/Advances routes keep shared controls and gain aligned filters/dates/opening tracks, bounded FormShell sizes, grouped identity vs facts vs edit, compact empty allocate. DateField calendar scoped to `.date-field.date-quick`. CoA Search/Class/Status stay on one nowrap row at laptop widths (secondary actions wrap first). VERSION 2.13.2. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`. v2.13.1 Docker web image `44536337056` failed Linux Playwright filter baseline.
- Checks: `@bookone/auth` ui-02-lint 6 passed, ui-02-gate 7 passed, coa-01-gate 6 passed, ui-nav-01 9 passed. `@bookone/agent-bridge` coreguard 2 passed. `@bookone/accounting` classification 4, coa-01-pilot 3, advances 4, csv-opening 3 passed. Playwright ui-02 8 passed, coa-01 2 passed. Screenshots in `docs/qa/ui02-layout/`.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent live `/accounts*` and `/advances` review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — Accounts/Advances UI consistency and UI-02 gate (v2.13.0)

- Record: [CHG-20261119-ui-02-coa-consistency](changes/CHG-20261119-ui-02-coa-consistency.md). Registry [UI_CONTROL_REGISTRY.md](UI_CONTROL_REGISTRY.md). Baseline product `f2bfed6` / v2.12.2. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: `/accounts`, `/accounts/new`, `/accounts/[id]`, `/accounts/opening`, `/accounts/import`, `/advances` use shared SearchField/SelectField/DateField/TextField/FormShell. Human-readable class/subtype labels. AST lint + baseline + CoreGuard `ui-02` as an unmasked publication prerequisite. VERSION 2.13.0. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/auth` ui-02-lint 6 passed, ui-02-gate 6 passed, coa-01-gate 6 passed, ui-nav-01 9 passed. `@bookone/agent-bridge` coreguard 2 passed. `@bookone/accounting` CoA tests 14 passed. Playwright ui-02 3 passed, coa-01 2 passed.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent live `/accounts*` and `/advances` review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — CoA prerender login redirect (v2.12.2)

- Record: [CHG-20261119-coa-01-prerender](changes/CHG-20261119-coa-01-prerender.md). Baseline product `3efd103` / v2.12.1. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: `/accounts*` and `/advances` load tenant first and redirect to login during `next build` prerender, matching `/dashboard`. Write CoA URLs still require Accounts write via `jobCanWrite`. VERSION 2.12.2. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: v2.12.1 lint/typecheck, Tests, Security Scan, and Docker CoreGuard COA-01 succeeded; `next build` failed on `/accounts/import` session throw. This candidate removes that throw from prerender.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent live `/accounts` and `/advances` review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — CoA web lint types (v2.12.1)

- Record: [CHG-20261119-coa-01-web-lint](changes/CHG-20261119-coa-01-web-lint.md). Baseline product `57fcb60` / v2.12.0. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: `AccountWithBalance` includes classification fields already mapped by `listAccountsWithBalances`. Advance cash/expense line-builder params are `string`. VERSION 2.12.1. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/accounting` advances 4 passed, coa-01-pilot 3 passed. Local web `tsc --noEmit` no longer reports `src/app/accounts/[id]/page.tsx` or `src/app/actions/advances.ts`. Remaining local hits are `.next/types` PageProps noise absent from a clean CI checkout.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent live `/accounts` and `/advances` review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — Company Chart of Accounts COA-01 (v2.12.0)

- Record: [CHG-20261119-coa-01-chart-of-accounts](changes/CHG-20261119-coa-01-chart-of-accounts.md). Operator guide [CHART_OF_ACCOUNTS.md](CHART_OF_ACCOUNTS.md). Baseline product `b35762d` / v2.11.5. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: additive 049 classification on `accounts`; wizard/create/edit/archive/reactivate; business bank route `/accounts`; spendable cash and internal transfers include custom 11xx; customer/supplier/staff advances with journals and allocations; opening preview-then-post; formula-safe CSV; CoreGuard `coa-01`. VERSION 2.12.0. CATALOG_VERSION stays 2. CoreGuard version stays `ab-11`.
- Checks: `@bookone/accounting` 23 files / 269 passed (includes classification, Pilot-01 1101 cash, advances, CSV/opening, dashboard-metrics, liquid-tender). `@bookone/auth` coa-01-gate 6 passed; coa-01-postgres 1 passed source / 1 skipped without local DATABASE_URL; tenant-archive 26 passed; ui-nav-01 9 passed. `@bookone/agent-bridge` coreguard 2 passed. Playwright `e2e/coa-01.spec.ts` 2 passed; `e2e/ui-nav-01.spec.ts` 6 passed. Accounting and db `tsc --noEmit` passed.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent live `/accounts` and `/advances` review. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — Compact desktop dashboard overview (v2.11.5)

- Record: [CHG-20261119-dashboard-db02-compact](changes/CHG-20261119-dashboard-db02-compact.md). Metric dictionary [DASHBOARD_METRICS.md](DASHBOARD_METRICS.md). Baseline product `9ed27aa` / v2.11.4. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: `/dashboard` default overview is compact (six KPIs, two charts, AR/AP + exceptions summary) so 1280×720 / 1366×768 / 1440×900 / 1920×1080 fit without a dashboard-caused page scrollbar. Daily tables move to View data dialogs; formulas and card-clearing recon move to metric Details. Empty series show “No activity in selected period.” Zero exceptions show All clear. Aggregates unchanged. VERSION 2.11.5. CoreGuard `dashboard-db01` stays required. CoreGuard version stays `ab-11`.
- Checks: `@bookone/auth` dashboard-db01-gate 7 passed; dashboard-db01-postgres 1 passed source / 1 skipped without DATABASE_URL. `@bookone/accounting` dashboard-metrics 18 passed. `@bookone/agent-bridge` coreguard 2 passed. Playwright `e2e/dashboard-db01.spec.ts` 7 passed (fixture totals, View data dialog, transfer-day height 0, desktop fit at 1280/1366/1440/1920, empty 1366×768, 375 and 200% zoom). Playwright `e2e/ui-nav-01.spec.ts` 6 passed. Auth ui-nav-01 9 passed. Web `tsc --noEmit` leftover `.next/types` cashbook/import PageProps mismatches pre-existed and are not in this diff. Screenshots in `docs/qa/db02/`.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent live `/dashboard` review at the recorded desktop sizes. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — AgentBridge MCP protocol negotiation (v2.11.4)

- Record: [CHG-20261119-agentbridge-11-mcp-negotiation](changes/CHG-20261119-agentbridge-11-mcp-negotiation.md). Baseline product `2edf473` / v2.11.3. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including requests `4b22d15c` and `7bf93de1`.
- Repair: MCP initialize accepts Codex `2025-06-18`, keeps `2025-03-26` / `2024-11-05`, and negotiates unknown versions to the latest supported. Streamable HTTP `MCP-Protocol-Version` and notification HTTP 202 land on `/api/agent-bridge/mcp`. Capabilities stay tools-only. VERSION 2.11.4. CoreGuard `ab-11`. Schema protocol stays `ab-06.1`.
- Checks: `@bookone/agent-bridge` 30 files / 152 passed. `@bookone/auth` tenant-archive + permissions + ui-nav-01 52 passed. Playwright connect 5 passed, consent 3 passed, inbox 4 passed / 1 skipped, ui-nav-01 6 passed. AgentBridge `tsc --noEmit` passed.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent Codex initialize retry on the existing authorized connector. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — AgentBridge exact callback preservation (v2.11.3)

- Record: [CHG-20261119-agentbridge-10-callback-preservation](changes/CHG-20261119-agentbridge-10-callback-preservation.md). Baseline product `45d1f2f` / v2.11.2. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes including request `4b22d15c`.
- Repair: authorize GET reads `redirect_uri` from the Fetch Request URL so Next.js NextURL cannot rewrite nested `127.0.0.1` to `localhost`. Consent form, Allow persist, `/login?from=`, and token exact match keep that original host. VERSION 2.11.3. CoreGuard `ab-10`. Schema protocol stays `ab-06.1`.
- Checks: `@bookone/agent-bridge` 28 files / 139 passed. `@bookone/auth` tenant-archive + permissions + ui-nav-01 39 passed. Playwright connect 5 passed, consent 3 passed. AgentBridge `tsc --noEmit` passed.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent `codex mcp login bookone` retry pending with a new code. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-19 — AgentBridge token-exchange diagnostic (v2.11.2)

- Record: [CHG-20261119-agentbridge-09-token-diagnose](changes/CHG-20261119-agentbridge-09-token-diagnose.md). Baseline product `b7e7499` / v2.11.1. Keep existing company flags. Preserve the saved Codex `bookone` entry and original grant. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge codes.
- Change: sanitized request-id + reason-enum diagnostics on authorize/token; tenant-bound codes win over a tenant hint; exact redirect matching unchanged. VERSION 2.11.2. CoreGuard `ab-09`. Schema protocol stays `ab-06.1`. Additive `048`.
- Checks: `@bookone/agent-bridge` 26 files / 128 passed. `@bookone/auth` tenant-archive + permissions + ui-nav-01 39 passed. Playwright connect 5 passed, consent 3 passed. AgentBridge and db `tsc --noEmit` passed.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent `codex mcp login bookone` retry pending. Read the Company AgentBridge last-attempt reason. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-18 — AgentBridge login repair and consent UX (v2.11.1)

- Record: [CHG-20261118-agentbridge-09-login-consent](changes/CHG-20261118-agentbridge-09-login-consent.md). Baseline product `514e51b` / v2.11.0. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Preserve AB-07 public discovery and AB-08 Company AgentBridge. Preserve the saved Codex `bookone` entry. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge clocks including the 18 Nov 2026 authorization code.
- Repair: atomic OAuth code redemption with binding checks; honest connection lifecycle (`token_issued_at`); branded BookOne consent/error pages with Allow/Cancel; Codex/Claude prompt line breaks and Claude name de-dupe. VERSION 2.11.1. CoreGuard `ab-09`. Schema protocol stays `ab-06.1`. Additive `047`.
- Checks: `@bookone/agent-bridge` 26 files / 124 passed. `@bookone/auth` permissions + ui-nav-01 13 passed. Playwright consent 3 passed, connect 5 passed. AgentBridge `tsc --noEmit` passed. Screenshots in `docs/qa/ab09/`.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent `codex mcp login bookone` retry pending. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-18 — Company AgentBridge connections UI (v2.11.0)

- Record: [CHG-20261118-agentbridge-08-company-connections](changes/CHG-20261118-agentbridge-08-company-connections.md). Baseline product `58eea1a` / v2.10.2. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Preserve AB-07 public discovery, `/authorize` alias, loopback `/callback/<id>`. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge clocks. Do not recreate the saved Codex `bookone` MCP entry.
- Change: Company → AgentBridge (`/company/agent-bridge`) is the settings, readiness, two-prompt (Codex/Claude) and connected-client screen. Inbox flags move off Purchase Settings. `/purchase/inbox/connections` redirects. Opening or copying does not change flags. VERSION 2.11.0. CoreGuard `ab-08`. Schema stays `ab-06.1`.
- Checks: `@bookone/agent-bridge` 22 files / 104 passed (includes connection-prompts 10 and oauth-codex-login 6). `@bookone/auth` permissions + ui-nav-01 13 passed. Playwright connect 5 passed, inbox 4 passed / 1 skipped, ui-nav-01 6 passed. AgentBridge `tsc --noEmit` passed. Screenshots in `docs/qa/ab08/`.
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent `codex mcp login bookone` retry pending. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-18 — Codex MCP login discovery (v2.10.2)

- Record: [CHG-20261118-agentbridge-07-codex-login](changes/CHG-20261118-agentbridge-07-codex-login.md). Baseline product `a12c182` / v2.10.1. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Preserve AgentBridge generate-once signing and connection screen. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge clocks. Do not recreate the saved Codex `bookone` MCP entry.
- Repair: middleware no longer 307s OAuth/MCP discovery to `/login`. Public PRM/AS metadata, MCP 401 `WWW-Authenticate`, issuer `/authorize` alias, loopback `/callback/<id>`, RFC 9207 `iss`. VERSION 2.10.2. CoreGuard `ab-07`.
- Checks: `@bookone/agent-bridge` 21 files / 94 passed (includes oauth-codex-login 6, oauth-pkce 5, connect workflow 4, coreguard 2). AgentBridge `tsc --noEmit` passed. Playwright `e2e/agent-bridge-connect.spec.ts` 3 passed. `pnpm --filter @bookone/web build` compiled successfully (Next.js 15.5.19, 141 routes including `/authorize` and path-appended well-known metadata).
- Next: Reviewable PR, then fast-forward origin/master. Owner Portainer Re-pull ON after Docker web image green. Independent `codex mcp login bookone` retry pending. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-18 — Unblock GitHub Actions web build and DB-01 postgres (v2.10.1)

- Record: [CHG-20261118-ci-web-build](changes/CHG-20261118-ci-web-build.md). Baseline product `f3a3b8d` / v2.10.0. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Preserve AgentBridge generate-once signing and connection screen. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge clocks.
- Repair: client connection-setup no longer imports `@bookone/agent-bridge` (webpack `node:crypto`). Dashboard `'use server'` action no longer exports unused const objects. Turbo forwards `DATABASE_URL` into package tests. DB-01 postgres isolation expects tenant-b in-period 4000 credit 9999 while tenant-a still matches `independentExpected()`. VERSION 2.10.1.
- Checks: `@bookone/auth` dashboard-db01-gate + postgres 7 passed / 1 skipped (SQL path skipped without local `DATABASE_URL`; CI sets it). `@bookone/accounting` dashboard-metrics 18 passed. `@bookone/agent-bridge` oauth-connect-workflow 4 passed. Playwright `e2e/agent-bridge-connect.spec.ts` 3 passed. `pnpm --filter @bookone/web build` compiled successfully (Next.js 15.5.19, 139 routes including `/dashboard` and `/purchase/inbox/connections`; no `use server` object export and no `node:crypto` UnhandledSchemeError).
- Next: Reviewable PR, then fast-forward origin/master per owner overlay. Owner Portainer Re-pull ON after Docker web image green. Independent staging QA pending. AgentBridge client qualification pending. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-18 — Persistent AgentBridge signing and connection screen (v2.10.0)

- Record: [CHG-20261118-agentbridge-connect](changes/CHG-20261118-agentbridge-connect.md). Operator runbook [AGENT_BRIDGE_SIGNING_STAGING.md](AGENT_BRIDGE_SIGNING_STAGING.md). Baseline product `bcac32a` / v2.9.0. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Preserve dashboard DB-01. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge clocks.
- Change: BookOne generates a PKCS8 RSA signing key once into a named Docker volume so the usual Portainer Re-pull serves a nonempty JWKS. `/purchase/inbox/connections` shows public Codex/Claude copy fields. Authorize login uses `/login?from=`. Consent stays read/upload/draft. VERSION 2.10.0.
- Checks: `@bookone/agent-bridge` 20 files / 88 passed (includes persistent signing 5 and connect workflow 4). `@bookone/auth` signing-compose + dashboard-db01-gate + permissions + local-sinhala-font 13 passed. Playwright `e2e/agent-bridge-connect.spec.ts` + `e2e/agent-bridge-01.spec.ts` 7 passed / 1 skipped (`AGENT_BRIDGE_E2E_BASE_URL` unset). AgentBridge `tsc --noEmit` passed.
- Next: Reviewable PR, then fast-forward origin/master per owner overlay. Owner Portainer Re-pull ON after Docker web image green. Independent staging QA pending. AgentBridge client qualification pending. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-18 — Business overview dashboard DB-01 (v2.9.0)

- Record: [CHG-20261118-dashboard-db01](changes/CHG-20261118-dashboard-db01.md). Metric dictionary [DASHBOARD_METRICS.md](DASHBOARD_METRICS.md). Baseline product `9a719dc` / v2.8.3. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Preserve AgentBridge signing PEM_FILE and Compose forwarding. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11, POS 118, Mission1/2, or consumed AgentBridge clocks.
- Change: `/dashboard` becomes a labelled business overview (period vs as-of headlines, card clearing split, common-scale cash chart, sales series, AR/AP aging, attention, expenses). Period presets add Today/Yesterday/MTD/QTD/YTD. CoreGuard Dashboard DB-01 is a publication prerequisite. VERSION 2.9.0.
- Checks: `@bookone/accounting` 19 files / 255 passed (includes dashboard-metrics 18). `@bookone/agent-bridge` 19 files / 79 passed (signing JWKS included). `@bookone/auth` dashboard-db01-gate 5 passed; dashboard-db01-postgres 1 passed source / 1 skipped without DATABASE_URL (CI sets DB01_REQUIRE_POSTGRES). Playwright `e2e/dashboard-db01.spec.ts` 4 passed; `e2e/ui-nav-01.spec.ts` + `e2e/agent-bridge-01.spec.ts` 10 passed / 1 skipped. Accounting `tsc --noEmit` passed. Web tsc leftover `.next/types` cashbook PageProps mismatches pre-existed and are not in this diff.
- Next: Reviewable PR, then fast-forward origin/master per owner overlay. Owner Portainer Re-pull ON after Docker web image green. Independent staging QA pending. AgentBridge client qualification pending. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-18 — Staging AgentBridge signing file + compose forwarding (v2.8.3)

- Record: [CHG-20261118-agentbridge-signing](changes/CHG-20261118-agentbridge-signing.md). Operator runbook [AGENT_BRIDGE_SIGNING_STAGING.md](AGENT_BRIDGE_SIGNING_STAGING.md). Baseline product `e9160f3` / v2.8.2. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11, POS 118, Mission2, or consumed v2.7.3/v2.7.4/v2.8.0 clocks.
- Repair: `oauthSigningPem` reads `AGENT_BRIDGE_OAUTH_SIGNING_PEM_FILE` (absolute PKCS8 path) and still accepts the env PEM body when `_FILE` is unset. Staging/prod Compose forward PUBLIC_URL, ISSUER, KID, and mount the host PEM read-only for UID 1001. HMAC unset. AUTH_SECRET and entrypoint unchanged. VERSION 2.8.3.
- Checks: `@bookone/agent-bridge` 19 files / 79 passed. `@bookone/auth` 17 files / 128 passed / 1 skipped. AgentBridge `tsc --noEmit` passed.
- Next: Reviewable feature-branch PR only. Do not fast-forward master. Owner generates the host PEM once, sets the three non-secret stack vars, deploys the reviewed image. Do not enable AgentBridge posting. Do not call this real Codex/Claude acceptance. Backup last. BookOne is not customer-ready.

## 2026-11-18 — Self-host Noto Serif Sinhala so Production Check can build (v2.8.2)

- Record: [CHG-20261118-local-sinhala-font](changes/CHG-20261118-local-sinhala-font.md). Baseline product merge of PR #19 `756f9fb` / v2.8.1. GitHub Production Check `44234985424` failed `next/font/google` on `layout.tsx` (`Cannot read properties of null (reading '1')` at google font loader). Docker web image on the same merge succeeded. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11, POS 118, Mission2, or consumed v2.7.3/v2.7.4/v2.8.0 clocks.
- Repair: committed Noto Serif Sinhala variable woff2 via `next/font/local`; well-known JWKS declares `runtime` locally instead of re-exporting it. VERSION 2.8.2.
- Checks: `@bookone/auth` 16 files / 126 passed / 1 skipped. `pnpm --filter @bookone/web build` compiled successfully (Next.js 15.5.19, no `next/font` error).
- Next: Push origin master so Production Check and Docker web image run. Owner Portainer Re-pull ON after green. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-18 — AgentBridge AB-06 independent acceptance repair (v2.8.1)

- Record: [CHG-20261118-agentbridge-06](changes/CHG-20261118-agentbridge-06.md). Baseline product `43233f0` / v2.8.0. Mission CODING-AGENTBRIDGE-06. Remaining-only QA [CODING-AGENTBRIDGE-06-QA](qa/CODING-AGENTBRIDGE-06-QA.md). Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Staging remains unchanged until the owner deploys. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11, POS 118, Mission2, or consumed v2.7.3/v2.7.4/v2.8.0 clocks. Never touch source A vendor/failed PDF or the existing recovery target.
- Repair: current-proposal binding + approval revoke + awaiting_approval→draft; atomic `claimFactsKey` before upload/facts side effects; full semantic payload hash; category label from selected 6800 mapping; Edit facts + exact decimal validation; browser upload finalizes `uploadSession`; archive health excludes DB-backed blobs; BookOne-as-AS RS256 + tenant-bound codes + refresh_token + consent read/upload/draft only. Schema `ab-06.1`. VERSION 2.8.1.
- Checks: `@bookone/agent-bridge` 19 files / 77 passed (independent AB-06 10 including the five QA reproductions). `@bookone/auth` 124 passed / 1 skipped (live PG without `DATABASE_URL`). accounting 237, statement-import 34. Playwright inbox + UI-NAV-01 10 passed / 1 skipped. AgentBridge and db `tsc --noEmit` passed. Live Codex / Claude / OCR / staging financial posting / recovery LAST / GitHub branch protection stay BLOCKED or LIVE-UNVERIFIED. Do not enable HMAC on staging as fake qualification.
- Next: Reviewable feature-branch PR only. Do not fast-forward master. Owner deploys. Independent new clock then posting / real Codex/Claude / recovery LAST. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-17 — AgentBridge v1 unpaid service bill workflow AB-05 (v2.8.0)

- Record: [CHG-20261117-agentbridge-05](changes/CHG-20261117-agentbridge-05.md). Baseline product `9eb13da` / v2.7.4. Mission CODING-AGENTBRIDGE-05-FULL. Remaining-only QA [CODING-AGENTBRIDGE-05-QA](qa/CODING-AGENTBRIDGE-05-QA.md). Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Staging remains unchanged until the owner deploys. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11, POS 118, Mission2, or consumed v2.7.3/v2.7.4 clocks. Never touch source A vendor/failed PDF or the existing recovery target.
- Agent-first facts: upload without OCR becomes `awaiting_facts`; `submit_extracted_facts` binds hash and revision. Upload sessions return a BookOne review URL when chat cannot forward bytes. Strict MCP schemas, protocol negotiate, PKCE public clients `bookone-codex`/`bookone-claude`, Connections screen, HMAC fail-closed in production. Jobs form remount (AB05-UI-01). Failed inbox reason + facts recovery (AB05-UI-02). DB-backed blobs are not missing S3 (AB05-UI-03). Migration `046_agent_bridge_facts.sql`. VERSION 2.8.0.
- Checks: `@bookone/agent-bridge` vitest 18 files / 65 passed (AB-02 6, AB-03 3, AB-04 2, AB-05 12, OAuth JWKS 2, PKCE 5, schemas 2). `@bookone/auth` tenant-archive + permissions + release-gate 47 passed in the targeted files. Playwright inbox + UI-NAV-01 10 passed / 1 skipped (`AGENT_BRIDGE_E2E_BASE_URL` unset). AgentBridge and db `tsc --noEmit` passed. Isolated Next+Postgres browser not-run. Independent QA PostgreSQL runtime not-run here. Live Codex / Claude / OCR / production IdP / staging financial posting / recovery LAST / GitHub branch protection stay BLOCKED or LIVE-UNVERIFIED.
- Next: Reviewable feature-branch PR only. Do not fast-forward master. Owner deploys after independent qualification. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-16 — AgentBridge approve/post permission keys AB-04 (v2.7.4)

- Record: [CHG-20261116-agentbridge-04](changes/CHG-20261116-agentbridge-04.md). Baseline product `382f0d8` / v2.7.3. Independent review https://github.com/Dinu-Sri/bookone-qa/pull/123 and CODING-AGENTBRIDGE-04. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Staging remains unchanged. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11 or the accepted POS 118 refund. Never reopen the consumed v2.7.3 retest.
- Catalog action keys `agent_bridge.approve` / `agent_bridge.post` now resolve through `allows(..., 'write')`. Persisted `*.write` aliases map to the same grant. Job Save keeps those keys. Viewer copied grants stay denied. Purchase module ceiling still applies. Token scopes still intersect current grants.
- Checks: `@bookone/agent-bridge` vitest 15 files / 46 passed (AB-02 6, AB-03 3, AB-04 2, OAuth JWKS 2). `@bookone/auth` ab04-permissions 13 passed. Playwright inbox + UI-NAV-01 10 passed / 1 skipped (`AGENT_BRIDGE_E2E_BASE_URL` unset). AgentBridge and auth `tsc --noEmit` passed. Isolated Next+Postgres browser not-run. Independent QA PostgreSQL runtime not-run here. Live OCR / production IdP / external MCP / GitHub branch protection stay BLOCKED.
- Next: Independent QA retest of this SHA. Owner deploys only after qualification. Do not enable AgentBridge posting. Backup last. BookOne is not customer-ready.

## 2026-11-16 — AgentBridge authorization, reconciliation, restore AB-03 (v2.7.3)

- Record: [CHG-20261116-agentbridge-03](changes/CHG-20261116-agentbridge-03.md). Baseline product `2967526` / v2.7.2. Independent review https://github.com/Dinu-Sri/bookone-qa/pull/122 and CODING-AGENTBRIDGE-03. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11 or the accepted POS 118 refund.
- Current grants for the token subject intersect token scopes on every operation. Lost-response reconciliation updates receipt and document together. Archive remap applies the shared storage-pointer rule to blob keys. REST/MCP resolve RS256/JWKS or labelled HMAC fixtures. Restored settings stay posting-stopped; restored approvals are revoked; connections stay excluded.
- Checks: `@bookone/agent-bridge` vitest 14 files / 44 passed (AB-02 6, AB-03 3, OAuth JWKS 2). `@bookone/auth` tenant-archive + permissions + release-gate 34 passed. Playwright inbox + UI-NAV-01 10 passed / 1 skipped (`AGENT_BRIDGE_E2E_BASE_URL` unset). AgentBridge `tsc --noEmit` passed. GitHub `master` protection still HTTP 404. Isolated staging Next browser not-run. Live OCR / production IdP / external MCP / GitHub branch protection stay BLOCKED.
- Next: Fast-forward master so Docker web image runs. Owner Portainer Update with Re-pull ON. Do not enable AgentBridge posting until independent QA. Backup last. BookOne is not customer-ready.

## 2026-11-16 — Type AgentBridge operation receipts for web lint (v2.7.2)

- Record: [CHG-20261116-agentbridge-02-lint](changes/CHG-20261116-agentbridge-02-lint.md). Baseline product `4e9b7ba` / v2.7.1. Docker web image `43851851649` and Production Check `43851851906` failed `@bookone/web` lint: `mapOp` cast `receiptJson as never`, then `claimCommit` read `.status`. Keep Inbox OFF, draft-only ON, posting-stop ON. Never replay CONT11 or the accepted POS 118 refund.
- `mapOp` returns `StoredOperation` with `receipt` as `OperationReceipt`. No behaviour change.
- Checks: local web `tsc --noEmit` after the type fix. CoreGuard on v2.7.1 already passed (independent acceptance, Playwright inbox + UI-NAV-01). Isolated staging browser not-run. Live OCR / production IdP / external MCP / GitHub branch protection stay BLOCKED.
- Next: Fast-forward master so Docker web image runs. Owner Portainer Update with Re-pull ON. Do not enable AgentBridge posting until independent QA. Backup last. BookOne is not customer-ready.

## 2026-11-16 — AgentBridge grouped repair AB-02 (v2.7.1)

- Record: [CHG-20261116-agentbridge-02](changes/CHG-20261116-agentbridge-02.md). Baseline product `ab54e34` / v2.7.0. Independent review https://github.com/Dinu-Sri/bookone-qa/pull/121 and CODING-AGENTBRIDGE-02. Keep existing company Inbox OFF, draft-only ON, posting-stop ON. Preserve UI-NAV-01 list clipping. Tiles stay removed. Never replay CONT11 or the accepted POS 118 refund.
- Approval and commit fail closed on blocking issues, unpaid-service scope and policy. Concurrent proposal claims use MemoryStore atomic insert plus `045` unique index. Tokens require finite bounded expiry/issuer/audience. Agent connections cannot mint human approval. OCR HTTP adapter forwards bytes. Store methods re-enter `withTenantContext`. Archive dumps AgentBridge tables except connections. Tenant policy uses vendors/expense accounts and preserves a zero VAT rate.
- Checks: `@bookone/agent-bridge` vitest 12 files / 39 passed (includes independent AB-02 acceptance 6 and OCR HTTP 2). `@bookone/auth` tenant-archive + permissions + release-gate 33 passed. Playwright inbox + UI-NAV-01 10 passed / 1 skipped (`AGENT_BRIDGE_E2E_BASE_URL` unset). Isolated staging browser not-run. Live OCR remote smoke / production IdP / external MCP client / GitHub branch protection stay BLOCKED. Mixed-TENDER split not claimed.
- Next: Fast-forward master so Docker web image runs. Owner Portainer Update with Re-pull ON. Do not enable AgentBridge posting on a live company until independent QA. Backup last. BookOne is not customer-ready.

## 2026-11-16 — AgentBridge Foundation AB-01 (v2.7.0)

- Record: [CHG-20261116-agentbridge-01](changes/CHG-20261116-agentbridge-01.md). Baseline product `aa3e101` / v2.6.1. Owner asked for the full AgentBridge Foundation plus a reviewable PR, then deploy to master for the Docker web image Action. Preserve UI-NAV-01 list clipping and docs isolation. Tiles stay removed. Never replay CONT11 or the accepted POS 118 refund.
- Shared `@bookone/agent-bridge` service, migration `044_agent_bridge.sql`, feature-flagged `/purchase/inbox`, versioned `/api/agent-bridge/v1/*` and MCP HTTP `2025-03-26`, permission catalog v2 (`purchase.inbox.*`, `agent_bridge.approve`, `agent_bridge.post`). Posting reuses `createCommercialDocumentWithUser`. Flags default off; draft-only and posting-disable default on. CoreGuard is an extra `needs` of Build & push; quality stays unmasked.
- Checks: `@bookone/agent-bridge` vitest 10 files / 29 passed. `@bookone/auth` vitest 13 files / 109 passed (includes catalog v2, UI-NAV-01 8, release-gate 4). `@bookone/accounting` vitest 18 files / 237 passed. `@bookone/agent-bridge` tsc --noEmit passed. `@bookone/db` tsc --noEmit passed. `pnpm --dir apps/web exec playwright test e2e/agent-bridge-01.spec.ts e2e/ui-nav-01.spec.ts` 9 passed (inbox keyboard/narrow/source routes + list clipping/inert/scroll/zoom/tablet). Isolated staging browser not-run. Live OCR / production IdP / external MCP client BLOCKED. Mixed-TENDER split not claimed.
- Next: Fast-forward master so Docker web image runs. Owner Portainer Update with Re-pull ON. Do not enable AgentBridge posting on a live company until independent QA. Backup last. BookOne is not customer-ready.

## 2026-11-16 — Remove sidebar Tiles; keep list clipping fix (v2.6.1)

- Record: [CHG-20261116-remove-nav-tiles](changes/CHG-20261116-remove-nav-tiles.md). Baseline product `9062bbc` / v2.6.0. Owner asked to remove the tile system and keep the list cropping fix. Preserve V/N/A/B, Walk-in, dates, closed shifts. Never replay CONT11 or the accepted POS 118 refund.
- Sidebar is list accordion only. Natural-height suite panels, `inert` collapsed children, docs new-tab, and docs CSS isolation stay. `bookone.nav.mode` is unread leftover storage.
- Checks: `@bookone/auth` vitest `test/ui-nav-01.test.ts` 8 passed. `pnpm --dir apps/web test:nav-browser` 6 passed (clipping, inert, 1366×600 scroll, zoom 125/150/200, tablet 768/390). Docs history spec skipped without `UI_NAV_BASE_URL` (isolation unchanged). Isolated staging browser not-run. Mixed-TENDER split not claimed.
- Next: Owner waits for Docker web image green, then Portainer Update with Re-pull ON. Medium reviews this exact diff. Backup last. BookOne is not customer-ready.

## 2026-11-16 — UI-NAV-01 sidebar clipping, docs isolation, List/Tiles (v2.6.0)

- Record: [CHG-20261116-ui-nav-01](changes/CHG-20261116-ui-nav-01.md). Baseline product `ca05491` / v2.5.30. Owner asked this candidate to be pushed to master after a reviewable PR. Preserve V/N/A/B, Walk-in, dates, closed shifts. Never replay CONT11 or the accepted POS 118 refund.
- Expanded suite panels use natural height (`grid-template-rows` 0fr/1fr) with `inert` when collapsed. Sidebar nav scrolls. Documentation is `target=_blank rel=noopener noreferrer`. Docs CSS is scoped to `#bookone-docs`; html class is restored on unmount. List/Tiles toggle persists in `bookone.nav.mode`.
- Checks: `@bookone/auth` vitest `test/ui-nav-01.test.ts` 11 passed. `pnpm --dir apps/web test:nav-browser` 7 passed (clipping, inert, 1366×600 scroll, tablet 768/390, zoom 125/150/200, tiles 2-col vs collapsed 1-col). Docs history isolation against `next start` `http://127.0.0.1:3000` (`UI_NAV_BASE_URL`) 1 passed: `/login` 200 → `/docs` 200 → Back/Forward/Back restores html class, font, and background. Local `apps/web` `next build` compiled (no `@media important(#bookone-docs)` CSS warning). Isolated staging browser and full accounting/auth suites not re-run. Mixed-TENDER split not claimed.
- Next: Owner waits for Docker web image green, then Portainer Update with Re-pull ON. Medium reviews this exact diff. Backup last. BookOne is not customer-ready.

## 2026-11-15 — Simple Entry write comes from the server home page (v2.5.30)

- Record: [CHG-20261115-simple-entry-canwrite](changes/CHG-20261115-simple-entry-canwrite.md). Baseline product `ba840d0` / v2.5.29. Docker web image `43706093919` and Production Check `43706093976` failed `next build`: client Simple Entry imported `@/lib/access` (`next/headers`). Home now passes `canWrite={jobCanWrite(tenant, 'Simple Entry')}`. Preserve V/N/A/B, Walk-in, dates, closed shifts. Never replay CONT11 or the accepted POS 118 refund.
- Checks: `@bookone/auth` vitest `pos-register-write-auth` 6 passed. Local `apps/web` `next build` compiled (previous `next/headers` via Simple Entry is gone). Isolated runtime and live browser not-run. Mixed-TENDER split not claimed.
- Next: Owner waits for Docker web image green, then Portainer Update with Re-pull ON. Medium reviews v2.5.29+v2.5.30. Mission2 retests deployed affected paths. Backup last. BookOne is not customer-ready.

## 2026-11-15 — Mission1 grouped register auth, payment validation, purchase VAT preview, labels, VAT summary (v2.5.29)

- Record: [CHG-20261115-mission1-grouped](changes/CHG-20261115-mission1-grouped.md). Baseline product `48e4407` / v2.5.28. Frozen QA `24534f7`. Owner asked this candidate to be pushed to master for the Docker web image Action. Preserve V/N/A/B, Walk-in, dates, closed shifts. Never replay CONT11 or the accepted POS 118 refund.
- POS register save/archive require `company.sales_settings.write` before mutation. `listPosRegisters` no longer inserts REG-01. `/company/sales`, Simple Entry Record, and document Archive/convert follow `jobCanWrite`. Payment selected rows validate raw strings (blank/0/-1/abc/1abc/Infinity/NaN/1.001) and share one batch for errors, total, disabled submit, and payload. Unsaved claimed purchase 2×60 previews VAT 21.60 / gross 141.60. VAT memos format `18%`. QT/SO no longer label the quote/order number as a tax invoice. Reports VAT summary reads 2200/2300 with CSV under `accounting.reports.read`.
- Checks: `@bookone/accounting` vitest 18 files / 237 passed (includes strict payment matrix, purchase 120/21.60/141.60 preview, VAT memo 18%, QT/SO labels, VAT summary 2200/2300, and POS linked-return 118 regression). `@bookone/auth` vitest 11 files / 97 passed (includes Owner/Viewer/custom read-only `company.sales_settings.write`, register source-contains `assertPermission` before mutation, no list insert, UI `jobCanWrite`). `@bookone/statement-import` 4 files / 34 passed. `@bookone/accounting` tsc --noEmit passed. Isolated runtime and live browser not-run. Mixed-TENDER split not claimed.
- Next: Owner waits for Docker web image green, then Portainer Update with Re-pull ON. Medium reviews this exact diff. Mission2 retests deployed affected paths. Backup last. BookOne is not customer-ready.

## 2026-11-14 — POS linked-return preview uses original VAT (v2.5.28)

- Record: [CHG-20261114-pos-linked-return-vat](changes/CHG-20261114-pos-linked-return-vat.md). Baseline product `dae17ab` / v2.5.27. CONT10 frozen QA `d100734`. Owner asked this candidate to be pushed to master for the Docker web image Action. Do not repair QA history or replay S01/E28/E29.
- Linked POS return cart, payment modal and Complete refund use the original ticket stored `vatRate` / remaining caps. TAX 2×100 selecting 1 unit shows **118** (VAT 18). Commercial/zero-VAT stays 100. Free returns stay net-only. New-sale invoice kind and live company rate are not used to reprice historical returns. Server linked `sales_return` already reversed stored source VAT; that path is unchanged.
- Checks: `@bookone/accounting` vitest 17 files / 223 passed (includes pos-linked-return preview 118/47.20/94.40/165.20 and sales-vat/POS print regressions). `@bookone/accounting` tsc --noEmit passed. Isolated runtime and live browser not-run. Mixed-TENDER split not claimed.
- Next: Owner waits for Docker web image green, then Portainer Update with Re-pull ON. QA binds newly dated E30–E37 on the current persisted originals/shift. Backup last. BookOne is not customer-ready.

## 2026-11-12 — Purchase input VAT at PO/GRN-to-bill conversion (v2.5.27)

- Record: [CHG-20261112-purchase-vat-conversion](changes/CHG-20261112-purchase-vat-conversion.md). Baseline product `e741a6a` / v2.5.26. Review branch `fix/v2527-purchase-vat-conversion`. Do not merge or deploy in this request. Preserve existing financial records; do not recreate V/N fixtures or alter A/B/original.
- VAT-registered PO/GRN store intended Claim input VAT without posting. Convert copies the profile; bill conversion can override. Posted bills/cash/returns with the claim post input VAT 2300. Explicit claim without registration is refused with `INELIGIBLE_INPUT_VAT_MESSAGE`. Commercial/no-input purchase stays net 600 / AP 600. Linked returns reverse stored source `vatRate`.
- Checks: `@bookone/accounting` vitest 16 files / 210 passed (includes purchase-vat conversion profile and sales-vat/POS regressions). `@bookone/accounting` tsc --noEmit passed. Isolated runtime, live browser, QA 136, 30 HTTPS, and fullcheck are not-run here. Mixed-TENDER split not claimed.
- Next: Medium reviews this exact diff. Owner deploys personally. Backup last. BookOne is not customer-ready.

## 2026-11-12 — VAT conversion profile and manual POS print (v2.5.26)

- Record: [CHG-20261112-vat-pos-print](changes/CHG-20261112-vat-pos-print.md). Combined qualification execution `42d9671`, closure `be43029`, baseline product `a6eda60` / v2.5.25. Owner authorized push to master for the Docker web image Action. Do not grant fixtures or replay 11 Nov money.
- Quote/order persist intended `invoiceKind`/`saleChannel`. `convertDocument` copies the source profile (invoice conversion can override). Output VAT posts only on tax_invoice sales_invoice/pos_sale/sales_return when VAT-registered. Explicit tax invoice without registration is refused. POS `manual` print mode has zero automatic device effects; `browser`/`thermal`/`both` unchanged. Default remains `browser`.
- Payment receipt supported route: `/sales/payments/receipt?payment=<paymentTransactionId>`. Audit allocation UUID is not a payment id. No receipt-route change.
- Checks: `@bookone/accounting` vitest 15 files / 196 passed (includes sales-vat conversion profile and pos-print manual mode). `@bookone/accounting` tsc --noEmit passed. Isolated runtime and live browser not-run. Mixed-TENDER split not claimed.
- Next: Owner waits for Docker web image green, then Portainer Update with Re-pull ON. QA binds a NEW dated successor on a separate VAT+Inventory+POS fixture. Backup last. BookOne is not customer-ready.

## 2026-11-04 — Rapid04 follow-up: charge source status, after-return continuity, hire bays, Activity (v2.5.25)

- Record: [CHG-20261104-rapid04-followup](changes/CHG-20261104-rapid04-followup.md). QA fixtures [PR 93](https://github.com/Dinu-Sri/bookone-qa/pull/93) `1781dba`. Live baseline v2.5.24 · `e5bb589`. Do not recreate A/B accounts or replay Rapid03 money.
- Hire-charge invoices no longer mark the hire order `fully_invoiced`/`converted`. After-return hire invoices bill only (no second reservation, deposit event kept). Locations Type and Rental Settings can create On rent / Wash / Repair with `company.locations.write` + rental module. Activity reads rental booking/event/stock-level audit rows; wash-release `recordId` is the stock-level id.
- Checks: recorded in the product PR after vitest. Isolated runtime and live browser not-run here. First D-112 CI failure (41000512103) preserved in QA.
- Next: Medium reviews this exact diff plus QA `qa/rapid04-followup`. Operator Rapid04 stays `executionReady=false`. Do not merge or deploy in this request. Backup last. BookOne is not customer-ready.

## 2026-10-30 — Rapid04 rental dispatch permission, agreed charges, cash tender (v2.5.24)

- Record: [CHG-20261030-rapid04-rental-security](changes/CHG-20261030-rapid04-rental-security.md). QA Rapid04 starts from [PR 91](https://github.com/Dinu-Sri/bookone-qa/pull/91) `f256d23` after Rapid03 `eed69cf`. Do not replay Rapid03 money. Do not change original QA company modules.
- Dispatch/return/extend/wash-release now require `rental.dispatch.write` and rental module on, and write `audit_log`. Return no longer auto-invoices overdue/late or dirty qty. **Invoice hire charges** is the agreed-amount control. Deposit Collect/Refund expose Cash 1000 / Bank 1100 / Card 1200 (default Cash). Charge invoices link the hire source without converting it.
- Checks: workspace vitest auth+accounting+statement-import 27 files / 307 passed (includes Viewer `rental.dispatch.write` denial). Isolated runtime and live browser not-run. No Rapid03 replay.
- Next: Medium reviews this exact diff plus the QA companion (`qa/rapid04-coding-qualification`). Staging Pro+rental fixture needs a separate Control Room AUTH. Do not merge or deploy in this request. Backup last. BookOne is not customer-ready.

## 2026-10-29 — Rapid02 cash-refund settlement, allocation feedback, activity, return tender (v2.5.23)

- Record: [CHG-20261029-rapid02-consolidated](changes/CHG-20261029-rapid02-consolidated.md). QA Rapid02 continuation [CODING-MISSION-20261029-rapid02-consolidated](https://github.com/Dinu-Sri/bookone-qa/blob/c8b86bd61a88c2170d85f333addb610bbb31c07a/handoffs/CODING-MISSION-20261029-rapid02-consolidated.md) at `c8b86bd61a88c2170d85f333addb610bbb31c07a` on inspected master `211771e`. Rapid02: 18 passed / 3 failed / 2 inconclusive. Do not replay consumed Rapid02 money.
- Cash_purchase-linked purchase returns now persist `refunded` / paid=total / balance 0 without another cash posting or changing the original purchase payment. Ordinary AP credits stay on the apply-to-source path. Receive Payments and Pay Vendors show accessible per-source over-balance errors and disable Record payment. `/journal/audit` reads tenant financial `audit_log` rows under `accounting.journal.read`. Ordinary sales-return UI exposes credit-only vs liquid tender. Product create view-only names the Inventory module ceiling. Historical Rapid02 refund rows are not repaired.
- UX refs: UXW-002/018/021. Shared consumers: both payment forms, commercial create, Journal, product form, logout cookies.
- Next: Medium reviews this exact diff and binds a NEW Rapid regression queue on a fresh fixture. Do not close Rapid02 failures from this code. Do not merge or deploy in this request. Backup last. BookOne is not customer-ready.

## 2026-10-24 — List BODY return-focus, return paid help, order source link (v2.5.22)

- Record: [CHG-20261024-light06-focus-order-source](changes/CHG-20261024-light06-focus-order-source.md). QA Light07 attempt2 [CODING-MISSION-20261024-light07-attempt2](https://github.com/Dinu-Sri/bookone-qa/blob/5f7b8d5ee3158e0a085ff708cd24374c33859fcd/handoffs/CODING-MISSION-20261024-light07-attempt2.md) at `5f7b8d5ee3158e0a085ff708cd24374c33859fcd` on inspected master `7458a9c`. Light07: 13 passed / 1 operator checkpoint failure / 22 blocked. L07-SALE stays failed.
- ConfirmDialog treats BODY/HTML as non-returnable so list Archive cancel restores the surviving Actions button. Sales-return status help covers paid and partial. Converted sales orders expose a visible source-quotation link on snapshot and `/sales/orders/[id]`. Order print, list/trial export, and actor/audit UI remain unsupported. INV0032 open 300 and Light07 S600/P200 are not edited.
- UX refs: UXW-005/018/021. Shared consumers: ConfirmDialog lists/details, StatusHelp, CommercialDocumentDetail, order list View/Open.
- Next: Medium compares the actual diff and the QA operator-guard PR, then publishes a NEW pinned Light queue. Do not close OBS-M21-01/U1 or L07-SALE from this code. Do not merge or deploy in this request. Backup last. BookOne is not customer-ready.

## 2026-10-23 — List return focus and layout-width status help (v2.5.21)

- Record: [CHG-20261023-light05-list-focus-help](changes/CHG-20261023-light05-list-focus-help.md). QA [HANDOFF-20261023-light05-recovery-review](https://github.com/Dinu-Sri/bookone-qa/blob/d6e9f779e27540ff31fe98b81f64e06a5fcbd353/handoffs/HANDOFF-20261023-light05-recovery-review.md) at `d6e9f779e27540ff31fe98b81f64e06a5fcbd353` on inspected master `de45536`. Recovered Light05: 9 passed / 2 failed / 16 blocked / 3 inconclusive.
- ConfirmDialog restores a connected trigger or the surviving row Actions button when the portal menu unmounts. After a legitimate archive/delete the missing row skips restore. StatusHelp constrains bubble border-box width to layout minus two 8px gutters (305 → 289, left 8 / right 297) before measure/place. 390 x42+340, desktop 260/340, Cancel-first trap, and unique labels stay. INV0032 open 300 and recovered Light05 balances are not edited.
- UX refs: UXW-005/018. Shared consumers: ConfirmDialog lists/details and StatusHelp. Wired `returnFocus` on commercial-document-list and product-list; other ConfirmDialog consumers keep mounted triggers.
- Next: Medium compares the actual diff and publishes a NEW pinned Light queue on `v2.5.21 · <sha7>`. Do not close OBS-M20-01/02 from this code. Do not rerun consumed Light05 financial sources. Do not deploy across an active mission. Backup last. BookOne is not customer-ready.

## 2026-10-22 — Raw header discount, dialog focus, tooltip placement, credit print (v2.5.20)

- Record: [CHG-20261022-pr54-header-dialog-credit](changes/CHG-20261022-pr54-header-dialog-credit.md). QA [CODING-MISSION-20261022-pr54](https://github.com/Dinu-Sri/bookone-qa/blob/qa/pr54-review-light05/handoffs/CODING-MISSION-20261022-pr54.md) on inspected master `3e9ffee` / Light03 `4c3a304`. QA PR #55 revision `37408fc48c5a3699a2033966594d8474652ab751`.
- HEADER 150% is refused from raw type/value before create; LINE 150% stays a distinct message. ConfirmDialog traps focus/Escape and restores the trigger. StatusHelp uses measured size and layout viewport. Sales returns print as CREDIT NOTE. Remaining return qty prefills without replacing `sourceQuantity`. Product pages are view-only without inventory write; quick-product asserts the same ceiling. Required-supplier refusal keeps a durable in-form alert plus the existing toast. INV0032 open 300 and QT0004 draft 0 are not edited.
- UX refs: UXW-002/005/018/021; BR-SAL-03. Shared consumers: commercial create forms, ConfirmDialog lists/details, StatusHelp, DocumentPrintSheet, ProductForm, `createQuickProduct`.
- Next: Medium compares the actual diff and publishes a NEW Light05 queue on `v2.5.20 · <sha7>`. Do not close OBS-M19 from this code. Do not deploy across an active mission. Backup last. BookOne is not customer-ready.

## 2026-10-21 — Bill-picker remount and split-return source prices (v2.5.19)

- Record: [CHG-20261021-light03-picker-split-price](changes/CHG-20261021-light03-picker-split-price.md). QA [CODING-MISSION-20261021-light03-results](https://github.com/Dinu-Sri/bookone-qa/blob/qa/light03-fresh-results/handoffs/CODING-MISSION-20261021-light03-results.md) on v2.5.18 · a4a6d65 (18 pass / 2 fail / 2 blocked). Code is on master as `4c3a304`. Do not deploy onto an active Light mission.
- Selecting a bill on New purchase return remounts source-backed lines, prices, discounts, vendor and remaining budgets (empty→A, A→B, clear/reselect). Added split-return catalog rows lock the source unit price so 1+1+1 of a 3×100 invoice shows 100+100+100 / footer 300, not catalog 10. INV0032 open 300 is not credited. Isolated v2.5.14 upgrade remains blocked.
- UX refs recorded against this candidate: UXW-009 (empty→source; UX-008/009/010/032; WB-HYB.J02, WB-PHY.J06), UXW-010 (A→B/clear; UX-008/027/032; late-response isolated-fault branch blocked), UXW-011 (split source price; UX-008/009/010/032). Adjacent: UXW-002, UXW-004, UXW-006, UXW-012. Shared consumers: `DocumentLinesEditor`, `CommercialDocNewForm`, `SalesDocumentForm`, purchase-return new page / bill picker.
- Next: Independent QA retests on `v2.5.19 · 4c3a304`. Do not retarget Light03. Do not close OBS-M18 from this code or docs change. Do not replay INV0032 or staging payments. Backup last. BookOne is not customer-ready.

## 2026-10-21 — Incremental UI/UX QA contract (documentation only)

- Record: [CHG-20261021-ux-incremental-contract](changes/CHG-20261021-ux-incremental-contract.md). QA [HANDOFF-20261021-ux-workbook](https://github.com/Dinu-Sri/bookone-qa/blob/c318ac38df72888df673e838793c197df5495563/handoffs/HANDOFF-20261021-ux-workbook.md); spec `024f8c35223a28c0662d469b71cd96579d4ee24d`; UX JSON SHA256 `383d18ad74978af67e9e75d855c77c87b45a92beb00c101a3338dd0abd01e57f`. Draft QA PR #52 and product PR #6.
- Adopted on master v2.5.19 · `4c3a304` without overwriting Light03 code. Root AGENTS/.claude, existing list guide, QA contract and CHG template now require scoped compatible changes, external UX/UXW/WB refs, shared-consumer impact and actual evidence. Existing design system preserved. External 48 UX workflows remain draft/unbound/not-run. UXQ-001–004 unresolved. No VERSION bump (docs-only).
- Next: Independent QA verifies the Light03 build. 48 UX workflows stay unrun until a bound mission. Backup last. BookOne is not customer-ready.

## 2026-10-18 — Visible partial purchase-return entry (v2.5.18)

- Record: [CHG-20261018-light02-purchase-return-entry](changes/CHG-20261018-light02-purchase-return-entry.md). QA [CODING-MISSION-20261018-light02](https://github.com/Dinu-Sri/bookone-qa/blob/qa/light02-results/handoffs/CODING-MISSION-20261018-light02.md) on frozen v2.5.16 · b2c5205 (12 pass / 2 fail / 4 blocked). Candidate also carries v2.5.17 M17-SUPPLIER and M17-DDISC source fixes. Do not deploy onto remaining frozen Light02 `b2c5205`.
- Bill detail Create return, purchases/cash/import list Return, and New purchase return bill picker open `/purchase/returns/new?from=` with locked vendor and remaining quantity. Return 1 of 3 @ 60 is Dr AP 60 Cr Inventory 60; source leftover 120 plus sibling 120 is AP 240; stock 4/value 240. Exhausted PO of 5 cannot receive 6. INV0018 draft 10 and INV0030 draft 256.50 are not edited. Isolated v2.5.14 upgrade remains blocked.
- Next: Medium compares actual diff and creates a NEW pinned QA retest queue on `v2.5.18 · <sha7>`. Do not retarget Light02. Do not replay staging payments. Backup last. BookOne is not customer-ready.

## 2026-10-18 — Rejected-attempt idempotency, draft hydration, return breakdown, invalid-qty preview, conversion supplier reference (v2.5.17)

- Record: [CHG-20261018-pr46-idempotency-hydration](changes/CHG-20261018-pr46-idempotency-hydration.md). QA [CODING-MISSION-20261018-pr46](https://github.com/Dinu-Sri/bookone-qa/blob/qa/pr46-review-missions/handoffs/CODING-MISSION-20261018-pr46.md) on v2.5.16 · b2c5205. Light01 9 pass / 2 fail / 3 blocked / 4 inconclusive preserved. Do not deploy across Light02 frozen `b2c5205`.
- Conclusive create refusals (missing supplier number, invalid dimensions, stock/transaction rollback) release the pending idempotency claim so a corrected retry with the same key can post once. Concurrent in-flight claims stay busy. Lost successful responses replay `{ok:true,id}`. Draft reopen hydrates SKU, product class and line discounts (3×100 / 10% / header 5% = 256.50). Return View shows line gross/discount/net, header, allocationAdjustment, VAT and credit. Invalid 2+2 vs 3 no longer previews a fake 100 discount on 400. Bill conversion collects a supplier invoice number and does not inherit the PO/GRN reference. INV0018 draft 10 is not edited; exact original Post error remains unknown (fresh 0027 posted). Isolated 1.01/1.04 upgrade still blocked.
- Next: Medium compares actual diff and creates a NEW pinned QA retest queue on `v2.5.17 · <sha7>`. Do not retarget Light02. Do not replay staging payments. Backup last. BookOne is not customer-ready.

## 2026-10-18 — Preview header cap, residual line representation, retain fields on error (v2.5.16)

- Record: [CHG-20261018-preview-cap-residual-form-retain](changes/CHG-20261018-preview-cap-residual-form-retain.md). QA [HANDOFF-20261018-pr43-review](https://github.com/Dinu-Sri/bookone-qa/blob/qa/pr43-review-20261018/handoffs/HANDOFF-20261018-pr43-review.md) on v2.5.15 · 158ddc2 (source diagnostics 13 checks: 7 pass / 6 fail). Draft QA PR #44. PR43 10 pass / 1 fail / 1 blocked preserved.
- Sales and purchase linked-return preview uses the same remaining-header and residual path as posting (fresh 7-unit 99×5 then 100×2; 10-unit 99×5 then 100×5). Legacy last credits stay 1.01 and 1.04 with `allocationAdjustment` on the last line total. Commercial create forms preventDefault and keep uncontrolled dates/notes/selects on business rejection. Isolated upgrade of v2.5.14 fixtures remains blocked. P15-01 stays untouched.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.16 · <sha7>`, reruns source diagnostics on a new manifest, then R43-E01/E02/F07/F10/C03. R43-U07/U10 wait for isolated upgrade infrastructure. Do not replay staging payments. Backup last. BookOne is not customer-ready.

## 2026-10-18 — Closing residual 1.01, aggregate return qty, taxed full credit, retained stock error (v2.5.15)

- Record: [CHG-20261018-residual-duplicate-tax-form](changes/CHG-20261018-residual-duplicate-tax-form.md). QA [HANDOFF-20261018-v2514-resume](https://github.com/Dinu-Sri/bookone-qa/blob/a796051298e0e7e24bd318874c2f3cb835ede8bc/handoffs/HANDOFF-20261018-v2514-resume.md) on v2.5.14 · a36af04 (87 checks: 70 pass / 11 fail / 6 inconclusive). Draft QA PR #41.
- Closing linked returns conserve source net: last of 6.95 after six 0.99 credits previews and posts 1.01. Duplicate return rows aggregate quantity (2+2 vs 3 refused; split 1+1 keeps source price). Taxed full return keeps header 13.50 and posts gross 302.67. Stock/validation errors stay on the form. D12-008/D12-035 and N13-068 left unchanged. N18 fixtures preserved.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.15 · <sha7>` and reruns N18-031–034, N18-036–039, N18-043–044, N18-079 plus 2.99, 85.50/171, 118, 150% retain, matching-party. Do not replay staging payments. Backup last. BookOne is not customer-ready.

## 2026-10-17 — Linked return party, residual rounding, source price, retained validation (v2.5.14)

- Record: [CHG-20261017-return-party-rounding-validation](changes/CHG-20261017-return-party-rounding-validation.md). QA [HANDOFF-20261017-v2513-next-wave](https://github.com/Dinu-Sri/bookone-qa/blob/qa/v2513-next-wave/handoffs/HANDOFF-20261017-v2513-next-wave.md) on v2.5.13 · 1a10201 (95 checks: 88 pass / 6 fail / 1 inconclusive). Draft QA PR #39.
- Source-linked returns copy and lock the original party; the server rejects a different customer/supplier before GL or allocation. Source unit price is locked so remaining-two preview stays 171. Closing returns take leftover source value (last of 2.99 is 0.99). 150% line discount still refuses posting and keeps the invoice form. D12-008/D12-035 and N13-068 left unchanged.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.14 · <sha7>` and reruns N13-054/055/016/067/071/090 plus matching-party and original-price controls. Do not replay staging payments. Backup last. BookOne is not customer-ready.

## 2026-10-17 — Historical aging, return preview, subtotal labels (v2.5.13)

- Record: [CHG-20261017-aging-return-preview-subtotal](changes/CHG-20261017-aging-return-preview-subtotal.md). QA [HANDOFF-20261016-v2512-browser-deep](https://github.com/Dinu-Sri/bookone-qa/blob/qa/v2512-deep-browser/handoffs/HANDOFF-20261016-v2512-browser-deep.md) on v2.5.12 · ead3a82 (67 checks: 61 pass / 4 fail / 2 inconclusive). Draft QA PR #38.
- As-of AR/AP reconstructs open amounts as current due plus settlements dated after the cutoff (16 Oct as-of stays 181 after a 17 Oct receipt of 1; aggregate 251). Pay/Receive still use current balances. Linked return preview prorates line and header discounts the same way as posting (qty 1 = 85.50, remaining 2 = 171). Quote/invoice/print Subtotal is line-net (270) while stored `subtotal` stays after-header supply. D12-008/D12-035 left unchanged.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.13 · <sha7>` and reruns D12-029/041/044/048 plus adjacent passes. Do not replay staging payments. Backup last. BookOne is not customer-ready.

## 2026-10-16 — Broad-workflow findings (v2.5.12)

- Record: [CHG-20261016-broad-workflow-findings](changes/CHG-20261016-broad-workflow-findings.md). QA [HANDOFF-20261016-broad-workflows](https://github.com/Dinu-Sri/bookone-qa/blob/qa/broad-workflows-20261016/handoffs/HANDOFF-20261016-broad-workflows.md) on v2.5.11 · 0bcdf4d (62 checks: 45 pass / 17 fail → nine findings, five P1s). Draft QA PR #35.
- PO billed remaining walks GRN-sourced bills; GRN qty cannot exceed remaining ordered. Purchase returns share remaining qty/value with sales returns. New lines default to percent discount; percentage above 100% refuses. Payment remittance/receipt print from persisted allocations. AR/AP as-of aging excludes later-issued documents. Convert/return failures redirect `?err=`. Over-balance payment toasts and does not post. Linked return preview copies source header discount.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.12 · <sha7>` and reruns the 62-check workflow plus unchanged 303/129/26. Do not replay staging payments. Backup last. BookOne is not customer-ready.

## 2026-10-16 — Restricted DB company settings and platform catalog (v2.5.11)

- Record: [CHG-20261016-restricted-settings-platform](changes/CHG-20261016-restricted-settings-platform.md). QA [HANDOFF-20261016-v2510-findings](https://github.com/Dinu-Sri/bookone-qa/blob/bb01b82014a1e3e3ebb611f0100a756bdfcdd7c3/handoffs/HANDOFF-20261016-v2510-findings.md) on v2.5.10 · 81a505c (303 campaign pass; 129 PostgreSQL pass; HTTPS 23/2/1; BUG-0053 invoice GET now passes).
- `getCompanySettingsData` no longer inserts memberships outside tenant context. Profile/tax GET re-enters `withTenantContext` and leaves existing roles unchanged. Platform Admin company listing uses a narrow SECURITY DEFINER catalog; single-company detail/writes pin request-local GUC. Migration 043 hardens lookup `search_path`/ownership without editing historical 042. No BYPASSRLS, no shared global tenant GUC.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.11 · <sha7>` and reruns HTTP-104/110/105 plus unchanged 303/129/26. Continue costing/GRNI/permissions; backup last. BookOne is not customer-ready.

## 2026-10-15 — Restricted DB own invoices (v2.5.10)

- Record: [CHG-20261015-restricted-tenant-guc](changes/CHG-20261015-restricted-tenant-guc.md). QA [HANDOFF-20261015-v259-retest](https://github.com/Dinu-Sri/bookone-qa/blob/ee02c4dd823c9f2f388b2a9dbdd78e7a599594b3/handoffs/HANDOFF-20261015-v259-retest.md) on v2.5.9 · 2e105cd (303 campaign pass; 13/13 owner-DB HTTP; HTTP-102 fail, ten dependents blocked).
- `getTenantInfo` re-enters `withTenantContext` after `requireTenantContext` so RLS `tenants_isolation` can see the own-company row. Invoice detail no longer treats a missing tenant as an unauthenticated 307. Same wrap on cashbook entity-kind reads. No BYPASSRLS, no shared global tenant GUC.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.10 · <sha7>` and reruns HTTP-102 plus blocked restricted-DB cases, keeping owner-DB 13 and RT-061. Continue costing/GRNI/permissions; backup last. BookOne is not customer-ready.

## 2026-10-15 — HTTP permissions, session identity, BS as-of (v2.5.9)

- Record: [CHG-20261015-http-permissions-session](changes/CHG-20261015-http-permissions-session.md). QA [HANDOFF-20261015-real-http-permissions](https://github.com/Dinu-Sri/bookone-qa/blob/main/handoffs/HANDOFF-20261015-real-http-permissions.md) BUG-0049–0053 on v2.5.8 · cf35da1 (HTTP 9/8/9, PostgreSQL 127/2, Viewer settings writes confirmed).
- Balance sheet and trial use cumulative balances through the cutoff; P&L and cash stay period-bounded. Additional companies persist Starter modules and an Owner job. Viewer cannot save company profile or the four settings forms. Legacy Viewer null-job memberships stay Viewer. Credential login looks up identity via a narrow SECURITY DEFINER function, then pins tenant context.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.9 · <sha7>` and reruns RT-061/062 plus HTTP-002/004/008/009/010–013/102/109. Continue costing/GRNI/permissions; backup last. BookOne is not customer-ready.

## 2026-10-15 — Physical browser: BS earnings, receipt print, PO vendor, SO preview (v2.5.8)

- Record: [CHG-20261015-physical-browser-reports-print](changes/CHG-20261015-physical-browser-reports-print.md). QA [HANDOFF-20261015-v257-physical-browser-findings](https://github.com/Dinu-Sri/bookone-qa/blob/main/handoffs/HANDOFF-20261015-v257-physical-browser-findings.md) BUG-0048/0045/0046/0047 on v2.5.7 · 7ffafab (campaign 300/1, RT-060).
- Balance Sheet equity includes unclosed current earnings (journals unchanged). Receipt Print is a client button. First PO can save from "Or type new name" alone. Sales-order preview uses sales-order identity.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.8 · <sha7>` and reruns RT-060, read-only receipt, PO alternative name, SO View. Continue costing/GRNI/permissions; backup last. BookOne is not customer-ready.

## 2026-10-15 — Module-off historical document reads (v2.5.7)

- Record: [CHG-20261015-module-off-historical-read](changes/CHG-20261015-module-off-historical-read.md). QA [HANDOFF-20261015-v256-retest](https://github.com/Dinu-Sri/bookone-qa/blob/main/handoffs/HANDOFF-20261015-v256-retest.md) BUG-0043 / RT-047 on v2.5.6 · d5377d8 (291/292; sole failure historical invoice detail after Sales-off).
- Optional ERP modules are a write ceiling. Owner and other job-authorised readers can open existing invoices, bills, POS, rental and inventory documents after the module is switched off. Writes, Viewer hard-deny, Warehouse no-read, explicit deny, personal/pending, tenant and dimension scope stay in force. Nav still hides disabled suites.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.7 · <sha7>` and reruns RT-045–051 plus the full 292. Continue physical-goods, permissions, and A→empty-B restore in parallel. BookOne is not customer-ready.

## 2026-10-14 — QA batch all-or-nothing, returns, VAT, scope (v2.5.6)

- Record: [CHG-20261014-qa-batch-atomicity-sales-scope](changes/CHG-20261014-qa-batch-atomicity-sales-scope.md). QA STATUS 292 checks (273 passed, 19 failed) on v2.5.5 · 8e1a2b8; BUG-0031–0042 plus omitted files `dataSha256`.
- Payment batches are one transaction; payment keys fingerprint date+account+allocations. Current files packs must present matching `dataSha256` when the restore stored it. Linked returns restore original cost, discount and tax; remaining qty/value are locked. Output VAT follows tax classification; excessive discounts refuse; cash refunds settle the credit on liquid tender. Document detail requires read + shop scope; scope query errors deny.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.6 · <sha7>` and reruns the campaign, then browser workflows and A→empty-B restore. BookOne is not customer-ready.

## 2026-10-14 — QA campaign atomicity, auth, restore pair (v2.5.5)

- Record: [CHG-20261014-qa-campaign-atomicity-auth](changes/CHG-20261014-qa-campaign-atomicity-auth.md). QA [HANDOFF-20261014-full-campaign-findings](https://github.com/Dinu-Sri/bookone-qa/blob/main/handoffs/HANDOFF-20261014-full-campaign-findings.md) BUG-0022–0030 (BUG-0021 already in v2.5.4).
- Concurrent AR payments lock the document and re-read balance. Payment idempotency treats `{ok, paidCount}` as complete and writes failure payloads. Viewer cannot collect/refund hire money or transfer stock. Deposit and transfer writes are one transaction. Files pack compares `dataSha256` when both sides have it. Restore refuses empty journals and posted AR/AP without a transaction.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.5 · <sha7>` and reruns the unified campaign. Restore A→empty-B remains unverified.

## 2026-10-14 — Archive backup owner-only + restore integrity (v2.5.4)

- Record: [CHG-20261014-archive-backup-owner-integrity](changes/CHG-20261014-archive-backup-owner-integrity.md). QA [HANDOFF-20261014-backup-plan](https://github.com/Dinu-Sri/bookone-qa/blob/main/handoffs/HANDOFF-20261014-backup-plan.md) BUG-0021 / S-0764.
- Privileged backup keys are authoritative before RBAC-off full-access. Admin cannot acquire backup via extra Owner, grant, or override. Data restore enforces stock vs layers and posted AR/AP vs 1300/2100. Files pack is not marked complete when objects are invalid. v2.4.0 missing `filesSha256` is exportId-only pairing, not checksum proof.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.4 · <sha7>` and runs restore-integrity then Owner A→empty-B. Restore remains unverified until that journey.

## 2026-10-14 — Form overlay A–Z audit (v2.5.3)

- Record: [CHG-20261014-form-busy-overlay-audit](changes/CHG-20261014-form-busy-overlay-audit.md).
- Removed document `submit` capture (root cause of stuck overlay on filters and raw buttons). Added `withFormPending`. Wrapped remaining client writes. AGENTS.md rule for new forms.
- Next: Docker web image green, Portainer Update Re-pull ON, confirm `v2.5.3 · <sha7>`.

## 2026-10-14 — Stuck “Working… please wait” overlay (v2.5.2)

- Record: [CHG-20261014-form-busy-overlay-stuck](changes/CHG-20261014-form-busy-overlay-stuck.md).
- Client `FormBusyGuard` stayed pending after preventDefault + fetch (backup, login) and after Reverse buttons unmounted. Overlay now clears on completion, navigation, unmount, or 45s. Stuck waits POST `/api/ops/client-timing`.
- Next: Docker web image green, Portainer Update Re-pull ON, confirm `v2.5.2 · <sha7>` and overlay dismisses after backup/reverse/login.

## 2026-10-14 — Backup page NoSuchKey (v2.5.1)

- Record: [CHG-20261014-tenant-archive-backup-nosuchkey](changes/CHG-20261014-tenant-archive-backup-nosuchkey.md). Digest `182952617` on `/company/backup`.
- Missing MinIO archive objects no longer crash the Backup page. List-before-get; status helper fails soft.
- Next: Docker web image green, Portainer Update Re-pull ON, confirm `v2.5.1 · <sha7>`.

## 2026-10-14 — Tenant archive files pack, transformers, reminder (v2.5.0)

- Record: [CHG-20261014-tenant-archive-files](changes/CHG-20261014-tenant-archive-files.md). Spec: [TENANT_BACKUP_ARCHIVE.md](TENANT_BACKUP_ARCHIVE.md) phases 3–5.
- Owner uploads the matching `.bookone-files` pack after data restore. Storage keys rewrite tenant prefix only. Transactions show Missing attachment when the object is gone. Backup page reminds after 30 days. `schemaVersion` transformers are identity at v1 with golden unit tests.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.5.0 · <sha7>`.

## 2026-10-13 — Tenant archive restore + Control Room nav (v2.4.0)

- Record: [CHG-20261013-tenant-archive-restore](changes/CHG-20261013-tenant-archive-restore.md). Spec: [TENANT_BACKUP_ARCHIVE.md](TENANT_BACKUP_ARCHIVE.md) phase 2.
- Owner restores a `.bookone-data` file into an operationally empty company. Extra users skipped; journals must balance; failed restore rolls back. Control Room children show for platform super_admin.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.4.0 · <sha7>`.

## 2026-10-13 — Tenant archive export (v2.3.0)

- Record: [CHG-20261013-tenant-archive-export](changes/CHG-20261013-tenant-archive-export.md). Spec: [TENANT_BACKUP_ARCHIVE.md](TENANT_BACKUP_ARCHIVE.md) phase 1.
- Owner downloads paired encrypted `.bookone-data` / `.bookone-files` from Company → Backup. Restore stays disabled. Empty-check helper is in place for phase 2.
- Next: Docker web image green, Portainer Update Re-pull ON, QA pins `v2.3.0 · <sha7>` and adds export scenarios.

## 2026-10-13 — Physical SKU, posting atomicity, bill approve (v2.2.5)

- Record: [CHG-20261013-physical-sku-atomicity-approval](changes/CHG-20261013-physical-sku-atomicity-approval.md). QA [HANDOFF-20261013-physical-findings](https://github.com/Dinu-Sri/bookone-qa/blob/main/handoffs/HANDOFF-20261013-physical-findings.md) BUG-0018/0019/0020.
- Non-null product ids must belong to the current tenant. Failed GL posts roll back transaction/journal/stock/party. Viewer cannot approve or reject pending bills.
- Next: Docker web image green, Portainer Update Re-pull ON, QA reruns 60 source / 49 runtime on `v2.2.5 · <sha7>`.

## 2026-10-13 — Reserved Drizzle client (v2.2.4)

- Record: [CHG-20261013-reserved-drizzle](changes/CHG-20261013-reserved-drizzle.md).
- v2.2.3 reserved a postgres.js connection for tenant GUC, then passed it to `drizzle()`. That client has no `options`, so `client.options.parsers` threw. Access load failed closed and module screens disappeared.
- `adaptReservedForDrizzle` attaches pool `options` plus reserved `begin`/`savepoint`. Init-db “already exists, skipping” notices are unchanged.
- Next: Docker web image green, Portainer Update Re-pull ON, confirm `v2.2.4 · <sha7>` and module children on login.

## 2026-10-13 — Reports, dates, receipt, RLS, reversal (v2.2.3)

- Record: [CHG-20261013-runtime-reports-dates](changes/CHG-20261013-runtime-reports-dates.md). QA [HANDOFF-20261013-v2-2-2-followup](https://github.com/Dinu-Sri/bookone-qa/blob/main/handoffs/HANDOFF-20261013-v2-2-2-followup.md).
- Named-month bank dates reject `30 Feb 2026`. Reports income uses statement signs so invoice 600 − credit 100 = 500. Receipt signing requires current-tenant key. `withTenantContext` pins one connection. Concurrent reversal locks the original plus unique index.
- Next: Docker web image green, Portainer Update Re-pull ON, QA retests F-010, B-104, F-008, RT-002/004/006 on `v2.2.3 · <sha7>`.

## 2026-10-13 — Payment allocation, tender, bank dates (v2.2.2)

- Record: [CHG-20261013-allocation-tender-date](changes/CHG-20261013-allocation-tender-date.md). QA [HANDOFF-20261013-v2-2-1-findings](https://github.com/Dinu-Sri/bookone-qa/blob/main/handoffs/HANDOFF-20261013-v2-2-1-findings.md) BUG-0010 / B-007, BUG-0011 / B-011, BUG-0012 / F-004.
- `allocateDocumentPayment` requires sales/purchase payments.write, dimension scope, and a posted tenant document. Viewer is denied with no persisted rows.
- Payment tender must be an active owned cash/bank/card liquid account (`1000` / `11xx` / `12xx`). Revenue 4000 is denied atomically. Custom banks remain valid.
- `parseStatementDate` requires real calendar dates. Impossible ISO and slash dates return empty iso; leap years stay correct.
- Next: Docker web image green, Portainer Update Re-pull ON, QA retests B-007, B-011, F-004 on `v2.2.2 · <sha7>`.

## 2026-10-13 — Quality errors + GHCR release gate (v2.2.1)

- Record: [CHG-20261013-quality-release-gate](changes/CHG-20261013-quality-release-gate.md). QA [HANDOFF-20261013-v2-2-0-next](https://github.com/Dinu-Sri/bookone-qa/blob/main/handoffs/HANDOFF-20261013-v2-2-0-next.md) BUG-0008 / A-014.
- Fixed turbo TypeScript errors that failed Production Check Lint. Docker web image now `needs` a same-workflow job that runs unmasked `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`. Manual `workflow_dispatch` cannot skip that job. Failed/cancelled/skipped/missing/timed-out quality blocks GHCR.
- Next: Docker web image green, Portainer Update Re-pull ON, QA retests A-014 on `v2.2.1 · <sha7>`.

## 2026-10-13 — QA finance defects + sidebar identity (v2.2.0)

- Record: [CHG-20261013-finance-qa-and-sidebar](changes/CHG-20261013-finance-qa-and-sidebar.md). QA PR #5 handoff BUG-0005/0006/0007/0008/0009.
- Viewer cannot reverse journals. Cash flow uses signed 1000/1100/1200 lines. Open AR/AP counts posted documents only. Reports use the resolved period label. Production Check failures block GHCR publish.
- Sidebar: centered version, logo → `/dashboard`, first name + job above the stamp.
- Next: Docker web image green, Portainer Update Re-pull ON, QA quotes `v2.2.0 · <sha7>`.

## 2026-10-13 — On-screen version stamp (v2.1.0)

- Record: [CHG-20261013-on-screen-version](changes/CHG-20261013-on-screen-version.md). Contract: [VERSIONING.md](VERSIONING.md).
- Sidebar bottom-left shows `vMAJOR.MINOR.PATCH · sha`. Agents must bump `VERSION` before every product commit (`pnpm version:bump`).
- Next: Portainer Re-pull ON; confirm the stamp is not `dev`.

## 2026-10-13 — Viewer hard deny after QA PR #5

- Record: [CHG-20261013-viewer-hard-deny](changes/CHG-20261013-viewer-hard-deny.md). QA [PR #5](https://github.com/Dinu-Sri/bookone-qa/pull/5) still created customers and drafts `INV-20261012-0002` / `0003` as Viewer.
- Primary Viewer cannot write even with extra-job grants or allow-overrides. Login/sidebar show `build <sha>`.
- Next: wait for Docker web image, Portainer Update Re-pull ON, confirm the SHA on `/login`, then QA retest.

## 2026-10-12 — Viewer write denial (BUG-0003 / BUG-0004)

- Record: [CHG-20261012-viewer-write-denial](changes/CHG-20261012-viewer-write-denial.md). QA [PR #4](https://github.com/Dinu-Sri/bookone-qa/pull/4).
- Viewer cannot create/archive customers or save invoice drafts. Party actions assert write; invoice UI requires `accessByLabel === 'write'`; missing access is none, not write.
- Next: wait for Docker web image, Portainer Update Re-pull ON, QA retest Viewer customer + invoice Save draft.

## 2026-10-12 — GHCR so VPS only pulls

- Record: [CHG-20261012-ghcr-web-image](changes/CHG-20261012-ghcr-web-image.md).
- Action **Docker web image** logs into GHCR and pushes `ghcr.io/dinu-sri/bookone-web:latest` plus `sha-<short>`.
- Staging and prod `web` use that image with `pull_policy: always` and no `build:`.
- Next: wait for the Action green, then Portainer Update Re-pull ON. If 401, make the package Public or add a GHCR PAT.

## 2026-10-12 — QA BUG-0001 and BUG-0002

- Record: [CHG-20261012-qa-bugs-0001-0002](changes/CHG-20261012-qa-bugs-0001-0002.md).
- Simple Entry new cash sale defaults to Sales 4000 (no 4300 fallback when description has no “sale”).
- Viewer invoice Save draft redirects to the list with a permission toast instead of throwing; New invoice hidden; `/new` shows a readable denial.
- Next: rebuild staging web; QA re-runs BUG-0001 and BUG-0002.

## 2026-10-12 — Tenant portable archive (design freeze)

- Record: [CHG-20261012-tenant-backup-archive](changes/CHG-20261012-tenant-backup-archive.md). Spec: [TENANT_BACKUP_ARCHIVE.md](TENANT_BACKUP_ARCHIVE.md).
- Owner backup = two encrypted files (data = books including invoices; files = S3 blobs). Restore only into an operationally empty new tenant. Signup CoA/jobs are seed and get replaced.
- Code not started. Next: phase 1 export when owner asks to build. Operator DR (pg_dump + MinIO off-site) stays separate.

## 2026-10-12 — Remove test ops; PLATFORM_ADMIN_EMAIL for Control Room

- Record: [CHG-20261012-remove-test-ops](changes/CHG-20261012-remove-test-ops.md).
- Deleted Control Room health-check runner (`health-check.ts`, panel, `rental-health.ts`); page is an empty placeholder.
- Deleted Control Room Audit page/nav; tenant `auditLog` writes remain.
- Deleted company reset actions/buttons, `api/platform/seed-rental-demo`, `cleanup-companies`, `platform-cleanup`, `scripts/seed-demo-*`, `generate-demo-product-images.ts`, `db:seed-products`.
- Deleted leftover docs: `E2E_*.md`, `REMOVE_INBUILT_E2E.md`, `PRODUCTION_SMOKE_TEST.md`.
- `PLATFORM_ADMIN_EMAIL` (compose + `.env.example`) promotes listed emails to `super_admin` on signup and login.
- Kept: schema/migration 019, `/ops/logs`, CoA/job seed on signup, package unit tests. No DROP TABLE.
- Next: owner sets `PLATFORM_ADMIN_EMAIL` in Portainer, Update with Re-pull OFF, log out and in.

## 2026-10-12 — Fresh staging stack (wiped images/volumes)

- Owner wiped Portainer images/volumes; data loss accepted. GitHub Action Docker web image #1 succeeded (2m 22s).
- Staging compose compiles web again; MinIO is `chainguard/minio:latest` (Docker Hub no longer has `minio/minio`). First Update uses Re-pull ON.

## 2026-10-12 — Staging web compile re-enabled

- Infra recovered; site was on `bookone_stage-web:latest` (24 Sep). Owner asked to move to current `master`.
- Staging `web` has `build:` again, still tagged `bookone_stage-web:latest`. Dockerfile: Debian, `pnpm@9`, `pnpm install --ignore-scripts` (no frozen-lockfile). Update with Re-pull OFF.

## 2026-10-12 — Staging: infra can start without a web image

- Portainer error `No such image: bookone-web:latest`. Web is now compose profile `erp` so Update can start postgres/redis/minio/traefik/cloudflared without it.
- After infra is up, set `WEB_IMAGE` from Portainer Images and `COMPOSE_PROFILES=erp`.

## 2026-10-12 — Staging compose: stop compiling web on Portainer Update

- Stack uses `docker/docker-compose.staging.yml`. Any `build:` failure removes the whole stack.
- Staging `web` now uses local image `${WEB_IMAGE:-bookone-web}` with `pull_policy: never` (no Dockerfile compile). Infra images `pull_policy: missing`; MinIO stays `never`.
- If web container is missing after Update, set Portainer env `WEB_IMAGE` to the name shown under Images (often `bookone-web` or `bookone-staging-web`).

## 2026-10-12 — Portainer frozen-lockfile: Debian image (second hotfix)

- Owner did the usual Portainer pull after Production Check went green. That workflow never builds the web image (GHCR publish was reverted). Alpine `pnpm install --frozen-lockfile --ignore-scripts` still failed.
- `Dockerfile.web` now uses `node:22-bookworm-slim`, `npm install -g pnpm@9.0.0`, and copies `apps/` + `packages/` like CI. Rebuild **web only**.

## 2026-10-12 — Portainer frozen-lockfile after Wave 1b merge

- `master` merge `2bbc334` made Portainer rebuild the web deps layer. Install failed at `pnpm install --frozen-lockfile --ignore-scripts`.
- Fix: pin pnpm 9.0.0 in `Dockerfile.web`; copy `apps/docs` and `apps/workers` manifests; replace `apps/*` workspace glob with explicit packages; add `.npmrc` supported architectures for Alpine musl.
- Local: frozen-lockfile still up to date (10 projects). Docker CLI not on this machine. Owner should pull/redeploy **web only**.

## 2026-10-12 — Wave 1b: remove inbuilt E2E from BookOne

- Branch `chore/remove-inbuilt-e2e`. Deleted `apps/e2e-runner/`, `/e2e` page, `/api/e2e/**`, e2e Docker service/image, product `E2E_*` env, catalog export scripts, root `test:e2e` / `agent:browse`.
- Middleware no longer treats `/e2e` or `/api/e2e` as public. Docs E2E_* are stubs pointing at https://github.com/Dinu-Sri/bookone-qa.
- Kept Health Check, company reset, seeds, migrations, MinIO, `/ops/logs`, package unit tests.
- Checks: accounting 60 passed; statement-import 26 passed / 4 skipped; lockfile dropped e2e-runner. Typecheck still has pre-existing errors. Docker CLI unavailable here. Denial tests not run (not on `master`).
- Do not merge to `master` until reviewed. Operator: stop `bookone-staging-e2e` and `bookone-e2e.clossyan.com`.

## 2026-10-12 — Wave 1a: QA denial tests + agent-browse port

- bookone-qa branch `qa/chg-20261012-e2e-denial` at `0ed11956634f4bb6117807ad8c1aebe18a357777`. Record: [CHG-20261012-remove-inbuilt-e2e](changes/CHG-20261012-remove-inbuilt-e2e.md).
- S-0031 / S-0032 / S-0033 / S-0578 assert `/e2e` and `/api/e2e` are gone. IDs preserved (747, last S-0760). `pnpm agent:browse` ported. HTTP runner unpublished.
- QA: unit 94 passed / 4 skipped; discovery 770 tests in 29 files; catalog 747/747. Browser denial not executed (staging still hosts the console).
- Next: Wave 1b product delete on `chore/remove-inbuilt-e2e`. Do not merge to `master` until that lands and denial tests run against the cleaned candidate.

## 2026-10-12 — Wave 0: prove preservation before removing inbuilt E2E

- Branch `chore/remove-inbuilt-e2e` from `bdff296`. Change record: [CHG-20261012-remove-inbuilt-e2e](changes/CHG-20261012-remove-inbuilt-e2e.md).
- QA HEAD `b9e13bc`; product pin still `d35ed92`. Inventory 84 imported / 14 source-reference-only. All inventoried files still exist. Catalog IDs match (747, last S-0760).
- Classified leftover files: port `agent-browse` + scenarios to QA; retire HTTP server/console/Docker/ui-audit scripts.
- QA unit against pinned checkout: 94 passed, 4 skipped. Browser discovery: 771 tests in 29 files (not executed). Product vitest: 60 + 26 passed, 4 skipped.
- No runtime deletion. Next: Wave 1a denial tests in bookone-qa, then Wave 1b product delete. Do not merge to `master` until 1a exists.

## 2026-10-11 — External QA handover

Canonical public QA project: https://github.com/Dinu-Sri/bookone-qa. All development agents must follow [QA_CHANGE_CONTRACT.md](QA_CHANGE_CONTRACT.md) and maintain [change records](changes/README.md). The owner requested removal of inbuilt testing through [REMOVE_INBUILT_E2E.md](REMOVE_INBUILT_E2E.md); no runtime removal is performed by this documentation update. See [CHG-20261011-external-qa-handover](changes/CHG-20261011-external-qa-handover.md). Older embedded-runner instructions are superseded by the new contract. Staging test data is owner-authorized; production is outside QA access.

---

# BookOne v2 — Task Log

> Track major tasks, decisions, and progress. Update as work progresses.

---

## 2026-09-12 — Print studio polish, QR, discounts, edit lock

- Browser print uses an iframe so the page is not blank. Sheet is a cleaner letterhead; TIN only on tax invoices.
- Document style: QR to public `/i/{token}`, type scale (minor/major second, thirds, fourth, golden), more fonts.
- Quote/invoice lines: % or LKR discount. Document-level % or LKR discount.
- List: printer icon next to view; Print removed from Actions; Edit added for invoices (lock after N days in Sales settings, 0 = unlimited).

## 2026-09-12 — Print preview popup + live styles

- Print opens an on-page A4 preview (Print / Close). No extra navigation.
- Styles apply if they are **active**; first save now defaults to Make active. Default snapshot is not frozen, so logo/bank/footer show after you activate.
- Logo URL is resolved at print time (signed S3 URLs do not expire on the copy).

## 2026-09-12 — Document styles (print themes)

- Company → **Document styles**: logo, accent colour, columns, TIN/phone/email/bank, footer. One **active** style per document kind (quote / invoice / tax invoice / receipt) and optional brand.
- Saving increments **version**. First print of a document **snapshots** the style so old invoices do not change.
- Tax invoice always prints TIN, tax invoice no., VAT, amount in words.
- Quotes, invoices, and payment receipts share one print engine.
- Migration `035_document_styles.sql`. E2E S-0742, S-0743.

## 2026-09-12 — Purchase line lot cost (not sell price)

- Purchase / GRN / import / cash purchase lines use **Lot cost** (this carton’s buy price). Adding a catalog SKU fills last cost, not sell price. Hint shows last cost and sell price so they are not mixed.
- Sales quotes/invoices still use Unit price = sell price.
- E2E S-0741.

## 2026-09-12 — FIFO cost lots (keep last + average)

- Company → Inventory Settings costing: **Last cost**, **Weighted average**, **FIFO lots**.
- FIFO: each purchase/GRN/opening is a carton at its price. Sales, POS, and purchase returns take the **oldest carton first**. Example: 10 @ 500 then 20 @ 450 → first 10 sold COGS 500, then 450.
- Lots apply to **physical** (and rental fleet qty moves). Digital and service have no lots.
- Last/average still update product cost as before; lots are still maintained so you can switch to FIFO later. Switching to FIFO seeds remaining on-hand as lots at current cost.
- Product edit Stock tab lists open lots. Migration `034_cost_layers.sql`.
- E2E S-0740.

## 2026-09-11 — Product brand and stock location

- Product **Brand** on Identity (All brands = shared). Category brand only prefills if empty.
- Physical/rental **Opening location** on Stock. Required when opening qty > 0 and locations exist. Edit shows stock by location and can move unassigned stock.
- Product list columns Brand and Location. Shop-scoped users only see in-scope brands/locations.
- Existing products stay All brands / Unassigned. Migration `033_product_brand.sql`.
- E2E S-0738, S-0739.

## 2026-09-11 — Finish Team users: password reset, restore, URL deny, cashier E2E

- Team person **Set password** (tell them; no email).
- **Restore** a removed person (Remove no longer voids the row). Last owner cannot be removed.
- Typed URLs the job cannot read redirect to their first allowed screen (`?denied=1`). Cashier home is POS, not Simple Entry.
- E2E S-0717, S-0720, S-0730, S-0736, S-0737.

## 2026-09-11 — Add team person with password (no email)

- Company → Team **Add person**: name, email, password, job. Creates a login immediately. Tell them the email and password; they sign in at `/login`.
- Invite link remains as a second option if they should pick their own password.
- E2E S-0735.

## 2026-09-11 — Team shop scope (brand / location)

- Person page **Shops they can use**: tick locations and brands; blank = every shop. Owner/Admin always see all shops.
- Lists (sales/purchase docs, stock levels, POS registers, transactions) hide other shops. Writes (invoices, simple entry, POS shift, stock moves) blocked outside assigned shops.
- POS brand still comes from register location → location.brandId.
- Migration `032_membership_scope.sql`. E2E S-0734.

## 2026-09-11 — Team groups, SoD, access history, person extras

- Company → **Groups**: name + a non-Owner/Admin extra job + members. Removing a person (or the group) clears that extra job.
- Person page `/company/team/[userId]`: job, **Also help with** (one extra), live screen preview, Allow/Block exceptions, SoD banner when a customized/extra job can both book and pay supplier bills.
- Team **Access history** from `audit_log`. Seat count uses plan (starter 5 / growth 15 / pro 50; sole lite 2 / full 5). Invite job list omits Owner.
- E2E S-0731…S-0733.

## 2026-09-11 — Tenant Team RBAC (jobs, invites, enforcement)

- Company → **Team** / **Jobs**: invite people, assign a job, edit job matrix (No access / View only / Can edit).
- Permission catalog `module.screen.action` in `@bookone/auth`; templates Owner, Admin, Accountant, Sales, Purchasing, Warehouse, Cashier, Viewer.
- Nav hides screens the job cannot read; View only badge; server `assertPermission` on invoices, payments, simple entry, inventory module writes, create company.
- Invites: `/invite/[token]` → sign in → `/invite/complete` joins the company (does not create a second workspace). Copyable invite link.
- Migration `031_tenant_rbac.sql`. Workspace switch writes `active_tenant_id`.
- E2E S-0713, S-0714.

---

## 2026-09-10 — Category tree, brand/location scope, footer align

- Category **Add / Delete / Save** buttons right-aligned (same footer as locations).
- Parent / child categories (two levels, WordPress-style). Child rows indent on the list.
- Optional **brand** and **location** on a category for later inventory reports and website sync. Blank = all shops.
- Products store `category_id` plus the display name POS already uses.
- Migration `030_product_category_tree.sql`. E2E S-0712.

---

## 2026-09-10 — Product units, categories, rich descriptions

- Product form **Sold as** dropdown uses plain labels (Each, Box, Pack, Kilogram…) instead of `ea`.
- Product **categories** master (`inventory_product_categories`) with `/inventory/categories` screen. Create from the product form via popup; delete blocked if products still use the name.
- **Short description** + **long description** rich-text (HTML, WordPress-ready). Compact on the Identity tab; **Edit in popup** for more space.
- Additive migration `029_product_categories_descriptions.sql`.
- E2E: S-0708…S-0711.

---

## 2026-09-10 — Location delete with in-use guard

- Company → Locations now has **Delete** on each saved location.
- Soft-void only (`voided_at` + inactive). Never hard-delete.
- Server re-checks before void: commercial docs, simple-entry transactions, journal entries/lines, stock on hand, stock movements, stock transfer/adjustment docs, POS registers, hire booking lines.
- If anything is linked, UI shows **Cannot delete** with the reasons. Unused locations can be removed after confirm.
- E2E: S-0706 (unused delete) · S-0707 (in-use blocked).

---

## 2026-09-05 — Garden kit live + serials v2 + calendar span (grid)

- Sample kit **GARDEN-SET** on SL TAX SOLUTION: 80 chairs + 10 tables + 1 tent, hire rate 35,000.
- Timeline bars use CSS grid columns so a 12–13 hire covers both days.
- Serials v2: `tracks_serials` + `rental_serials`. Dispatch auto-assigns; return sets available / repair / retired.

## 2026-09-05 — Hire kits + calendar bar span fix

- Timeline bars now span the full hire-from → hire-to (overlay, not grid items).
- Hire **kits**: `rental_kit_components`. Product → Kit tab. Quote/invoice add explodes into component fleet lines.

## 2026-09-05 — Hire calendar timeline (pastel bars)

- Default **Timeline** view: one row per hire SKU, days across, pastel bars spanning hire-from → hire-to.
- Same job keeps the same pastel on every SKU. Overlapping jobs on one SKU stack into lanes. Overdue = peach.
- Month view uses stacked chips; List keeps the table with a colour swatch. Toggle Timeline / Month / List.

## 2026-09-05 — Rental Phase 6 + agent-browse contract

- **AGENTS.md** records `pnpm agent:browse`: when to use, flags, JSON steps, credentials, artifacts, production vs local, no-mutate rule. Copilot instructions point at the same contract.
- **Wash / repair:** return good → warehouse or wash; dirty → wash; **Mark ready** back to warehouse. Stock levels Wash filter.
- **Health Check** full suite step `rental_hire` (4400, no COGS, dispatch → wash → warehouse).
- **Docs** `/docs/inventory/rental`. E2E S-0699…S-0703 + bucket `rental`.

## 2026-09-05 — Agent browser (login + click like a person)

- `pnpm agent:browse` runs Playwright Chromium on this machine, logs in from `.local/debug-accounts.json`, and writes screenshots + text snapshots to `.local/agent-browse/<run>/`.
- Use this for UI verification (hire dispatch, invoices, settings) instead of curl. Session is reused so `/login` is not hammered.

## 2026-09-04 — Hire invoice timing, extension, return photos

- **Invoice timing:** `rental_events.invoice_timing` (`on_confirm` / `on_dispatch` / `after_return` / `manual`). Sales invoices and POS sales with hire lines are blocked until the configured stage unless a manager ticks timing override. Quotes/orders store the timing without the gate.
- **Hire extension:** On-rent / invoice hire panel can push `hire_to` forward, re-checks overlap (excluding this document), pads turnaround, optional extra 4400 invoice.
- **Return photos:** `rental_return_photos` + inspection WebP (fit inside 1600, no crop). Attached on return; thumbnails on the job line.
- Migration: `packages/db/migrations/026_rental_timing_photos.sql`

---

## 2026-07-22 — E2E full-catalog deep automation (Phase 0 + auth)

### Decisions
- **Goal:** automate all 698 catalog scenarios with deep asserts (not shell-only), phased P0→P1→P2/P3
- **Run model:** `/e2e` with target URL + credentials only — **no staging/host gates** (gates removed 2026-07-22)

### ✅ Completed (Phase 0 foundation + Phase 1)
- Helpers: `catalog.ts`, `staging.ts`, `settings.ts`
- Coverage generator: `scripts/generate-coverage.mjs` → `docs/E2E_COVERAGE.md`
- `tests/14-route-smoke-ids.spec.ts` — §18 route smoke IDs (gated)
- `tests/01-auth.spec.ts` — **S-0001…S-0020**
- `tests/03-shell-routes.spec.ts` — **S-0034…S-0049**
- `tests/04-company-masters.spec.ts` — **S-0050…S-0079**
- `tests/12-settings-save.spec.ts` — **S-0694…S-0698**
- Docs: catalog status, automation guide; `.env.example` E2E vars

### ✅ Phase 2 (sales / purchase / stock P0)
- Helpers: `lifecycle.ts` (create/convert/pay/delete), `balances.ts` (stock on-hand, aging, journal)
- `05-parties-products.spec.ts` — §6 product/stock P0 IDs (S-0107…)
- `06-sales-journey.spec.ts` — §8 sales P0 (S-0179… payments, returns, convert)
- `07-purchase-inventory.spec.ts` — §9 purchase P0 (S-0245… GRN/bill/pay)

### ✅ Phase 3 (accounting / POS / validation / day / platform)
- `simpleEntry` modes in `documents.ts` (money in/out/transfer)
- `08-accounting` §11 P0 · `09-pos` §10 P0 · `10-edges-security` §15 P0
- `11-integrity` §19 P0 · `13-validation-catalog` §17 (30 IDs)
- `15-business-day` §12 P0 journeys · `17-platform` §14+§22 (gated)

### ✅ Phase 4–5 (P1 matrices + P2/P3 + stress)
- Catalog-driven packs: parties §7, settings matrix §5 (full-suite), mid-op §13
- Matrices: qty/price §23, numeric §16, reports×period §26, payment §24, status §25
- Public §2 IDs, UI/UX §20, stress §21 (gated), domain remainder §6/8/9/10/11/12/15/19
- Final sweep `27-catalog-sweep.spec.ts` (full-suite, coverage-driven stragglers)
- Helpers: `catalog-run.ts`, `loadScenariosBySectionAndPriorities`, `loadMissingScenariosFromCoverage`

### ✅ E2E governance (current vs next level)
- `docs/E2E_GOVERNANCE.md` — process for feature → catalog → tests/backlog → level bump
- `apps/e2e-runner/src/catalog/level.json` — E2E system level **1.0.0**
- `apps/e2e-runner/src/catalog/backlog.json` — next-level depth upgrades
- Scripts: `export-catalog`, `coverage`, `level`, `level:bump`, `sync`

### ✅ Multi-service Docker (web / docs / e2e)
- Slim `Dockerfile.web` (no Chromium)
- `Dockerfile.docs` + `apps/docs` static site
- `Dockerfile.e2e` standalone Playwright
- `docker-compose.staging.yml` (3 app services) + updated `docker-compose.prod.yml` (web+docs)
- Ops guide: `docs/PORTAINER_MULTI_SERVICE.md`

### 🔜 Next
- [ ] Portainer: switch compose path + set WEB_HOST/DOCS_HOST/E2E_HOST + Cloudflare hostnames
- [ ] Run E2E via `e2e.bookone.clossyan.com`
- [ ] Work backlog BL-0001/BL-0002 → E2E level 1.1.0

---

## 2026-06-14 — Project Initialization & Scaffold

### ✅ Completed
- Full analysis of v1.x PHP codebase (BookOne v1.4.0)
- Architecture plan document (`docs/ARCHITECTURE_PLAN.md`)
- Accounting engine design document (`docs/ACCOUNTING_ENGINE_DESIGN.md`)
- Multi-tenancy strategy decided: Shared PostgreSQL + RLS
- Technology stack finalized: Next.js 15, TypeScript, Drizzle, shadcn/ui, Docker/Portainer
- Module system design for future ERP expansion (Inventory, Tax, POS, CRM, HR, Costing, Websites)
- Old v1.x PHP files archived to `old-project/`
- AGENTS.md created — canonical AI agent instructions for all AI assistants
- `.github/copilot-instructions.md` synced from AGENTS.md
- `.github/workflows/production-check.yml` created — CI with lint, build, test, security scan, Docker build
- `.env.example` created with all 25+ environment variables documented
- Docker configs created: `docker-compose.yml` (local dev), `docker-compose.prod.yml` (production with Traefik + Cloudflared)
- `Dockerfile.web` (multi-stage Next.js) and `Dockerfile.worker` (BullMQ) created
- `docs/PORTAINER_SETUP.md` — Complete Portainer stack setup guide with all env vars
- `docs/DEPLOYMENT_WORKFLOW.md` — Updated for Portainer GitOps (direct from GitHub repo)
- `docs/PRODUCTION_RULES.md` — 10 unbreakable rules
- `docs/KNOWN_ERRORS.md` — Error reference with fixes
- `ai/AI_CONTEXT.generated.md` — Auto-generated context for AI agents
- `ai/start-session.prompt.md` — Reusable prompt for new AI sessions
- Monorepo structure scaffolded: `apps/web/`, `packages/{db,accounting,auth,ui,modules}`
- Package workspace stubs created (package.json for each)
- Favicon and logo preserved from v1.x
- Pushed to GitHub: `https://github.com/Dinu-Sri/BookOne` (master branch)
- Deployment approach finalized: Portainer pulls directly from GitHub repo, builds Docker images, Cloudflare Tunnel resolves domain

### 🔜 Next Steps
- [ ] Install pnpm + dependencies locally: `pnpm install`
- [ ] Set up Docker Compose locally: `docker compose -f docker/docker-compose.yml up -d`
- [ ] Initialize Next.js app in `apps/web/`
- [ ] Create Drizzle schema for core tables (tenants, users, chart_of_accounts, journal_entries, transactions)
- [ ] Implement Auth.js v5 with tenant-aware sessions
- [ ] Port journal generation logic from `old-project/includes/accounting.php` → `packages/accounting/src/journal-engine.ts`
- [ ] Build simple transaction entry UI (shadcn/ui table + modal)
- [ ] Set up VPS + Portainer + Cloudflare Tunnel
- [ ] Deploy initial version to `bookone.clossyan.com`

### 📝 Decisions Made
- **URL structure:** `bookone.clossyan.com` (not subdomain per tenant)
- **Auth:** Email/password initially, add Google SSO in v2.1
- **Payments:** Stripe for international, PayHere for Sri Lanka (future)
- **File storage:** MinIO (S3-compatible, self-hosted on VPS)
- **Deployment:** Portainer GitOps — pulls directly from GitHub, no container registry needed
- **Branch:** `master` (existing convention from v1.x)

---

## 2026-06-20 - Period Filtering & Suite Sidebar

### Completed
- Wired the accounting period selector into Dashboard, Transactions, Journal, Reports, and Reconciliation using `?period=YYYY-MM` plus `?period=all`.
- Added a reusable `PeriodSelector` client component and shared server-side period option resolver.
- Updated account balance aggregation so period reports only count journal lines whose parent journal entry is in scope.
- Reworked the left sidebar into one-open-at-a-time suite groups for Accounting, Tax, Inventory, POS, and HR. Future suite items are visible but marked as coming soon.
- Verified `tsc --noEmit -p apps/web/tsconfig.json`, `git diff --check`, and `next build`.

### Next Steps
- [ ] Build the bank reconciliation CSV upload and matching wizard.
- [ ] Add live production smoke-test notes after deployment to `bookone.clossyan.com`.

---

## 2026-06-20 - Reconciliation Preview & UI Polish

### Completed
- Removed "Suite" and "Workspace" wording from the expandable sidebar group labels.
- Kept the accounting period selector only in the sticky header; Simple Entry now shows today's date instead.
- Replaced text-based dropdown chevrons with lucide chevron icons for a cleaner modern style.
- Replaced the Journal raw `ANY(...)` lookup with Drizzle `inArray()` to avoid UUID-array runtime errors.
- Added the first bank reconciliation CSV preview: upload a CSV, parse date/description/amount columns, and preview matched versus review-needed statement rows.

### Next Steps
- [ ] Persist reconciliation imports and match decisions in the database.
- [ ] Add manual match/ignore controls for unmatched statement lines.

---

## 2026-06-20 - Dashboard & Picker Cleanup

### Completed
- Replaced the native accounting period select with a custom popover picker.
- Removed the Ready card from the left sidebar.
- Added a clickable mini calendar for the Simple Entry header date.
- Simplified Dashboard to working business metrics only: net position, net cash flow, cash available, money in/out, receivables/payables, and posting health.
- Added manual Reconcile / Unmatched actions in the CSV reconciliation preview.
- Added `docs/PRODUCTION_SMOKE_TEST.md` and linked it from the deployment workflow.

### Next Steps
- [ ] Replace remaining Simple Entry native form selects with custom app-styled pickers.
- [ ] Persist reconciliation imports, manual statuses, and period close locks.

---

## 2026-06-20 - Reconciliation Persistence & Period Close

### Completed
- Added tenant-scoped bank statement import, bank statement line, and period lock tables with RLS policies.
- Persisted CSV reconciliation imports and manual Reconciled / Unmatched decisions.
- Added period close controls on Reconciliation and blocked direct Simple Entry posting into locked months.
- Added reversing entries from Transactions; reversals post the opposite journal into the current open period and audit the action.
- Added transaction review filters for search, party, account, low confidence, missing receipts, and unreconciled items.
- Added receipt viewer links using private R2 presigned URLs.
- Updated the production smoke test checklist for reconciliation, period close, reversal, filters, and receipts.

### Next Steps
- [ ] Run live Portainer smoke test after GitHub Actions completes and the stack redeploys.
- [ ] Decide the next ERP module foundation: inventory, tax, POS, or HR.

---

## 2026-06-20 - AR/AP Documents & Reports v1

### Completed
- Added tenant-scoped `business_documents` and `business_document_lines` tables with RLS policies.
- Added reusable customer/vendor party actions and a Parties screen.
- Added Invoices/Bills screen for creating customer invoices and vendor bills.
- Document creation now posts journals to AR/AP plus revenue/expense accounts.
- Added payment allocation against open documents using `settlement_allocations`.
- Added Reports v1 views: Profit & Loss, Balance Sheet, Cash Flow, General Ledger, and Trial Balance.
- Added Accounting sidebar links for Parties and Invoices/Bills.

### Next Steps
- [ ] Add line-item editing and multiple lines per invoice/bill.
- [ ] Add document detail pages, print/PDF, and email/share workflow.
- [ ] Add AR/AP aging reports after payment allocation is validated in production.

---

## 2026-06-21 - Journal Audit & Test Reset

### Completed
- Redesigned Journal into an audit console with integrity metrics, ledger balance checks, and expandable journal rows.
- Added a formal Reports tab structure so Profit & Loss, Balance Sheet, Cash Flow, General Ledger, and Trial Balance are reviewed one at a time.
- Fixed the bank reconciliation CSV upload button by replacing the nested label/button behavior with an explicit file input trigger.
- Added a temporary header Reset data control for admin test cycles. It clears current-tenant operational data and tenant receipt files while preserving tenant, users, and chart of accounts.

### Next Steps
- [ ] Validate reset and journal audit on live Portainer deploy before using it with real data.
- [ ] Add immediate locked-period warning on date selection in Simple Entry and document/payment forms.

---

## 2026-06-21 - Company Settings Foundation

### Completed
- Added tenant-scoped company profile, tax profile, financial year, brand, location, and tenant membership tables.
- Added RLS policy migration for the new company setup tables.
- Rebuilt Settings into a business setup console for legal profile, tax IDs, document prefixes, financial years, brands, locations, and accessible companies.
- Added additional-company creation with owner membership, tax defaults, seeded chart of accounts, and audit logging.
- Added company switching foundation by updating the user's active tenant and redirecting back through login so the tenant session refreshes.

### Next Steps
- [ ] Add onboarding flow that guides first-time users through company profile, tax profile, financial year, and first location.
- [ ] Add role-managed team invitations on top of tenant memberships.
- [ ] Add edit/archive controls for financial years, brands, and locations after the create/list flow is validated in production.

---

## 2026-06-21 - Better Auth, Company Module, and Dimensions

### Completed
- Replaced the NextAuth route/config with Better Auth tables, API route, email/password login, Google login wiring, email verification, and password reset email support through Resend.
- Added a single-page Sign In / Sign Up screen using BookOne styling and the requested tabbed layout.
- Added a reset-password landing page for emailed password reset links.
- Added Company sidebar module with separate Company Details, Tax Info, Brands, Locations, and Domain Verification screens.
- Added DNS TXT based company domain verification instructions and persistence.
- Added brand/location dimensions to transactions, journal entries, and journal lines.
- Made Simple Entry require brand/location when the company has configured them, with auto-selection when only one exists.

### Next Steps
- [ ] Add brand/location filters to Dashboard, Transactions, Journal, Reports, and Reconciliation.
- [ ] Add domain-verified organization joining rules after live DNS verification is tested.
- [ ] Add team invitations and role management on top of Better Auth organizations.

---

## 2026-07-16 — Inventory module upgrade (Sage-aligned)

### ✅ Completed
- Product types: **physical / digital / service** (migrate legacy `stocked` → physical).
- Migration `010_inventory_products_v2.sql` + enriched product fields.
- Posting: COGS/inventory only for physical; digital/service revenue-only.
- Screens: Products (Parties-grade UX), **Stock Levels**, **Stock Ledger**, Transfers, Adjustments.
- Physical-only transfers/adjustments; delete/archive guards; header toasts.

### 🔜 Next Steps
- [ ] Apply migration 010 on production after Portainer redeploy.
- [ ] Smoke: physical sale COGS, digital sale no 5100, transfer TB unchanged.

---

## 2026-07-16 — Parties module full upgrade (Phases 1–4)

### ✅ Completed
- Migration `009_parties_enrichment.sql`: SL tax/identity/address/bank fields, `is_customer`/`is_vendor`, status.
- Dual-role master: one record on both Customer and Vendor lists; role demotion guarded by document usage.
- List: search, status/role/tax/balance filters, multi-column sort (URL searchParams).
- Create/edit forms with full SL field sections; edit routes under `/parties/{customers|vendors}/[id]/edit`.
- Safe soft-delete only when no commercial docs and no simple-entry name matches; Archive/Restore always available.
- `ensureParty` merges dual roles on name match; blocks inactive/blocked parties on document post.
- Sales/Purchase forms: party master picker + walk-in override; invoice credit-limit advisory note.

### 🔜 Next Steps
- [ ] Apply migrations 008+009 on production after Portainer redeploy.
- [ ] Optional: multi-address / multi-bank tables later.

---

## 2026-07-16 — Four modules: Parties, Sales, Purchase, Inventory

### ✅ Completed
- Reorganized app into **4 operational modules**: Parties, Sales, Purchase, Inventory (plus Accounting + Company).
- **Parties:** Customers and Vendors list+new screens (`/parties/customers`, `/parties/vendors`).
- **Sales:** Quotations, Orders, Invoices, Returns, POS, Discounts — list table + New pattern.
- **Purchase:** Purchase Orders, Purchases, Import Purchases, Purchase Returns — same design system.
- **Inventory:** Products, Stock Transfers, Stock Adjustments.
- Schema migration `008_sales_purchase_inventory_parties.sql` (nullable transaction_id, inventory tables, discounts, party fields).
- Posting builders + unit tests for sales invoice/return, vendor/import purchase, purchase return, stock adjustment (COGS accuracy).
- Legacy `/parties`, `/documents`, `/purchase/bills` redirect into new module routes.
- Sidebar nav wired to live module hrefs.

### 🔜 Next Steps
- [ ] Run migration against local Docker Postgres when Docker Desktop is up.
- [ ] End-to-end accounting accuracy walkthrough (product → purchase → sale → return → trial balance).
- [ ] Payment allocation UI on sales invoice / purchase detail pages.
- [ ] Multi-line form editor with add/remove rows (beyond fixed 3 lines).

---

## Template for New Entries

```
## YYYY-MM-DD — Brief Description

### ✅ Completed
- Item 1
- Item 2

### 🔜 Next Steps
- [ ] Item 1
- [ ] Item 2

### ⚠️ Blockers
- Blocker description
```

---

*Last updated: 2026-07-16*

