# CHG-20261226: Payouts, and website orders with VAT-exempt goods (roadmap 8 and 17)

Status: done, v2.105.0. Design: `docs/ECOMMERCE_SETTLEMENT_DESIGN.md`. Asked by the owner on 2026-12-26 ("continue online shop works").

## What

- **E-commerce → Payouts.** Each payment gateway and courier has a channel with its own clearing account (1201 to 1299). *Awaiting* shows what it still owes and what is late. *Enter payout* takes the gateway's or courier's report (CSV or Excel), picks the matching orders, and asks for the fee, its VAT and what the bank received; the three agree to the cent or it cannot be saved. A draft shows its entry before it posts. A posted payout is undone once, with the opposite entry, unless the bank line is matched.
- **Cash on delivery:** marking an order delivered moves its money from the customer to the courier, when the shipment's courier has a channel.
- **Chargebacks:** the customer owes the amount again (a debit note) and it comes off the gateway's next payout.
- **Orders that mix taxed and exempt goods** charge VAT on the taxed part only and post as a commercial invoice. They were held before.

Example: a card order of 1,298.00 is paid. PayHere pays 1,259.06 four days later. The payout posts 1,259.06 to the bank and 38.94 to bank charges, and the clearing account is back at 0.

## Older faults found and fixed

1. A return of a VAT-exempt item from a bill that also held taxed items gave back VAT that was never charged.
2. A web order's money-only refund was not posted. It now posts to Sales Returns at exactly what the customer gets, off each department of the sale by its share, with the VAT share of the sale.
3. A web order's return with restock was refused ("exceeds the remaining quantity"), because the return named the product by its code and the invoice by its name. The return now takes the wording of its line of the sale.

## CoreGuard impact (Rule Zero)

- **Guard G23**, new, migration `123_settlements.sql`: a payout adds up to the cent, an order is paid out once, a posted payout never changes, a clearing account has one channel.
- **CG-A18** (high): payouts match their entries and what waits in clearing is explained by open orders. **CG-A19** (warning): money is overdue.
- **CG-T02** revision 3 (input VAT of a payout's fee), **CG-A05** revision 4 (debit notes), **CG-T06** revision 3 (mixed orders).
- Golden company GC-005: every event posts; none waits for a feature. Events E07, E08, E10 and E11 run through the real actions.
- CoreGuard 2.49.0.

## Differences from the design

- The migration is 123, not 085 or 086. "In the bank" is worked out from the bank reconciliation, not stored.
- The screens are `/ecommerce/payouts`. There is no courier transit location: dispatch does not move stock.

## Not built

- AI tools for payouts. Reading PayHere's or a courier's own API: payouts are entered from their report.
- The tax status of a product at the time of sale is not stored. If a product changes from taxed to exempt after a sale, a return uses the invoice's own VAT share.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- `ScreenTabs`, registry fields, `PagedTable` (10 rows), `withFormPending`; an own page for the form; one primary button per screen.
- New classes `.stl-*` use existing colours. Shared consumers: `nav-suites.ts`, `nav-hints.ts`, `nav-access-aliases.ts`.
- UX refs: none; QA baselines unchanged. Layout checked at 1920, 1366 and 768.

## Tests and checks run

See `CHG-20261226-shop-cards-and-domains.md`; the results are for both changes.
