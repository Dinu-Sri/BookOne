# BookOne — handoff for the next session (2026-12-20)

Read this first if you are picking up the work in a new Claude session or account. Then follow `.claude/CLAUDE.md` → `AGENTS.md` (Rule Zero) → `docs/VERSIONING.md` → `docs/QA_CHANGE_CONTRACT.md` as usual.

## 1. Where things stand

- **Product version 2.82.0** on master (FIFO default for new companies, onboarding and departments designs); **CoreGuard 2.31.0**; last migration **103_referrals.sql**.
- **Live:** https://bookone.clossyan.com runs v2.80.1 (`c6a153c`), deployed by the owner through Portainer. 2.80.2 to 2.80.4 are documentation only. **2.81.0 and 2.82.0 need a redeploy** (Commerce API fixes for the Areloo connection; FIFO default and CG-I09).
- Work goes **straight to master** (no branches or PRs). Before each push: version bump, `pnpm lint`, `pnpm typecheck`, tests, the CoreGuard gate against the previous commit; and the full CoreGuard suite and lab when migrations, guards or checks change (section 5).

### Shipped, newest first

| Version | What | Migration | CHG |
|---|---|---|---|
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

## 2. Next: partner slice 3 (v2.83.0, migration 104)

The last release of P0+P1 of the partner programme. Design: `docs/PARTNER_PROGRAMME_DESIGN.md`, sections **9.5** (runs, booking, payout run, statements), **9.6** (payouts, withholding, VAT-registered partners, failed transfers), **9.7** (clawback and negative balances), **9.8** (fraud rules and review), **13.1** (postings in the platform billing company), **15.2** (`partner_payout_runs`, `partner_payout_lines`, ledger kinds `payout`, `withholding`), **18.1** G26 part 4, **18.2** CG-R03 and CG-R04, **28** (as-built notes for v2.80.0 and what moved to the next slice).

Scope:

