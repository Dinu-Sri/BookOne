# Loyalty points at the POS (roadmap item 7)

> Owner instruction 2026-12-11: write design docs for roadmap items 5–8 first. Status: design, decisions taken 2026-12-11 (section 12), not built.
> Golden: GC-011 Lanka Fresh Supermarkets, events E03b, E04b, E11, E13b, E17b (rule SM-04, `requiresModule: "loyalty points"`). CA questions CA-Q3 and CA-Q4 are still open.

## 1. What it is

A customer earns points when they buy and spends them later as money at the till. Under SLFRS 15 (IFRS 15) the points are a second thing the shop has promised, so part of the sale is not revenue yet. It sits in a liability until the points are spent or expire.

Worked example (GC-011, rate 1 point per LKR 100, a point worth LKR 1.00):

1. 5 Apr, bill B-0001 is LKR 4,672.80. The customer earns floor(4,672.80 / 100) = **46 points**. BookOne moves LKR 46.00 out of revenue into **2430 Loyalty points liability** (E03b).
2. 15 May, the customer buys 5 packs of biscuits for LKR 1,534.00 (1,300.00 + VAT 234.00). They pay **500 points** (LKR 500.00) and LKR 1,034.00 cash. The 500.00 leaves the liability and becomes sales (E11).
3. Points not spent within the expiry period are released to revenue (breakage).

BookOne: remembers each customer's points; earns them on every POS sale with a named customer; offers **Points** as a tender; takes points back on a return; expires old points each month; and proves the points register equals account 2430.

## 2. Data (migration `085_loyalty_points.sql`; 084 is item 6's, see ROADMAP_REMAINING)

- New table `loyalty_settings` (one row per tenant): `enabled`, `earn_unit` (LKR, default 100), `points_per_unit` (default 1), `point_value` (numeric, default 1.00), `earn_base` (`total_incl_vat` default, or `net_excl_vat`), `earn_on_points_paid` ('0'), `allocation` (`face_value` default, or `relative_ssp`), `breakage_rate_bp` (integer, default 0), `expiry_months` (default 12, null = never), `min_redeem_points` (default 0), `allow_negative` ('1'), `liability_account_code` ('2430'), `deferral_account_code` ('4070').
- Accounts are created on first use, as in the golden chart: `2430 Loyalty points liability` (liability, credit) and `4070 Loyalty points deferred (revenue)` (revenue, normal side debit: a contra-revenue shown under Sales). 2430 has no `control_role`, so G10 does not ask for a party on its lines (the golden lines have `party: null`).
- New table `loyalty_entries` (append only): tenant, `party_id` (customer), `kind` (`earn`, `redeem`, `return_clawback`, `return_restore`, `expire`, `adjust`), `points` (signed integer), `value` (signed numeric, = points × the value at earning), `document_id` (the POS sale or return), `transaction_id`, `earned_on`, `expires_on` (earn rows only), `operation_key` (unique), `reason` (adjust only), `created_by`, `created_at`.
- New table `loyalty_consumptions` (append only): which earn row a redeem, clawback or expire row used up, first in first out: `consumer_entry_id`, `earn_entry_id`, `points`.
- `getShiftZReport` in `apps/web/src/app/actions/pos-session.ts` gains a `points` tender line (not cash, so not in expected cash).
- Row-level security like every tenant table.

## 3. The rule (pure, `packages/accounting/src/loyalty.ts`)

- **Earn**: `points = floor(base / earn_unit) × points_per_unit`. Base = bill total incl. VAT (exempt and taxable lines) minus the part paid with points (when `earn_on_points_paid` = '0'). Whole points only; the rest of the LKR 100 is lost. B-0001: floor(4,672.80 / 100) = 46.
- **Value deferred**, per sale, rounded half-up to the cent:
  - `face_value` (golden, CA-Q3): points × point_value. B-0001: 46.00.
  - `relative_ssp` (IFRS 15 strict): stand-alone price of the points = points × point_value × (1 − breakage); deferred = net sale (excl. VAT) × points SSP / (net sale + points SSP). B-0001: 4,492.80 × 46 / 4,538.80 = 45.53.
