# E-commerce settlement: gateways and courier COD (roadmap item 8)

> Owner instruction 2026-12-11: write design docs for roadmap items 5–8 first. Status: design, decisions taken 2026-12-11 (section 12), not built.
> Golden: GC-005 Lanka Click & Collect, events E04, E05b, E06, E07, E09b, E13, E14 (`requiresModule: "e-commerce (gateway settlement, courier COD remittance)"`), rules EC-01 to EC-04. Builds on the Commerce API (`packages/commerce`, `docs/commerce/`), the payment-method mapping of migration 054 and `createGatewayClearingAccount` in `apps/web/src/lib/commerce-payment-accounts.ts`.

**Built in v2.105.0** (migration 123, guard G23, CG-A18, CG-A19; screens at `/ecommerce/payouts`). Where the build differs from this text: "in the bank" is worked out from the bank reconciliation and not stored; there is no courier transit location; `docs/changes/CHG-20261226-shop-payouts-and-mixed-vat.md` lists the rest.

## 1. What it is

A web shop is paid in two slow ways. A **payment gateway** (e.g. PayHere) takes the customer's card today and pays the bank about a week later, less its fee and any refunds. A **courier** (e.g. Domex, Pronto, Koombiyo) collects cash on delivery (COD) and pays it over later, less its delivery invoice. Until then the money sits in a **clearing account**: an asset that says "the gateway (or courier) owes us this". BookOne today posts a paid web order into the method's account (migration 054) but books no fee, and COD orders stay open in receivables. This item adds the second half: a **settlement** that empties the clearing account into the bank, books the fee and its VAT, and is ticked off in bank reconciliation.

Worked example (GC-005, LKR):

1. E04, 8 Apr: web order WEB-1001 paid by card, 11,092.00 (2 power banks 9,000.00 + delivery 400.00 + VAT 1,692.00). The gateway owes 11,092.00.
2. E06, 15 Apr: the gateway report shows 11,092.00 less its 3 % fee 332.76. The bank receives 10,759.24. Clearing is back to 0.
3. E05b, 10 Apr: COD order WEB-1002 delivered; the courier collects 9,322.00 and owes it.
4. E07, 17 Apr: the courier pays 8,496.00: 9,322.00 less its invoice CRI-0401 (2 parcels × 350.00 = 700.00 + VAT 126.00).

## 2. Data

Migration `085_ecommerce_settlement.sql`, schema `packages/db/src/schema/settlements.ts`, tenant RLS like every tenant table.

- `settlement_channels`: `kind` (`gateway` or `courier`), `name`, `payment_method_key` (the key from `commerce_connections.payment_settings.methods`, so the existing mapping stays the single source), `party_id` (the courier as a supplier; optional for a gateway), `clearing_account_id` (1201–1299; GC-005 uses 1210 gateway, 1220 courier COD), `fee_account_id` (default 6600 gateway, 6450 courier), `fee_vat_rate_bp` (default 0), `expected_fee_rate_bp` (300 for the GC-005 gateway, used only to warn), `settle_days` (7), `overdue_days`, `bank_account_id` (default), `import_profile` (jsonb column map, same shape as `bank_statement_profiles`), `active`.
- `settlement_batches` (one payout or remittance): `channel_id`, `reference` (payout id or remittance number), `settled_on`, `bank_account_id`, `charges_amount`, `refunds_amount`, `chargebacks_amount`, `cod_amount`, `fee_net`, `fee_vat`, `fee_invoice_number` (needed when `fee_vat` > 0), `net_amount`, `status`, `transaction_id`, `reversal_transaction_id`, `source_file_hash`, `operation_key` (unique), `drafted_by_agent`, `created_by`, `posted_by`, `posted_at`.
- `settlement_batch_lines`: `batch_id`, `kind` (`charge`, `refund`, `chargeback`, `cod`, `fee`, `adjustment`), `commerce_order_id` or `document_id`, `external_ref` (gateway reference, tracking number), `amount`, `fee`, `match_state`.
- A courier transit location (`TRN`, "With courier") per company with a courier channel. Dispatch and return-to-sender use the existing stock transfer, no journal (E05a, E09a, E09b).

