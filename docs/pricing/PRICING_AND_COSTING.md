# BookOne pricing and costing

**Version PC-2, 2026-12-20.** Owner: Dinu. Prepared with Claude (Opus 5.5).

This is the record of what BookOne costs to run, what it charges, what it keeps and why. It is versioned: every change of a cost, a price or an assumption gets a new version (PC-2, PC-3 …) and a line in the change log at the end.

- **Inputs:** [`cost-model.json`](cost-model.json): every cost, price, exchange rate and assumption, in one place.
- **Calculator:** `pnpm pricing:calc` prints the tables; `pnpm pricing:calc -- --write` also rewrites the generated section of this document. Own code, no dependencies (`scripts/pricing/calc.mjs`).
- **Where the prices live in the product:** Control Room → Billing → Prices (licence and add-ons, each with an effective date; a price is never edited, a new one is added), Control Room → Billing → Settings (VAT, trial days), Control Room → AI → Defaults (markup, allowances, LKR for one US dollar). The product design is `docs/PARTNER_PROGRAMME_DESIGN.md` sections 6.5–6.7.

## 1. How to update it

1. Change the numbers in `cost-model.json`, raise its `version` and `asOf`.
2. Run `pnpm pricing:calc -- --write` and read the new tables.
3. Add a line to the change log (section 7) saying what changed and why; update sections 2–6 if the strategy changed.
4. If a selling price changes, add the new price in Control Room → Billing → Prices with its effective date (customers see it from that date; earlier invoices keep theirs), and say so in the change log.
5. Commit with the product's usual routine (version bump, change record).

Review it at least every three months, and at once when: the exchange rate moves more than 5 %, a provider changes its prices, the server mix changes, or real figures replace an assumption (customers per server, AI use, share of referred and card customers).

## 2. Assumptions (since PC-1)

| Assumption | Value | Replace with |
|---|---|---|
| Exchange rate | LKR 333 for 1 USD (mid-December 2026) | the month's mid-market rate |
| Companies per pair of VPS | 200 small businesses | a load test or production monitoring |
| Storage per company, with backups | 2 GB | R2 usage ÷ companies |
| AI allowance used | 30 % typical, 100 % worst | AI usage per company (Control Room → AI → Companies) |
| Customers referred by a partner | 50 % | attributions ÷ paying companies |
| Customers paying by card | 50 % | payments by method |
| Card fee | 3 % | the payment provider's actual rate |
| Owner's pay (target) | LKR 250,000 a month | the owner's decision |

Not in the model yet (add them as they start): accounting and audit fees, company registration, a payment gateway's monthly fee, marketing, support staff, office, hardware, taxes on profit. Sri Lanka VAT and income tax are for the accountant to confirm.

## 3. Costing strategy