- **Redeem**: 1 point pays `point_value`. The cashier types points; LKR = points × value. Refused when points > balance, > bill total or < `min_redeem_points`.
- **Return** of a sale that earned points: recompute points on what is left of the sale; take back the difference at the value it was earned at. Points tender on the returned sale comes back as points first, cash after.
- **Expiry**: an earn row expires `expiry_months` after `earned_on` for its points not yet consumed (FIFO). The monthly run releases them.
- **Breakage estimate** (only with `relative_ssp`): the accountant sets `breakage_rate_bp` yearly from history (points expired ÷ points earned, trailing 24 months). Until a year of history exists it stays 0.
- Messages say what to do: *"This customer has 320 points (LKR 320.00). Points can pay up to LKR 320.00. Nothing is posted."*

## 4. Postings (golden amounts, LKR)

| Event | Dr | Cr |
|---|---|---|
| E03b 5 Apr: 46 points on B-0001 (4,672.80), entry GC011-J012 | 4070 46.00 | 2430 46.00 |
| E04b 30 Apr: 4,105 points on Z-2604 (410,520.00), GC011-J020 | 4070 4,105.00 | 2430 4,105.00 |
| E11 15 May: B-0101 paid 500 points + 1,034.00 cash, GC011-J031 | 2430 500.00; 1000 Cash 1,034.00 | 4000 Sales 1,300.00; 2200 Output VAT 234.00 |
| E11 cost (J032, unchanged) | 5000 950.00 | 5100 950.00 |
| E13b 31 May: 4,166 points on Z-2605 (416,660.00), GC011-J041 | 4070 4,166.00 | 2430 4,166.00 |
| E17b 30 Jun: 1,129 points on Z-2606 (112,970.00), GC011-J052 | 4070 1,129.00 | 2430 1,129.00 |
| Return (example): 1 soap (188.80) from B-0001, points 46 → 44 | 2430 2.00 | 4070 2.00 (plus the usual return: Dr 4100 160.00, Dr 2200 28.80 / Cr cash 188.80) |
| Return of B-0101 in full (example) | 4100 1,300.00; 2200 234.00 | 2430 500.00; cash 1,034.00 |
| Expiry (example): B-0001's 46 points unused at 5 Apr 2027 | 2430 46.00 | 4070 46.00 |

2430 balance proves out: 30 Apr **4,151.00**, 31 May **7,817.00** (4,151 + 4,166 − 500), 30 Jun **8,946.00**, as in `expected.v1.json`. Earning is its own entry (own operation key, child of the sale), written in the same database transaction as the sale. Redemption sits inside the sale entry as a debit to 2430, through `buildSalesInvoicePosting` (new `pointsTender` input, not `otherPayments`, which only takes cash, bank or card). VAT is on the full price at redemption, as the golden does: the accountant must confirm (decision 8).

## 5. States

A customer's points are **Available** until spent or expired. An earn row is **Open**, **Partly used**, **Used** or **Expired**. A balance below zero (after a return) shows **Owes points** in words and blocks redemption until earned back. Entries are never changed; a correction is an `adjust` row with a reason.

## 6. Screens (UI rule book)

- **POS pay sheet** (`components/pos/pos-terminal.tsx`): the customer picker shows "320 points (LKR 320.00)". A **Points** tender sits beside cash, card and bank; the cashier types points, the sheet shows the LKR and the rest to pay. The receipt prints points earned, spent and the new balance. Walk-in sales earn nothing.
- **Customer record** (`/parties/customers/[id]`): tab **Points**: balance, value, next expiry, history 10 rows a page.
- **Sales → Loyalty points** (`/sales/loyalty`, Overview with `ScreenTabs`): tabs **Liability** (per month: opening, earned, spent, taken back, expired, closing, and "Account 2430: 8,946.00, matches"), **Customers** (balances, sortable, filters), **Expire points** (month, preview, one blue button), **Settings** (registry `TextField`/`SelectField` only) and **What it posts**.
- **Z report**: Points as a tender line, outside expected cash.

## 7. CoreGuard (Rule Zero)