## 3. The rule (pure, `packages/accounting/src/engine/settlement.ts`)

`settlementPosting(input)` takes the channel's accounts and the batch lines and returns the journal or a refusal. In integer cents:

- gateway: `clearing = charges − refunds`; `net = clearing − chargebacks − fee_net − fee_vat − adjustments`;
- courier: `clearing = cod`; `net = cod − fee_net − fee_vat − adjustments`;
- `net` must equal the bank amount on the report **exactly**. No tolerance at batch level (Rule Zero). A fee that differs from `expected_fee_rate_bp` by more than 1 cent a line is a warning ("charged 3.10 %, agreed 3.00 %"); the report's fee is the fact and posts.

Matching: each `charge` or `cod` line must match one posted web order in that channel's clearing account (by `external_ref`, order id or invoice number), not settled in another live batch. Each `refund` must match a posted credit note refunded through that clearing account (the existing sales return, E10 CN-0001, 5,310.00). Unmatched lines block posting: *"Refund 5,310.00 on the report has no credit note in BookOne. Record the return first. Nothing is posted."* A refund larger than what was paid stays refused as today (E10x). A negative net (refunds above charges) is allowed: the bank is credited.

## 4. Postings

| Event | Dr | Cr |
|---|---|---|
| E04 prepaid web sale WEB-1001 (at dispatch) | 1210 gateway clearing 11,092.00; 5000 COGS 6,000.00 | 4000 9,000.00; 4050 delivery income 400.00; 2200 output VAT 1,692.00; 5100 6,000.00 |
| E13 prepaid web sale WEB-1004 | 1210 19,942.00; 5000 11,000.00 | 4000 16,500.00; 4050 400.00; 2200 3,042.00; 5100 11,000.00 |
| E06 gateway settlement (WEB-1001) | 1100 bank 10,759.24; 6600 fee 332.76 | 1210 11,092.00 |
| E10 refund via gateway (CN-0001, existing return) | 4100 4,500.00; 2200 810.00; 5100 3,000.00 | 1210 5,310.00; 5000 3,000.00 |
| E14 gateway settlement (WEB-1004 less CN-0001) | 1100 14,033.74; 6600 598.26 | 1210 14,632.00 |
| E05b COD sale WEB-1002 (at delivery, from TRN) | 1220 courier COD 9,322.00; 5000 5,000.00 | 4000 7,500.00; 4050 400.00; 2200 1,422.00; 5100 5,000.00 |
| E07 courier remittance (CRI-0401) | 1100 8,496.00; 6450 700.00; 2300 input VAT 126.00 | 1220 9,322.00 |
| E09b parcel refused (RTN-1003) | none: stock TRN → WH, no sale | |
| Chargeback (no golden amount) | 1300 customer (a "returned payment" item, like CHQ-RTN) | taken from the payout: reduces `net` |

E14 checks out: 19,942.00 − 5,310.00 − 3 % × 19,942.00 = 14,033.74. The fee is on the charge, not on the refund. A paid sale posts through the existing paid-invoice path (as POS and web orders do today), now with the channel's clearing account as the payment account. COD orders in a courier channel post at the `delivered` event, not at `paid`. The courier's invoice is netted without a bill; when there is no COD to net, it is a normal bill (E15 BILL-0002). Undo reverses the settlement entry only; sales and refunds stay.

## 5. States

Batch: **Draft** (imported or typed, lines being matched) → **Ready** (all lines matched, sums agree) → **Posted** → **Banked** (its bank line is matched in reconciliation). **Posted → Reversed** by Undo, only while not banked and the month is open. Order, as the settlement screen shows it: gateway **Awaiting payout** → **Settled** (or **Refunded**, **Charged back**); COD **With courier** → **Collected** → **Remitted**, or **Returned to sender**. An order past `overdue_days` shows **Overdue** (warning only).

