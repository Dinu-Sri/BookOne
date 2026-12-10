# Withholding tax on payments (roadmap item 3)

> Owner instruction 2026-12-10: "do everything up to the asset module stage at once". Golden: GC-006 E12x, E12, E20, E22 (rule IT-06).
> Status: built in v2.52.0; checked on staging and completed (IRD schedule, supplier tab, menu fix) in v2.58.0. Rates and thresholds are company data, not code: the accountant sets them per supplier.

## 1. What it is

When a company pays some suppliers (in Sri Lanka, for example, a resident individual paid service fees above LKR 100,000 in a month), it must keep part of the payment (5 %), pay that part to the Inland Revenue Department (IRD) by the 15th of the next month, and give the supplier a certificate. BookOne:

1. remembers, per supplier, the rate, the monthly threshold and what the deduction is for;
2. on **Pay suppliers**, works out the tax to keep and refuses a payment that keeps the wrong amount;
3. posts the payment as Dr Accounts payable (full bill) / Cr bank (paid) / Cr Withholding tax payable (kept);
4. keeps a register of deductions with a certificate number, and a **Pay to the IRD** action that clears one month.

## 2. Data

- `parties` gains `wht_rate_bp` (integer basis points, null = no withholding), `wht_threshold` (numeric, monthly, default 0) and `wht_kind` (text shown on the certificate, e.g. "Service fees to a resident individual").
- `purchase_settings.wht_account_code` (default `2180`). The account is created on first use as a current liability "Withholding tax payable".
- New table `withholding_deductions` (migration 077): tenant, `payment_transaction_id` (unique), `party_id`, `document_id` (the bill), `deducted_on`, `month` (YYYY-MM), `gross_amount`, `rate_bp`, `amount`, `kind`, `certificate_number` (WHT-YYYYMM-0001 per tenant), `remittance_transaction_id`, `remitted_on`, `remittance_reference`, `created_by`, `created_at`. Row-level security like every tenant table.

## 3. The rule (pure, `apps/web/src/lib/withholding.ts`)

For a supplier with a rate, in the calendar month of the payment date:

- `monthGross` = full amounts of this supplier's bills paid earlier in the month (payments not reversed) + this payment's full amounts;
- if `monthGross` ≤ threshold, nothing is kept;
- otherwise tax to keep now = round(rate × `monthGross`, 2) − tax already kept this month, never below 0 and never above this payment. So the month that crosses the threshold catches up the earlier payments, as the IRD expects for monthly aggregates.

The kept tax is split over the bills of the payment in proportion to their amounts (last bill takes the cents). The form shows it; the server works it out again and refuses a payment whose kept tax differs: *"Payment to a resident individual service provider above LKR 100,000 in the month needs 5 % WHT (LKR 7,500.00). Nothing is posted."* (the wording uses the supplier's own kind, rate and threshold).

## 4. Postings

| Event | Dr | Cr |
|---|---|---|
| Pay a bill of 150,000 keeping 7,500 | 2100 Accounts payable 150,000 (supplier) | bank 142,500; 2180 Withholding tax payable 7,500 |
| Pay the IRD for May | 2180 7,500 | bank 7,500 |

The bill is settled by the full 150,000 (allocation = gross), so the supplier's balance, aging and statements are right. A payment with tax kept can be reversed (Undo) only while its month is not paid to the IRD.

## 5. States

A deduction is **To pay to the IRD** until its month is paid, then **Paid to the IRD** (date and reference). Reversing the payment makes the deduction **Reversed** (shown, not counted).

## 6. Screens

- Supplier form: section **Withholding tax** — "Keep tax from payments" switch, rate %, monthly threshold, what it is for.
- **Pay suppliers**: under the bills, for a supplier with withholding: "Tax kept (5 %)" and "Paid to supplier", recalculated when the date or amounts change.
- **Purchase → Withholding tax** (`/purchase/withholding`, tabs since v2.58.0): months and the month's kept / paid / to pay in the head; tabs **Tax kept** (deductions, certificate links), **Pay the IRD** (bank account, date, IRD reference), **IRD schedule** and **What it posts**. A printable certificate per deduction shows the basis (payment, month paid, month kept).
- **IRD schedule** (v2.58.0): one line per supplier for the month (TIN, NIC, address, nature, rate, paid in the month, tax kept, certificates) and totals, as `/purchase/withholding/schedule?month=` (print) and `/api/withholding/schedule?month=` (CSV). Pure: `withholdingSchedule`, `withholdingScheduleCsv` in `lib/withholding.ts`. Suppliers with neither TIN nor NIC are named.
- Supplier settings are the **Withholding tax** tab of the vendor form (v2.58.0).

## 7. CoreGuard (Rule Zero)

- **G16** (migration 077, `coreguard.trg_g16_withholding`): a deduction is never deleted; its payment, supplier, bill, dates, amounts, rate and certificate never change; the remittance is written once (with its date) and never changes.
- **CG-T03** (high): (a) each deduction of a live payment has a credit on the withholding account in that payment's entry equal to its amount, and the entry's bank credit + kept tax = its payables debit; (b) a remittance entry debits the withholding account by the sum of the deductions it paid; (c) a payment entry that credits the withholding account has a deduction.
- Financial surface: `apps/web/src/lib/withholding.ts`, `packages/db/src/schema/withholding.ts`.

## 8. AgentBridge

Read only: `list_withholding` (deductions of a month, kept / paid / to pay) under the existing purchase read ability. No tool keeps tax, pays the IRD or changes supplier rates.

## 9. Out of scope (later)

WHT on receipts from customers (tax certificates received), several rates per supplier, filing the schedule online with the IRD (the CSV is the hand-over), WHT on payroll (APIT is payroll), foreign-supplier WHT with tax treaties.