- **G22** (migration 085, `coreguard.trg_g22_loyalty`): `loyalty_entries` and `loyalty_consumptions` are never changed or deleted; kind and sign agree (earn and restore positive, the rest negative); points are whole and non-zero; value = points × the value of the earn rows used; party is the company's customer; a consumption never takes more than its earn row has left; expire only on or after `expires_on`.
- **CG-A16** (high): points register ≠ books: Σ `loyalty_entries.value` ≠ balance of 2430; an earn, clawback or expiry row whose entry does not move 2430 and 4070 by its value; a sale entry debiting 2430 without matching `redeem` rows.
- **CG-A17** (high): points ledger arithmetic: consumptions over an earn row's points; points expired before `expires_on` or left open more than a month after it; points earned on a sale ≠ the rule (§3) on that sale.
- Family: register-against-books checks like CG-A06 (advance ledger) and CG-A13 (cheques), so the A family. IDs set in the cross-document review of 2026-12-11: CG-A16 and CG-A17.
- Financial surface (`docs/coreguard/FINANCIAL_SURFACE.md`, `packages/coreguard/src/surface.ts`): `packages/accounting/src/loyalty.ts`, `packages/accounting/src/engine/document-posting.ts`, `packages/db/migrations/085_loyalty_points.sql` (no Drizzle schema: the tables are read with SQL in `lib/loyalty-db.ts`), `apps/web/src/lib/loyalty-db.ts`, `apps/web/src/app/actions/loyalty.ts`, `apps/web/src/app/actions/pos-session.ts`.

## 8. Tests

- Pure (`@bookone/accounting`): earn, both allocations (46.00 and 45.53), redeem limits, FIFO consumption, return clawback, expiry; the four golden points counts from their bill totals.
- Database: every G22 refusal; earn, redeem and return in one transaction with the sale; the expiry run is idempotent.
- Detectors for CG-A16 and CG-A17 (plant a 2430 line with no entry row, an over-consumed lot).
- Golden replay: the adapter maps `loyalty_points_issued` to the issue writer and a `pos_sale` payment on 2430 to the points tender; E03b, E04b, E11, E13b, E17b leave "waiting" and match to the cent, with 2430 and `openAdvancesAndDeposits` LOYALTY at each month end.

## 9. AgentBridge

Read only, base `read` capability: `list_loyalty_points` (customer balances, optional `partyId`, `*Minor` cents) and `loyalty_liability` (month roll-forward that ties to 2430). No tool earns, spends, adjusts or expires points, or changes settings.

## 10. ERP docs

`apps/web/content/docs/pos/loyalty-points.mdx` (what it is, settings, the tender, returns, expiry, what it posts, mistakes and how to correct them); a Points section in `sales/customers-and-vendors.mdx` and `sales/returns.mdx`; the two tools in `developers/agentbridge.mdx`.

## 11. Out of scope (later)

Tiers and status levels, bonus-point campaigns and per-product rates, partner and coalition programmes, points on invoices outside the POS, member cards and phone lookup apps, transfer between customers, cash-out of points, points in foreign currency.

## 12. Decisions (owner, 2026-12-11)

Owner: "I will move with your recommendations based on standards of accounting and taxation in Sri Lanka. When there are two choices depending on the scenario, put a setting in the respective settings page for the company to choose." So each recommendation below is decided. Where Sri Lankan practice allows more than one approach, it is a **company setting** with the recommendation as the default. Settings are company data, are changed only by the owner or accountant, apply from the date they are saved (never re-posting the past), and are recorded in Activity.

| # | Decision | Fixed or setting | Default |
|---|---|---|---|
| 1 | Earn rate | **Setting** (Loyalty settings) | 1 point per LKR 100 |
| 2 | Point value | **Setting** | LKR 1.00 |
| 3 | Points earned on | **Setting**: the bill including VAT, or the bill without VAT; exempt goods included or not | Including VAT, exempt goods included |
| 4 | Points earned on the part paid with points | **Setting** | No |
| 5 | How part of the sale is set aside for points | **Setting**: face value, or relative stand-alone selling price (SLFRS 15) | Face value (golden, CA-Q3) |
| 6 | Expiry | **Setting**: months after earning, or never | 12 months, oldest points first, run monthly |
| 7 | Breakage estimate | **Setting**: off, or expired ÷ earned over the last 24 months, set yearly by the accountant (relative method only) | Off until 12 months of history |
| 8 | VAT when points pay | **Setting**: VAT on the full price, or VAT on the cash part only. The accountant must confirm which the IRD expects (CA-Q4). | VAT on the full price (golden E11: 234.00 on 1,300.00) |
| 9 | A return can take the balance negative, down to the points that sale earned; redemption is blocked until it is back above zero | Fixed | — |
| 10 | No points without a named customer | Fixed | — |
| 11 | Accounts | **Setting** (account pickers) | 2430 liability, 4070 deferred revenue |
| 12 | Check IDs CG-A16 / CG-A17 | Settled in review | — |
