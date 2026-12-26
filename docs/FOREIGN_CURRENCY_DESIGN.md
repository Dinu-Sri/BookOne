# Foreign currency (roadmap item 9)

> Written 2026-12-26 for the bundle "deferred revenue and foreign currency" (owner: "once push, you can start next full bundle"). Status: **built in v2.106.0**. Section 10 says where the build differs.
> Golden: GC-006 E04, E14, E15, E18, E19, E23 (rule IT-04) and GC-008 E02, E07, E12, E13, E14, E16 (rule GA-01). Standard: LKAS 21.

## 1. What it is

The books stay in LKR. A sales invoice or a purchase bill may be written in another currency with the rate of its day. BookOne:

1. posts it in LKR at that rate and remembers the foreign amount still open;
2. on payment, takes the foreign amount and the rate of the payment day, clears the invoice at the rate it was posted at, and posts the difference as an exchange gain or loss;
3. at month end, revalues what is still open, and takes the revaluation back on the first of the next month.

Example (GC-006): on 20 May an invoice of USD 1,500.00 at 303.00 posts LKR 454,500.00. At 31 May the rate is 305.00, so 3,000.00 is an unrealised gain, reversed on 1 June. On 25 June the customer pays USD 1,500.00 at 301.00 = 451,500.00: the invoice is cleared at 454,500.00 and 3,000.00 is a realised loss.

## 2. Data (migration 126; 125 is deferred revenue)

- `business_documents`: `currency` exists; new `fx_rate numeric(18,6)` (LKR for one unit) and `fx_total numeric(18,2)`. Both empty for an LKR document. `business_document_lines.fx_unit_price numeric(18,4)`.
- `fx_settlements`: tenant, document, payment entry (unique), `fx_amount`, `rate`, `carrying_amount` (LKR cleared from the invoice), `cash_amount`, `difference` (signed: gain positive), reversed by.
- `fx_rates`: tenant, currency, date, rate, who. One rate per currency and day; it pre-fills forms and the revaluation.
- `fx_revaluations` and `fx_revaluation_lines`: month, currency, rate, the entry and its reversal; per document the open foreign amount, carrying amount, value at the closing rate and difference.
- Accounts made on first use: `4600` Exchange gains and losses, `1305` Receivables - exchange revaluation, `2105` Payables - exchange revaluation.

## 3. The rule (pure, `packages/accounting/src/engine/foreign-currency.ts`, integer cents)

- `toLkr(foreign, rate)`: rounded to the cent, half away from zero.
- Document: each line's LKR total is its foreign total at the rate; VAT is worked out in LKR on the LKR amounts, as the IRD needs.
- Settlement of foreign amount `f` of an open `F` carried at `C`: the invoice is cleared by `round(C × f / F)`, and the **last payment clears all that is left**, so no cent stays open. Difference = cash − cleared for a customer, cleared − cash for a supplier.
- Revaluation: `round(F × closing rate) − C` for each open document.

## 4. Postings

| Event | Dr | Cr |
|---|---|---|
| Invoice USD 1,500.00 at 303.00 | 1300 454,500.00 | 4000 454,500.00 |
| Month end at 305.00 | 1305 3,000.00 | 4600 3,000.00 |
| First of the next month | 4600 3,000.00 | 1305 3,000.00 |
| Paid at 301.00 | bank 451,500.00; 4600 3,000.00 | 1300 454,500.00 |
| Bill USD 10,000.00 at 300.00 | 5100 3,000,000.00 | 2100 3,000,000.00 |
| Paid at 301.00 | 2100 3,000,000.00; 4600 10,000.00 | bank 3,010,000.00 |

The revaluation and its reversal are saved together, so a revaluation can never be left standing. Revaluation accounts carry no party: ageing and statements stay at the invoice's own amount.

## 5. Screens

- **Sales invoice, export invoice, purchase bill, import purchase:** a *Currency* field. Any currency but LKR shows *Rate* (LKR for 1 USD, filled from the last rate saved) and an LKR total under the foreign total. An LKR company never sees more than the one field, and only when foreign currency is switched on in Company settings.
- **Receive Payments, Pay Vendors:** a foreign invoice shows its open foreign amount; the person types the foreign amount and the rate, or the LKR the bank received. The gain or loss is shown before saving. One currency for each payment.
- **Accounting → Foreign currency:** tabs *Open* (what is owed in each currency), *Rates*, *Month end* (preview, post, undo the newest) and *Gains and losses*.
- Prints show the document's currency, the rate and the LKR total.

## 6. CoreGuard (Rule Zero)

- **G34** (migration 126): a posted document's currency, rate and foreign total never change; an LKR document has neither rate nor foreign total; settlements are never changed or deleted, and never add up to more than the document; the settlement's cash, cleared amount and difference agree with its entry; one live revaluation for a month and currency, saved with its reversal dated the first of the next month.
- **CG-A20** (critical): the exchange entry of a settlement differs from its record; a foreign document paid off in one currency but open in the other; a payment of a foreign document without its settlement record.
- **CG-A21** (critical): the balance of 1305 or 2105 is not the sum of revaluations still standing on that day.
- **CG-A22** (high): a closed month has foreign documents open at its end and no revaluation.
- Closing a month refuses while its revaluation is missing, as it does for depreciation.

## 7. Decisions

Choices with more than one accepted practice are company settings with the recommendation as the default (owner rule).

| # | Choice | Kind | Default |
|---|---|---|---|
| 1 | Use foreign currency | Setting | Off |
| 2 | Month-end revaluation | Setting: every month, or only at the year end | Every month |
| 3 | Rates | Typed by the company. No automatic feed: the source (Central Bank, own bank, Customs) is the company's choice | Typed |
| 4 | Exchange difference on stock purchases | Fixed: to 4600, never into the cost of stock (LKAS 21) | n/a |
| 5 | Credit note of a foreign invoice | Fixed: at the invoice's own rate | n/a |

## 8. Not in this release

Bank accounts kept in a foreign currency, advances in a foreign currency, foreign currency at the till, on orders and quotations, loans, automatic rates, cheques in a foreign currency, contracts that fix a rate (hedging).

## 9. Questions for the accountant

1. Which rate does the IRD accept for VAT on a local supply invoiced in foreign currency?
2. May a small company revalue only at the year end when it also makes interim reports for its bank?

## 10. As built (v2.106.0)

- `business_documents` also keeps `fx_tax`, `fx_discount` and `fx_charges`, and a line its `fx_discount`, so a document is shown and printed exactly as entered.
- The settings are on Accounting → Foreign currency → Settings, beside the work, not in Company settings.
- A revaluation is not undone by hand. The month is valued again: only the change is posted, and a document paid since is taken off.
- A payment may name one LKR amount moved by the bank instead of a rate; the rate is then worked out from it.
- A credit note is worked out in LKR from its invoice, at the invoice's rate. Money given back for a credit note of a paid foreign invoice is an LKR refund.
- Refused with a message: withholding tax on a foreign bill, a cash sale or cash purchase in another currency, and clearing a foreign document from an advance, a cheque, a rebate or a deposit.
- Customs duty is not on the bill of a foreign supplier; it is paid in LKR on its own bill.