1. **CoreGuard first (Rule Zero):** G26 part 4 in migration 104 (payout runs and lines append-only except status; a line never above the partner's released, unpaid balance; paid runs need a bank reference and the journal / supplier payments; four eyes above the limit). **CG-R03** (payouts beyond the released balance; negative balance older than 180 days as a warning) and **CG-R04** (paid run without matching supplier payments in the platform billing company, withholding differing from the partner party's rule, commission journal differing from the month's ledger rows). Detector cases, ratchet, registry test, manifest, labels, error map, `KNOWN_ERRORS.md`, `IMPLEMENTATION_GUIDE.md`, `CHANGELOG.md`, `pnpm coreguard:lock`; CoreGuard version bump (CI-3 fails without it).
2. **Monthly booking:** one journal per partner per month in the platform billing company (Dr partner commission expense, Cr partner commissions payable), idempotent; clawback journals the other way.
3. **Payout runs** (Control Room → Partners → Payouts): draft from released balances ≥ minimum (LKR 5,000) with an active verified payout account and current terms; withholding from the existing withholding feature (partner as a supplier party of the billing company); approve (second approver above LKR 1,000,000, a setting); bank file (CEFTS/SLIPS CSV); mark paid with the bank reference → supplier payments (Dr payable, Cr bank, Cr WHT payable); returned lines go back to the balance and pause payouts.
4. **Statements:** per partner per month, PDF and CSV in the Hub (customers anonymised unless they agreed, 9.11); Hub Earnings and Payouts screens.
5. **Commission adjustments screen** (adjust kind exists and is guarded, no screen yet; four eyes).
6. **Fraud review** (Control Room → Partners → Fraud review): holds from 9.8 checks before every payout.
7. Possibly the **welcome discount** (20 % for 3 months, design section 9; ask the owner).
8. Docs pages (`apps/web/content/docs`: partners, subscription), CHG with the UI rulebook checklist, TASK_LOG, PROJECT_STATUS, design "as built" note; browser check at 1920, 1366×768 and tablet including layout.

Platform tables follow the referral pattern: platform login via `sqlp()`, drizzle filter (`!referral_*` style), `PLATFORM_DB_ALLOWLIST` entry for any new file that uses the platform login, Colombo date `(now() AT TIME ZONE 'Asia/Colombo')::date` never `current_date`.

## 3. Open points found on the way (not in slice 3 unless chosen)

- **Billing company not chosen on live** (Control Room → Billing → Settings → Billing company). No BookOne invoice can be issued until it is. Choose BookOne's own company and keep it *not* VAT-registered in its Sales settings: invoices take VAT from that company.
- **"How to pay" text empty** on live (bank details or payment link needed before the first invoice).
- **"+ VAT" labels** still print at 0 % VAT: `app/company/subscription/page.tsx` (licence prices, AI packs), `app/control-room/billing/page.tsx` header, `components/control-room/subscription-panel.tsx`. Show only when the VAT rate > 0. Owner asked whether to fix now or with slice 3; not decided.
- **Control Room → AI ignores `?tab=`** and always opens Overview (other Control Room screens honour it).
- Repo defaults for new installs still seed AI allowance 1,000 and LKR/USD 300 (live was changed by hand); change the defaults if new installs should match PC-2.
- Pricing record: `docs/pricing/PRICING_AND_COSTING.md` (PC-2); edit `docs/pricing/cost-model.json` and run `pnpm pricing:calc -- --write` for any cost or price change.

## 4. After slice 3 (roadmap)

From `docs/ROADMAP_REMAINING.md` and `docs/PARTNER_PROGRAMME_DESIGN.md` section 28:

1. **P2** access grants and support partners (grants, external memberships, access log, Company → Access, tickets, service levels, emergency access) — G27, CG-R05.
2. **P3** resellers (billing owner, wholesale invoices, client creation, packages, client protection) — G26 part 5, CG-R08.
3. **P4** marketplace v1 (listings, orders, provider invoices, customer bill drafts, refunds, fee statements) — G28, CG-R07; **P5** marketplace v2 and community.
4. Websites **R3, R4** (`TAX_ECOMMERCE_WEBSITES_DESIGN.md`).
5. Item 6 **deferred revenue** (`DEFERRED_REVENUE_DESIGN.md`, migration number reserved 084 → use the next free one) and item 8 **e-commerce settlement** (`ECOMMERCE_SETTLEMENT_DESIGN.md`).
6. Item 9 **foreign currency** (design to write); item 10 industry modules when a customer needs them.
7. Later phases: stocktake C and D, fixed assets D–F, staging checks still pending for items 3, 5 and 7.

## 5. Working notes

- **Release routine:** `node scripts/bump-version.mjs patch|minor` → `pnpm lint` → `pnpm typecheck` → `pnpm turbo run test --continue --force` (commerce, storefront and agent-bridge can time out under load; rerun them alone) → CoreGuard suite `cd packages/coreguard && DATABASE_URL=… COREGUARD_REQUIRE_POSTGRES=1 npx vitest run` → lab `pnpm coreguard:lab` (NODE_ENV=test, AUTH_SECRET=test-secret-for-ci-only, AUTH_URL and BETTER_AUTH_URL=http://127.0.0.1:3000, COREGUARD_REQUIRE_POSTGRES=1, COREGUARD_PILOT=1; run in the background) → commit with explicit file staging → `npx tsx scripts/coreguard/gate.ts --base <previous commit>` → `git push origin master`.
- **Local Postgres:** docker container `bookone-pg-test`, `localhost:55432`, user and database `bookone` / `bookone_test`; read the password from the container's environment, never print it.
- A local `pnpm turbo run build --filter=@bookone/web` leaves `apps/web/.next/types`, which breaks typecheck: delete that folder afterwards.
- MDX docs: curly braces in text are evaluated as JSX.
- **Never commit:** `.codebase-memory/`, `.cursor/mcp.json`, `.zed/`, `coreguard-implementation-pack/`, and the locally modified `connectors/woocommerce/release/*` files.
- Local test accounts (operator, partner, referred company) live only in the local database; their credentials were kept in the previous session's scratchpad, not in the repo. Create new ones locally if needed. Never create accounts or change settings on live without the owner's permission.
- Owner preferences: multiple valid accounting approaches become company settings with the recommendation as default; own code over frameworks; UI tests also fix overlaps, misalignment and edge-hugging controls.
