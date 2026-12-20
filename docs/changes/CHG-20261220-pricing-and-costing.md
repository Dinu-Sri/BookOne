# CHG-20261220-pricing-and-costing — Pricing and costing record (PC-1) and calculator

Status: done, v2.80.2.

- Author/agent and date: Claude (Opus 5.5), 2026-12-20. Owner: "can you record all those pricesing and our profit marigins and costing strategy. so in anytime in future, we can study it, versioned it, add more expences, calculate it to more accurate and sell. also price our system according to the calculations we did now".
- Product version: 2.80.1 → 2.80.2, base c6a153c. No migration; no product code changed. CoreGuard unchanged (2.29.1).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What changed

- `docs/pricing/PRICING_AND_COSTING.md` (version PC-1): how to update it, assumptions, costing strategy, price list with the product settings that go with it, the generated numbers (fixed costs, cost per company, what each kind of customer leaves, break-even, add-ons, AI packs, growth), decisions and open points, change log.
- `docs/pricing/cost-model.json`: every input (costs, exchange rate, unit costs, customer mix, prices, growth steps), versioned.
- `scripts/pricing/calc.mjs` and `pnpm pricing:calc` (`-- --write` regenerates the document's section between `<!-- calc:start -->` and `<!-- calc:end -->`). Plain Node, no dependencies.

## Applied to the live system (Control Room → AI → Defaults, by the operator's session, 2026-12-20)

- Monthly AI allowance for a company with full access: 1,000 → 500 credits (from the next month's allowance; this month's lots are unchanged, as lots never change size).
- LKR for one US dollar (AI pricing): 300 → 335 (market about 333; at 300 AI was priced about 10 % under cost, making the 1.5 markup about 1.35).
- Not changed: licence, add-on, wholesale and pack prices (kept as designed); VAT 18 % (left for the owner: set 0 until BookOne is VAT-registered); How to pay (empty; needs the owner's bank details).

## CoreGuard impact

- None: documentation and a script outside the product; the live changes are existing Control Room settings within their guarded ranges (G24 allows any allowance ≥ 0, markup 1–10).

## Tests and checks run

- `pnpm pricing:calc` and `-- --write`: tables generated (fixed costs LKR 11,692 a month; blended LKR 6,689 kept per licence; break-even 2 / 40 / 77 customers).
- `pnpm lint`, `pnpm typecheck`; gate `--base c6a153c`.
- Live: the AI Defaults page reloaded showing allowance 500, rate 335, markup 1.5.

## Noticed, not fixed here

- Control Room → AI ignores `?tab=defaults` and opens on Overview (other Control Room screens honour `?tab=`).

## Follow-up, v2.80.3 (PC-2): no VAT

- Owner: "Not registered, set 0". Live Control Room → Billing → Settings → VAT on BookOne's prices: 18 → 0 (reloaded: 0).
- Recorded as PC-2 in the pricing record and cost model; tables regenerated.
- Found: VAT on BookOne's invoices actually follows the billing company's own sales VAT settings (`vat_registered`), not the Control Room figure; the billing company is not chosen yet on live. Recorded as an open point. The "+ VAT" labels still print at 0 % (Subscription page, AI packs, Control Room header): product fix for the next release.