- **Fixed costs are tiny; people are the cost.** Servers, storage and the domain are under LKR 12,000 a month. Break-even is decided by what the owner and any staff are paid, so the price is set from that, not from server costs.
- **Price by value, not by cost.** One licence with everything included (accounting, sales, purchase, stock, POS, tax, website) at LKR 7,500 a month, under Xero and QuickBooks in rupees. A yearly price (two months free) brings cash forward and saves card fees.
- **Variable costs that matter, in order:** partner commission (15 % of referred customers' licence and add-ons, before VAT), the free AI allowance, card fees. Servers and storage are a few tens of rupees per company.
- **AI is sold, not given.** The allowance is a taste (500 credits a month); more is bought in packs. Credits are priced at the provider's cost × 1.5, converted at a rate set in Control Room that is kept at or above the market rate, so a weaker rupee never turns AI into a loss.
- **Partners are paid from margin.** Referrers earn 15 % for as long as the customer pays; resellers buy at the wholesale price (5,000) and sell at the public price. Both leave BookOne well over 75 % of the price.
- **Complimentary companies are a cost.** Each costs about LKR 36 a month in servers and storage plus whatever AI allowance it uses. Keep the list short and reviewed.
- **Grow servers with customers.** Add a VPS for roughly every 100 companies beyond 200 and give the database a larger server first; server cost stays near 1 % of revenue.

## 4. Price list (PC-2; BookOne is not VAT-registered, so these are the full prices)

| Product | Public, month | Public, year | Wholesale (partners), month | Wholesale, year |
|---|---:|---:|---:|---:|
| BookOne licence (one company, everything included) | 7,500 | 75,000 | 5,000 | 50,000 |
| Extra company on the licence | 3,750 | 37,500 | 2,500 | 25,000 |
| Extra website | 2,500 | 25,000 | 1,650 | 16,500 |

| AI credits pack (one-off, valid 12 months) | Credits | Price |
|---|---:|---:|
| Small | 1,000 | 1,000 |
| Medium | 5,000 | 5,000 |
| Large | 10,000 | 10,000 |

Product settings that go with the prices:

| Setting | PC-1 value | Where |
|---|---|---|
| Free trial | 14 days, 300 AI credits | Billing → Settings; AI → Defaults |
| AI allowance for a company with full access | 500 credits a month | AI → Defaults |
| AI markup | 1.5 | AI → Defaults |
| LKR for one US dollar (AI pricing) | 335 (this month's rate rounded up to the next 5) | AI → Defaults |
| Partner commission (referrers) | 15 %, 45-day hold | Referral Terms, Control Room → Partners → Terms |
| VAT on BookOne's prices | 0 (not VAT-registered); the billing company must also be not VAT-registered in its own sales settings, because invoices follow that company's VAT | Billing → Settings; the billing company's Sales settings |

## 5. The numbers

The tables below are generated from `cost-model.json`; do not edit them by hand.

<!-- calc:start -->
Generated by `pnpm pricing:calc` from `cost-model.json` PC-2 (2026-12-20), 1 USD = LKR 333. Prices before VAT.

### Fixed costs a month

| Item | Quantity × price | LKR / month |
|---|---|---:|
| Claude subscription (development) | 1 × USD 20 / month | 6,660 |
| Contabo Cloud VPS 4 (4 vCPU, 8 GB RAM, 100 GB SSD) | 2 × USD 6.93 / month | 4,615 |
| Cloudflare R2 storage | 1 × USD 0 / month | 0 |
| Domain | 1 × LKR 5000 / year | 417 |
| Email sending (Resend) | 1 × USD 0 / month | 0 |
| **Total** |  | **11,692** |

### What one company costs a month

| Cost | LKR | Basis |
|---|---:|---|
| Server share | 26 | 2 × USD 7.7 for 200 companies |
| Storage and backups | 10 | 2 GB × USD 0.015 |
| AI allowance, typical use | 100 | 500 credits × 30.0% used ÷ markup 1.5 |
| AI allowance, all used | 333 | 500 credits ÷ markup 1.5 |
| Card fee, if paid by card | 225 | 3.0% of 7,500 |
| Partner commission, if referred | 1,125 | 15.0% of 7,500 |

### What BookOne keeps from one licence (LKR 7,500 a month)

| Customer | Keeps, typical AI use | Margin | Keeps, all AI used |
|---|---:|---:|---:|
| Came on its own, bank transfer | 7,364 | 98.2% | 7,131 |
| Came on its own, card | 7,139 | 95.2% | 6,906 |
| Referred by a partner, bank transfer | 6,239 | 83.2% | 6,006 |
| Referred by a partner, card | 6,014 | 80.2% | 5,781 |
| **Blended** (50.0% referred, 50.0% by card) | **6,689** | **89.2%** | 6,456 |
| Partner wholesale (LKR 5,000) | 4,789 | 95.8% |  |

Yearly licence LKR 75,000 = LKR 6,250 a month, 16.7% below twelve monthly payments.

### Break-even

| Target | Cost to cover a month | Paying customers needed |
|---|---:|---:|
| Running costs only | 11,692 | **2** |
| Plus owner's pay (target) (250,000) | 261,692 | **40** |
| Plus a second developer (later) (250,000) | 511,692 | **77** |

### Add-ons

| Add-on | Price a month | Costs (blended) | Keeps | Margin |
|---|---:|---:|---:|---:|
| Extra company on the licence | 3,750 | 473 | 3,277 | 87.4% |
| Extra website | 2,500 | 243 | 2,257 | 90.3% |

### AI packs (markup 1.5, BookOne converts at LKR 335 for a dollar: effective markup 1.51)

| Pack | Price | Provider cost | Card fees (blended) | Keeps | Margin |
|---|---:|---:|---:|---:|---:|
| ai_pack_small | 1,000 | 663 | 15 | 322 | 32.2% |
| ai_pack_medium | 5,000 | 3,313 | 75 | 1,612 | 32.2% |
| ai_pack_large | 10,000 | 6,627 | 150 | 3,223 | 32.2% |

### Growth (before anyone is paid)

| Customers | Servers | Revenue a month | Costs a month | Profit a month | Margin |
|---|---:|---:|---:|---:|---:|
| 10 | 2 | 75,000 | 19,492 | 55,508 | 74.0% |
| 50 | 2 | 375,000 | 50,892 | 324,108 | 86.4% |
| 200 | 2 | 1,500,000 | 168,640 | 1,331,360 | 88.8% |
| 500 | 4 | 3,750,000 | 409,265 | 3,340,735 | 89.1% |
| 1,000 | 8 | 7,500,000 | 812,017 | 6,687,983 | 89.2% |
<!-- calc:end -->

## 6. Decisions and open points

- **Decided (PC-1):** keep the licence, add-on, wholesale and pack prices as built; AI allowance 500 credits a month (was 1,000); convert AI costs at LKR 335 for a dollar (was 300, which priced AI about 10 % under cost).
- **Decided (PC-2): no VAT.** BookOne is not VAT-registered; VAT on its prices set to 0 in Control Room (2026-12-20). Revisit when yearly turnover nears the VAT registration threshold; the accountant confirms the threshold and income tax.
- **Open: billing company.** Control Room → Billing → Settings → Billing company is not chosen yet, so no BookOne invoice can be issued. Choose BookOne's own company and keep it *not* VAT-registered in its Sales settings: invoices take their VAT from that company, not from the Control Room figure.
- **Open: "+ VAT" labels.** The Subscription page, the AI pack list and Control Room still print "+ VAT" after prices even at 0 %; they should show only when VAT applies (product fix).
- **Open: How to pay.** Control Room → Billing → Settings → How to pay is empty; customers need bank details or a payment link before the first invoice.
- **Open: welcome offer.** A 20 % discount for the first 3 months for new customers was discussed for the payout release; if adopted, add it here with its cost (LKR 1,500 a month for 3 months per customer).
- **Watch:** the Claude subscription may need a heavier plan while building quickly; Contabo returns to USD 7.70 a server after the 24-month term.

## 7. Change log

| Version | Date | What changed and why |
|---|---|---|
| PC-2 | 2026-12-20 | BookOne is not VAT-registered: VAT on its prices 0 (was 18 %); prices are now the full amounts customers pay. No other number changed. |
| PC-1 | 2026-12-20 | First costing. Fixed costs LKR 11,692 a month (Claude USD 20, 2 × Contabo VPS 4 at USD 6.93, R2 free tier, domain LKR 5,000 a year). Prices kept as designed (licence 7,500 / 75,000; wholesale 5,000; extra company 3,750; extra website 2,500; AI packs at LKR 1 a credit). AI allowance cut to 500 credits and the AI exchange rate raised to 335. Break-even: 2 customers for running costs, about 40 with the owner paid LKR 250,000. |