## 6. Screens (rule book: calm screen, registry controls, `withFormPending`)

- **Sales → Online settlements** (`/sales/settlements`), Overview with `ScreenTabs`: **Awaiting** (one row per channel: clearing balance, oldest item, overdue count; most urgent first), **Batches** (list: search, status filter, 10 rows a page, one Actions menu per row), **Channels**. One blue action: "Import report".
- **Import report** (`/sales/settlements/import`, separate task): upload CSV → choose channel → map columns (reuses the Bank Import Studio mapping engine; saved as the channel's `import_profile`, skipped next time) → match lines (unmatched shown one by one) → review totals and "What it posts" → Save draft. Nothing posts in the wizard.
- **Enter remittance** (`/sales/settlements/new`): for couriers who send a PDF. Channel, reference, date, bank (SelectField, DateField, TextField); tick the delivered orders; deduction lines (description, amount, VAT, invoice number).
- **Batch page** (`/sales/settlements/[id]`, Record with `ScreenTabs` and FormBackLink): tabs Lines, What it posts, History. Head strip: channel, reference, net, status Badge. Actions: Post (blue, `Button type="submit"`), Undo (confirm dialog), link to the bank reconciliation case.
- **Channels** settings live beside the existing method mapping in Company → Commerce → Payments; "Make it a settlement channel" on a mapped method.
- Bank reconciliation (`/reconciliation`) needs no new screen: the settlement is one book receipt of `net` and matches the imported bank line like any other.

## 7. CoreGuard (Rule Zero)

- **G23** (migration 086, `coreguard.trg_g23_settlement`): batches and lines are never deleted; after posting, channel, reference, bank, dates, amounts and lines never change; status moves only draft → posted → banked and posted → reversed (once, with its reversal entry); a posted batch has its entry; CHECK `net_amount` = the section 3 formula; one live batch per (channel, reference); an order or credit note is in at most one live batch per line kind (partial unique index).
- Sentinel IDs: register-against-books checks belong to the A family, as CG-A13 (cheques) does. IDs set in the cross-document review of 2026-12-11: **CG-A18** and **CG-A19** (the reserved CG-L15/L16 are not used).
  - **CG-A18** (high), settlement register agrees with the books: each live batch's entry credits clearing by `clearing`, debits bank by `net`, fee by `fee_net`, input VAT by `fee_vat`; a reversed batch has a mirror reversal; per channel, clearing balance = open orders − unsettled refunds − open chargebacks. At 30 Apr 1210 is a **credit** of 5,310.00 (CN-0001 refunded before the May payout) and 1220 is 0; at 31 May both are 0.
  - **CG-A19** (warning), stale clearing: an item older than the channel's `overdue_days`; a clearing account with no channel; an order settled twice.
- Extended: **CG-T02** counts `fee_vat` of posted batches (with `fee_invoice_number`) as input VAT, otherwise E07's 126.00 has no purchase document. CG-S02 already covers 1201–1299. No guard is weakened.
- Financial surface: `packages/accounting/src/engine/settlement.ts`, `packages/db/src/schema/settlements.ts`, `apps/web/src/lib/settlement.ts`, `apps/web/src/lib/settlement-db.ts`, `apps/web/src/lib/settlement-import.ts`, `apps/web/src/app/actions/settlements.ts` (`packages/commerce/**` and migrations are already on it).

## 8. Tests

- Pure, `packages/accounting/test/settlement.test.ts`, written first: E06 (10,759.24 / 332.76), E14 (14,033.74 / 598.26 / 14,632.00), E07 (8,496.00 / 700.00 / 126.00), a chargeback, a negative net, an unmatched refund refused, a net off by 1 cent refused.
- CSV: `apps/web/test/settlement-import.test.ts` with fictional fixture files (comma and semicolon, LKR with thousands separators, refunds as negative rows).
- Database: G23 cases (change after post, double settle, delete) in `packages/auth/test/settlement-postgres.test.ts`; detectors for CG-A18/A19 in `packages/coreguard/test`.
- Golden: replay handlers for `gateway_settlement` and `courier_remittance` in `packages/coreguard/src/golden/replay.ts`; the seven events lose `requiresModule` and pass to the cent, with April and May trial balances unchanged (1100 at 30 Apr 1,252,212.64).

## 9. AgentBridge

New optional ability **Online settlements** (`settlement_read`, `settlement_propose`; job keys `agent_bridge.settlement_read` / `agent_bridge.settlement_propose`, Owner/Admin). Read: `list_settlement_channels` (clearing balance, oldest item, overdue count, `*Minor` cents), `list_unsettled_orders`, `list_settlement_batches`, `get_settlement_batch`. Propose: `draft_settlement_batch` writes a **Draft** batch from a report the user gave the assistant, with `drafted_by_agent`; a person matches, reviews and posts. No post, undo or channel-change tool.

## 10. ERP docs pages

`apps/web/content/docs/sales/online-settlements.mdx` (what it is, gateway and COD, set up a channel, import a report, enter a remittance, what it posts, refunds and chargebacks, mistakes and Undo); a section in `accounting/bank-reconciliation.mdx` (matching a payout); `developers/custom-website.mdx` (`payment.gatewayFee` is now booked by the settlement, not by the order); `developers/agentbridge.mdx` (the tools above).

## 11. Out of scope (later)

Live gateway or courier API connections (pulling payouts, tracking sync); marketplaces such as Daraz (seller-centre statements, commissions, their own returns); foreign-currency settlements (item 9); dispute handling for chargebacks; courier loss and damage claims; partial COD collection; partial shipments; moving POS card-terminal batches (1200, GC-005 E11) onto channels.

## 12. Decisions (owner, 2026-12-11)

Owner: "I will move with your recommendations based on standards of accounting and taxation in Sri Lanka. When there are two choices depending on the scenario, put a setting in the respective settings page for the company to choose." So each recommendation below is decided. Where Sri Lankan practice allows more than one approach, it is a **company setting** with the recommendation as the default. Settings are company data, are changed only by the owner or accountant, apply from the date they are saved (never re-posting the past), and are recorded in Activity.

| # | Decision | Fixed or setting | Default |
|---|---|---|---|
| 1 | First channels: PayHere by CSV import and a generic courier by manual entry. Koombiyo, Domex and Pronto presets follow when customers send sample files. | Fixed | — |
| 2 | No hard-coded CSV formats. The Bank Import Studio mapper is saved per channel, and presets are built only from real anonymised samples. | Fixed | — |
| 3 | VAT on fees | **Setting** per channel (rate), claimed only with the fee's tax invoice number | 0 % (golden, CA-Q2) |
| 4 | When an unsettled clearing balance is overdue | **Setting** per channel (days). A warning only. | Gateway: settle days + 3. Courier: 14 days after delivery. |
| 5 | When the sale is recorded | **Setting** per channel: prepaid at payment or at dispatch; COD at dispatch or at delivery | Prepaid at dispatch, COD at delivery (golden, CA-Q1) |
| 6 | Courier invoice | **Setting** per channel: netted in the remittance with its invoice number, or billed as a normal supplier bill | Netted when there is COD to net (E07); billed otherwise (E15) |
| 7 | Chargebacks go to a customer "returned payment" item in 1300 and are written off by credit note if lost | Fixed | — |
| 8 | Check IDs CG-A18 / CG-A19 | Settled in review | — |
| 9 | Fee tolerance | **Setting** per channel | Batch must equal the bank to the cent; a 1-cent-per-line warning against the agreed rate |
