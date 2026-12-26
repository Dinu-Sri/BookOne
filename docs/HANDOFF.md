# BookOne — handoff for the next session (2026-12-22)

Read this first if you are picking up the work in a new Claude session or account. Then follow `.claude/CLAUDE.md` → `AGENTS.md` (Rule Zero) → `docs/VERSIONING.md` → `docs/QA_CHANGE_CONTRACT.md` as usual.

## 1. Where things stand

- **Product version 2.106.0** (deferred revenue and foreign currency; online shops: Payouts, card payments through the brand's own PayHere, own web addresses, orders with exempt goods; Services as its own section, dropdowns that close, the standards shown, and Control Room → Server; the services marketplace, closed until an operator opens it; the sign-in page says "Confirm your email first", and CoreGuard can read every table after a first start; financial statements under SLFRS 18; move amounts between departments; reports by location, brand and department; missing database rules; "today" is the day in Sri Lanka; departments, first release; the reseller's daily work; general journal and the moving-in guide; paper numbers on past invoices; product import from Excel or CSV; opening stock with its own date; no exempt goods on tax invoices, full legal pages, security headers; production runs at https://app.bookone.lk; first version of the bookone.lk website, now in the private repository `Dinu-Sri/bookone-website` and **live at https://bookone.lk**); **CoreGuard 2.50.0**; last migration **126_foreign_currency.sql**.
- **Testing:** https://bookone.clossyan.com ran v2.102.0 (`0f0b8da`), tested there with nothing left open, and production, https://app.bookone.lk, v2.91.2 (`76ac31e`), both read from the sign-in pages on 2026-12-25. Plan: `docs/PRODUCTION_LAUNCH_PLAN.md`. Payouts need the billing company chosen on live (section 3).
- Work goes **straight to master** (no branches or PRs). Before each push: version bump, `pnpm lint`, `pnpm typecheck`, tests, the CoreGuard gate against the previous commit; and the full CoreGuard suite and lab when migrations, guards or checks change (section 5).

### Shipped, newest first

| Version | What | Migration | CHG |
|---|---|---|---|
| 2.106.0 | Deferred revenue (income earned over months) and foreign currency (invoices, bills, payments, month end); G21, G34, CG-A14, CG-A15, CG-A20 to CG-A22 | 125, 126 | `CHG-20261226-deferred-revenue-and-foreign-currency.md` |
| 2.105.0 | Online shops: E-commerce → Payouts (gateways, couriers, chargebacks), card payments through the brand's own PayHere, own web addresses through Cloudflare for SaaS, orders mixing taxed and exempt goods; G23, G25 extended, CG-A18, CG-A19, CG-C04 | 123, 124 | `CHG-20261226-shop-payouts-and-mixed-vat.md`, `CHG-20261226-shop-cards-and-domains.md` |
| 2.104.0 | Services section with cards, logos, filters and sorting; dropdowns close on an outside press; the standard each screen follows; Control Room → Server (S1 to S3): measuring, 13 checks, warnings by email, `/healthz`; CG-P06 | 121, 122 | `CHG-20261226-services-section.md`, `CHG-20261226-server-monitoring.md` |
| 2.103.0 | The services marketplace (P4, and quotes of P5): listings, orders, quotes, payment to the provider's own PayHere or bank account, delivery, disputes, refunds, reviews, books of both sides, BookOne's monthly fee statement; G28, CG-R07 | 120 | `CHG-20261225-marketplace.md` |
| 2.102.1 | Sign-in says "Confirm your email first"; read rights for the checks after the last migration | none | `CHG-20261225-sign-in-message-and-check-rights.md` |
| 2.102.0 | Accounting standard as a company setting, account categories, SLFRS 18 statements with last year restated; CG-S05, CG-S06 | 119 | `CHG-20261225-slfrs18-statements.md` |
| 2.101.0 | Departments DP3: move between departments, a department on bank lines, inbox bills, AI tools and Commerce API lines; G33, CG-D05, CG-D02 revision 2 | 118 | `CHG-20261225-department-moves.md` |
| 2.100.0 | Profit side by side by location, brand or department, the same filter on profit or loss and the ledger list, a department per document line (DP2); 39 database rules that never reached real installations; CG-D01, CG-P01 revision 2 | 117 | `CHG-20261225-reports-by-part.md`, `CHG-20261225-missing-database-rules.md` |
| 2.99.1 | "Today" is the day in Sri Lanka everywhere (`lib/sri-lanka-day.ts`), never the UTC day; the date range picker's "This month"; database functions use `colombo_today()` | 116 | `CHG-20261225-sri-lankan-day.md` |
| 2.99.0 | Departments DP1: list, setting, usual departments, a field on documents, Simple Entry and journal lines; every new income and expense line carries brand, location and department; G32, CG-D02, CG-D03. Next: DP2, reports by department, brand and location | 115 | `CHG-20261224-departments.md` |
| 2.98.0 | P3b the reseller's daily work: New client from the Hub, packages, add-ons, people the company approves, client health and first-line tickets for resellers; VAT named with prices only while BookOne charges it; G26 part 6, G27, CG-R14 | 114 | `CHG-20261224-reseller-daily-work.md` |
| 2.97.0 | General journal: post and reverse adjustments, never on accounts BookOne keeps itself (guard G31); help guide for companies moving in; roadmap item 18 S4 | 113 | `CHG-20261224-general-journal.md` |
| 2.96.0 | A past sales invoice keeps its paper number, used once in a company, searchable and printed; Post and add next; roadmap item 18 S3 | 112 | `CHG-20261224-paper-invoice-numbers.md` |
| 2.95.0 | Products from an Excel or CSV file with opening stock: preview, all or nothing, the same save function as the product form; roadmap item 18 S2 | — | `CHG-20261224-product-import.md` |
| 2.94.0 | Opening stock of a new product has its own date (journal, movement and cost lot), so a company can start at its last year end and fill in the past in date order; roadmap item 18 | — | `CHG-20261224-opening-stock-date.md` |
| 2.93.0 | Tax invoices refuse VAT-exempt goods, mixed till bills print as sales receipts; five legal pages on bookone.lk linked from the app; G30, CG-T06 revision 2 | 111 | `CHG-20261224-exempt-goods-and-legal-pages.md` |
| 2.92.0 | Tax invoice numbers `26JUL_BR03_1` with a serial that continues, date of supply on every tax invoice, POS receipts with both TINs; browser security headers; G29, CG-T06 | 110 | `CHG-20261223-tax-invoice-number.md` |
| 2.91.0 | One design for every email, welcome and password-reset notices, refused emails tried again; script for production secrets; production started | — | `CHG-20261223-designed-emails.md` |
| 2.90.0 | First version of the bookone.lk website in `website/` (moves to its own repository), with `docs/WEBSITE_PLAN.md`: competitor study, positioning, allowed claims, open items W1 to W5 | — | `CHG-20261223-website.md` |
| 2.89.0 | Launch phase L1: production stack with no open ports, separate database network, limited logins made by the stack, start-up check, nightly encrypted backup to R2 and a restore script | — | `CHG-20261223-production-stack.md` |
| 2.88.0 | P3a resellers: a reseller invites a company, its owner accepts, BookOne bills the reseller; one wholesale invoice a month for the month ahead (posted in the billing company), payments, reminders, client protection at 30 and 60 days overdue, credits for moved clients; Hub, Control Room and company screens; G26 part 6, CG-R13 | 109 | `CHG-20261222-resellers.md` |
| 2.87.0 | P2b-2 support share: 20 % per month of service (own bill and account 6055, hold, clawback, 35 % cap), quarterly quality gate, start day and support terms publishing in Control Room, Hub Client health and Quality, notices of a partner's changes and of access that ends; G26 part 5, CG-R08 | 108 | `CHG-20261222-support-share.md` |
| 2.86.0 | P2b-1 support: Get help (tickets, files, times in support hours, rating), Company → Support partner, Hub Tickets, support role and invitations, Control Room → Support (queues, service levels, emergency access, hours and holidays); ticket and support access; fixes the home company and operator exit of 2.85.0; G27 part 2, CG-R05 revision 2 | 107 | `CHG-20261222-support-partners.md` |
| 2.85.0 | P2a access grants: Company → Access (give, approve, decline, revoke, past, access log), Hub → Clients (Request access, Open books), external memberships re-checked on every request, the banner, no subscription, team or danger zone for a partner's person; G27, CG-R05 | 106 | `CHG-20261222-access-grants.md` |
| 2.84.0 | Partner slice 3b: welcome discount (20 % off the licence for a referred company's first 3 months, on the invoice line and the billing company's sales invoice; commission on what is paid); fraud review (shared person, shared business email domain, shell companies; holds until an operator clears or confirms; Control Room → Partners → Fraud review); commission adjustments with four eyes (Control Room → Partners → Adjustments); printable (PDF) monthly statements in the Hub; CG-R11, CG-R12 | 105 | `CHG-20261221-partner-slice-3b.md` |
| 2.83.0 | Partner slice 3a: each month's commission booked as a purchase bill to the partner's supplier party in the billing company; payout runs (draft, approve, second approval above the limit, bank file CSV, mark paid as supplier payments with withholding, returned transfers reversed and held); holds; payout settings; Hub Payouts and CSV statements; payable balance fix; CG-R03, CG-R04 | 104 | `CHG-20261221-partner-payouts.md` |
| 2.82.0 | New companies start on FIFO; last cost labelled not compliant with LKAS 2 paras 23–27; CG-I09; onboarding facts as expert questions (OB-01–OB-08); onboarding decisions D1–D8; departments design | — | `CHG-20261221-fifo-default-onboarding-decisions.md` |
| 2.81.1 | New company onboarding design (`docs/ONBOARDING_DESIGN.md`) | — | — |
| 2.81.0 | Commerce API intake fixes from the Areloo test: wrong JSON types refused (422, `details.issues`), `reviewReasons` with codes, refunds and fulfilments on unposted orders wait and apply once after posting, corrected orders replace held ones, events on Online orders; spec 1.5.0; CG-C03 | — | `CHG-20261220-commerce-api-intake.md` |
| 2.80.2–2.80.3 | Pricing and costing record PC-1/PC-2 and `pnpm pricing:calc`; live AI allowance 500, AI LKR/USD 335, VAT on BookOne's prices 0 (not VAT-registered) | — | `CHG-20261220-pricing-and-costing.md` |
| 2.80.1 | Referral SQL uses the Colombo date (CI failed in the evening UTC); CoreGuard 2.29.1 | 103 (edited) | `CHG-20261220-referrals-colombo-date.md` |
| 2.80.0 | Partner slice 2: referral codes, `/r/CODE` links, leads, attribution, disputes, commission ledger (accrue / release / clawback), Hub referrals screen, Control Room → Partners → Attributions, Disputes, partner Commission tab; CG-R01, CG-R02, CG-R06 | 103 | `CHG-20261219-referrals.md` |
| 2.79.0 | Partner slice 1: notifications, partner registry, documents, payout accounts, agreements, Partner Hub at `/hub`, Control Room → Partners | 102 | see `docs/changes/` |
| 2.78.0 | Two-factor operator setting and "Skip for now" | 101 | |
| 2.77.x | Storefront base domain from env, logo and favicon, pages and shop look | — | |
| 2.76.0 | Two-factor sign-in | 099 | |
| 2.75.x | AI credits (allowance, packs, usage ledger) | 098 | |
| 2.74.0 | P0c platform invoices, payments, dunning | 097 | |
| 2.73.0 | P0b prices, subscriptions, trials, complimentary status | 096 | |
| 2.72.x | P0a access gate (full / read-only / suspended) | 090 | |
| 2.67–2.71 | Websites R1, R2a–R2d (Tax and E-commerce menus, storefront) | 089 | |

Older history: `docs/TASK_LOG.md`, `docs/PROJECT_STATUS.md`, `docs/ROADMAP_REMAINING.md`.

## 2. Next: shops open, load test

**Online shops are built (v2.105.0)**: items 8 and 17, and R3 and R4 of item 11. To open them: the owner sets up Cloudflare for SaaS (`PRODUCTION_SETUP.md` section 8), tries one card order with a PayHere test account, and phase L5 adds the shop service to the production stack. Code: `lib/settlements.ts`, `lib/shop-cards.ts`, `lib/shop-domains.ts`; rules in migrations 123 and 124.

Owner order (2026-12-25): the report bundle (DP2 built in v2.100.0, DP3 in v2.101.0, SLFRS 18 in v2.102.0), then the partner marketplace (P4), then online shops (items 17, 8 and the rest of 11).

Owner order (2026-12-24): production launch and P3b, then departments (roadmap item 14, `DEPARTMENTS_DESIGN.md`) with item 19, then the marketplace P4 (item design: `PARTNER_PROGRAMME_DESIGN.md` section 12). P3b is built (v2.98.0). The launch waits for the owner: `PRODUCTION_LAUNCH_PLAN.md` section 8. SLFRS 18 (item 20, `SLFRS18_PRESENTATION_DESIGN.md`) must be ready before years that begin on 1 January 2027 are reported.

How the partner programme stands:

The owner asked for P2 and P3 together (2026-12-21); they ship one after another. P2a (v2.85.0) is built; as-built notes in `docs/PARTNER_PROGRAMME_DESIGN.md` section 28 and `docs/changes/CHG-20261222-access-grants.md`. How it fits: grants and their rules are in migration 106 (guard G27); the session takes an external membership only while `access_grant_live` holds (`packages/auth` `session.ts` `andMem`, `permissions/load.ts`) and sends the person back to their own company otherwise; screens use `lib/access-grants.ts`.

1. **P2b-1 (v2.86.0) is built:** support links, tickets, escalation, satisfaction, service levels, emergency access. Rules in migration 107 (guard G27 part 2); screens use `lib/support-links.ts`, `lib/support-tickets.ts`, `lib/emergency-access.ts`; who is asking comes from `lib/support-viewer.ts`. Deviations in `docs/PARTNER_PROGRAMME_DESIGN.md` section 28.
   **P2b-2 (v2.87.0) is built:** the support share, its quality gate, client health and the access notices. Rules in migration 108 (guard G26 part 5, CG-R08); screens use `lib/support-share.ts`, `lib/support-health.ts`, `lib/access-notices.ts`; bookings in `lib/partner-payouts.ts`. **It earns nothing until the owner publishes the approved support terms (version 1 is placeholder text) and sets the start day** (Control Room → Partners → Terms, then Settings). The day cannot be moved once it has begun.
2. **P3a (v2.88.0) is built:** links, billing owner, wholesale invoices, payments, credits, client protection. Rules in migration 109 (guard G26 part 6, CG-R13) and design 11.9; screens use `lib/resellers.ts` and `lib/reseller-invoices.ts`; the billing job runs resellers before BookOne's own renewals. **The reseller terms are placeholder text** until the lawyer approves them (publish the next version in Control Room → Partners → Terms).
3. **P3b (v2.98.0) is built:** design 11.10, migration 114, `lib/reseller-work.ts`, Hub → Clients → New client and Manage. The reseller's authority is the accepted link (`reseller_links.manages`), never a grant. Later: yearly wholesale billing, a list of resellers for companies.

Slice 3c of the referral programme (VAT-registered partners, bank layouts, more fraud matches) still waits for the accountant, the Inland Revenue Department (Q7) and the bank.

**Demo access for prospects** is designed, not built: `docs/DEMO_ACCESS_DESIGN.md` (decisions DM-D1 to DM-D7 confirmed 2026-12-23; runs at `demo.bookone.lk` on the staging VPS).

**Server page** (roadmap item 23, owner 2026-12-26) S1 to S3 are built (v2.104.0): `docs/SERVER_MONITORING_DESIGN.md`. Next: S4, a load test on staging with `docs/SCALING_GUIDE.md` and `DB_POOL_MAX`, on a date the owner chooses; then S5, a second web copy. The owner makes the account of the outside uptime service and points it at `/healthz`.

**Production launch** (`docs/PRODUCTION_LAUNCH_PLAN.md`): L1 is built (v2.89.0). Next is **L2, with the owner**: accounts, server, Cloudflare tunnel, R2 buckets and keys, Resend, by `docs/PRODUCTION_SETUP.md`. The owner looks for the shops' `.com` domain and the second server; production starts empty.

## 3. Open points found on the way (not in a slice unless chosen)

- **Before the marketplace is opened** (Control Room → Marketplace → Settings): the lawyer reads the provider and marketplace terms (placeholder text now); the accountant confirms design section 20; the billing company is chosen; one provider pays and refunds an order with a PayHere test account. The legal category stays closed until its flat fee is agreed.
- **Website orders with exempt goods** (roadmap item 17): the shop charges VAT on exempt goods for a VAT-registered company, and the order is then held. Fix before shops open. Once v2.92.0 or later is live, set `taxInvoiceNumberReady` to true in the website's `site.config.mjs`.
- **Legal pages are published but not checked by a lawyer** (`website/src/pages/legal.mjs`). What to confirm is listed in `CHG-20261224-exempt-goods-and-legal-pages.md`. Change a page when the product changes: cookies, providers, trial and overdue days, backup ages. The partner, support and reseller agreements in Control Room are still placeholder text.

- **Support holidays for 2027** (Control Room → Support → Hours) come from a third-party calendar (officeholidays.com); seven dates agree with a news report of gazette 2493/05. The Central Bank's page could not be read. Check them against the gazette before support goes live.
- **Billing company not chosen on live** (Control Room → Billing → Settings → Billing company). No BookOne invoice can be issued until it is. Choose BookOne's own company and keep it *not* VAT-registered in its Sales settings: invoices take VAT from that company.
- **"How to pay" text empty** on live (bank details or payment link needed before the first invoice).
- Repo defaults for new installs still seed AI allowance 1,000 and LKR/USD 300 (live was changed by hand); change the defaults if new installs should match PC-2.
- Pricing record: `docs/pricing/PRICING_AND_COSTING.md` (PC-2); edit `docs/pricing/cost-model.json` and run `pnpm pricing:calc -- --write` for any cost or price change.

## 4. After the referral programme (roadmap)

From `docs/ROADMAP_REMAINING.md` and `docs/PARTNER_PROGRAMME_DESIGN.md` section 28:

1. P2 (access grants, support partners, support share) is complete: v2.85.0 to v2.87.0.
2. **P3b** resellers, the daily work (client creation, admin access, packages, add-ons, tickets); P3a, the money, is v2.88.0.
3. **P4** marketplace v1 (listings, orders, provider invoices, customer bill drafts, refunds, fee statements) — G28, CG-R07; **P5** marketplace v2 and community.
4. Websites **R3, R4** (`TAX_ECOMMERCE_WEBSITES_DESIGN.md`).
5. Items 6 and 9 (deferred revenue, foreign currency) are built in v2.106.0, item 8 in v2.105.0.
6. Item 10 industry modules when a customer needs them.
7. Later phases: stocktake C and D, fixed assets D–F, staging checks still pending for items 3, 5 and 7.

## 5. Working notes

- **Release routine:** `node scripts/bump-version.mjs patch|minor` → `pnpm lint` → `pnpm typecheck` → `pnpm turbo run test --continue --force` (commerce, storefront and agent-bridge can time out under load; rerun them alone) → CoreGuard suite `cd packages/coreguard && DATABASE_URL=… COREGUARD_REQUIRE_POSTGRES=1 npx vitest run` → lab `pnpm coreguard:lab` (NODE_ENV=test, AUTH_SECRET=test-secret-for-ci-only, AUTH_URL and BETTER_AUTH_URL=http://127.0.0.1:3000, COREGUARD_REQUIRE_POSTGRES=1, COREGUARD_PILOT=1; run in the background) → commit with explicit file staging → `npx tsx scripts/coreguard/gate.ts --base <previous commit>` → `git push origin master`.
- **Local Postgres:** docker container `bookone-pg-test`, `localhost:55432`, user and database `bookone` / `bookone_test`; read the password from the container's environment, never print it.
- A local `pnpm turbo run build --filter=@bookone/web` leaves `apps/web/.next/types`, which breaks typecheck: delete that folder afterwards.
- MDX docs: curly braces in text are evaluated as JSX.
- **Never commit:** `.codebase-memory/`, `.cursor/mcp.json`, `.zed/`, `coreguard-implementation-pack/`, and the locally modified `connectors/woocommerce/release/*` files.
- Local test accounts (operator, partner, referred company) live only in the local database; their credentials were kept in the previous session's scratchpad, not in the repo. Create new ones locally if needed. Never create accounts or change settings on live without the owner's permission.
- Owner preferences: multiple valid accounting approaches become company settings with the recommendation as default; own code over frameworks; UI tests also fix overlaps, misalignment and edge-hugging controls.
