# Cheque management — design (roadmap item 2)

> Owner decision 2026-12-08: build next, after expert certification. Golden company GC-010 (Gampaha Hardware) events E07, E11, E12 and E13b wait for it. Rule HW-03.

## What the business needs

Sri Lankan customers often pay with **post-dated cheques** (PDCs): the cheque is handed over today but carries a later date, and the bank will not pay it before that date. A cheque can also **bounce** (be dishonoured): the bank returns it, takes the money back out of the account and usually charges a fee, which the business recharges to the customer.

Rule HW-03 (golden key, CA questions CA-Q1, CA-Q2, CA-Q4):

1. A post-dated cheque is only written in the **cheque register** until its date. Nothing is posted: the customer still owes the invoice.
2. On or after the cheque date it is **deposited**: the receipt is recorded and allocated to the invoices (Dr bank / Cr customer).
3. If the bank returns it, the **dishonour** posts Dr customer / Cr bank for the cheque amount. The invoice stays settled by the receipt; the customer owes a new item, the **returned cheque** (CHQ-RTN-0001), which ages from the dishonour date.
4. The bank's fee is a bank charge (Dr bank charges / Cr bank). Recharging it to the customer is a **customer debit note** (DN-C-0001): Dr customer / Cr other income, no VAT in version 1 (recovery of a disbursement).
5. The customer later pays the returned cheque and the debit note like any invoice.

## Scope of version 1

In: cheques **received** from customers: register, deposit (with allocation to open invoices or on account), dishonour (with optional bank fee and recharge), cancel (cheque given back or replaced before deposit), the returned-cheque item, customer debit notes, reports and reminders of cheques due.

Out (later items, each with its own CHG): cheques **issued** to suppliers (PDCs given), a cheque printing layout, VAT on debit notes, bank clearing in two steps (deposited → cleared with an "uncleared cheques" account), re-presenting a dishonoured cheque as the same cheque (in v1 a re-presented cheque is recorded as a new cheque for the returned-cheque item).

## Data

New table `cheques` (migration `074_cheques.sql`, schema `packages/db/src/schema/cheques.ts`), tenant-scoped with RLS like every tenant table:

| Column | Meaning |
|---|---|
| `direction` | `received` (only value in v1; `issued` later) |
| `party_id` | The customer who gave it |
| `cheque_number`, `bank_name`, `branch` | As written on the cheque |
| `cheque_date` | The date on the cheque (may be later than today: post-dated) |
| `received_on` | When it was handed over |
| `amount` | Two decimals, more than 0 |
| `for_document_id` | The invoice it is meant for (optional, a hint for the deposit) |
| `status` | `pending` → `deposited` → `dishonoured`; `pending` → `cancelled` |
| `deposit_account_id`, `deposited_on`, `receipt_transaction_ids` | Set by the deposit |
| `dishonoured_on`, `dishonour_reason`, `dishonour_transaction_id`, `returned_document_id` | Set by the dishonour |
| `cancelled_on`, `cancel_reason` | Set by a cancel |
| `recorded_by_agent` | Name of the AI assistant that wrote it in the register, if one did |
| `version` | Optimistic lock |

Two new AR document types in `business_documents`:

| Type | Number | Posted as | Open balance |
|---|---|---|---|
| `returned_cheque` | `CHQ-RTN-0001` (never resets) | Dr 1300 customer / Cr the bank account the cheque was deposited to | The cheque amount until paid |
| `customer_debit_note` | `DN-C-0001` (never resets) | Dr 1300 customer / Cr an income account the user picks (default 4300 other income) | Its amount until paid |

Both count as AR invoice types everywhere a sales invoice does: receive payment, aging, statements, the Sentinel's AR checks (`AR_INVOICE_TYPES` in `packages/coreguard/src/constants.ts` and the app's lists).

## Postings

| Step | Journal | Document |
|---|---|---|
| Record a cheque | none | none |
| Deposit | through the existing receive-payment path: Dr bank / Cr 1300 per invoice allocated (or on account) | receipts |
| Dishonour | Dr 1300 customer / Cr deposit bank, memo "Cheque N dishonoured" | `returned_cheque` |
| Bank fee (optional, same form) | Dr 6600 bank charges / Cr deposit bank | none |
| Recharge fee (optional, same form or alone) | Dr 1300 customer / Cr income account | `customer_debit_note` |
| Cancel | none | none |

The posting builders are pure functions in `@bookone/accounting` (`chequeDishonourPosting`, `customerDebitNotePosting`) with their own tests.

## CoreGuard (Rule Zero)

**Guard G13 — cheque register** (database trigger on `cheques`, migration 074):

- A cheque is never deleted; it is cancelled.
- Party, number, bank, cheque date, amount and direction never change after it is written.
- Only these status moves: pending → deposited, pending → cancelled, deposited → dishonoured. Dishonoured and cancelled are final.
- A deposit needs the deposit account, date and at least one receipt, and the deposit date cannot be before the cheque date (the bank does not pay a post-dated cheque early).
- A dishonour needs its transaction, its returned-cheque document and a date not before the deposit.
- The same cheque (bank and number) cannot be in the register twice unless the earlier one was cancelled (unique index).

**Sentinel check CG-A13 — the cheque register agrees with the books** (error):

- A deposited or dishonoured cheque: its receipts exist, are not voided and add up to the cheque amount.
- A dishonoured cheque: its dishonour entry exists, is not voided and is for the cheque amount; its returned-cheque document is for the same customer and amount.
- A pending or cancelled cheque has no receipt and no dishonour.

Existing checks that now see the new documents: CG-A01/A02 (AR control = open documents), CG-A03, CG-A05 (control account side: debit for AR invoice types), CG-A08, CG-T01 (no VAT on these documents).

## Screens (Sales → Cheques)

Registry controls only (SelectField, TextField, AmountField, DateField, Button, Badge), calm-screen kit, `withFormPending`:

- **Register list** (`/sales/cheques`): tabs Pending, Due, Deposited, Returned, Cancelled; columns customer, cheque, bank, cheque date, amount, status (Badge). Due = pending with cheque date today or earlier. One primary action: "Record cheque".
- **Record cheque** (`/sales/cheques/new`): customer, number, bank, branch, cheque date, amount, for invoice (optional), received on.
- **Cheque page** (`/sales/cheques/[id]`): facts, history, and only the action that applies: Deposit (when due), Cancel (pending), Mark returned (deposited), and links to the receipt, returned-cheque item and debit note.
- **Deposit form**: bank account, date (not before the cheque date), allocation to the customer's open items (pre-filled with the invoice it was for).
- **Returned form**: date, reason (Insufficient funds, Account closed, Signature differs, Stopped by drawer, Post-dated/stale, Other), bank fee (optional), recharge fee to customer (yes/no, income account).
- **Customer debit note** (`/sales/debit-notes/new`): customer, date, amount, income account, reason. Also used alone (e.g. late-payment charge).

## AgentBridge

New optional abilities (job keys `agent_bridge.cheque_read`, `agent_bridge.cheque_write`), off until the owner turns them on for a connection:

| Tool | Ability | What it does |
|---|---|---|
| `list_cheques` | cheque_read | Register rows with status, filter by status and "due within N days" |
| `get_cheque_summary` | cheque_read | Counts and totals: pending, due today, overdue, returned and unpaid |
| `record_received_cheque` | cheque_write | Writes a pending cheque in the register (no journal), marked as recorded by the assistant. Deposit, dishonour and cancel stay with a person in BookOne |

## Golden replay

The four GC-010 events lose `requiresModule`. The driver maps `pdc_received` to the register, the E11 receipt to the deposit of the cheque due that day, `cheque_dishonoured` to the returned form, and `customer_debit_note` to the debit note. E16 (waiting on E12) runs and pays the two new items.

## Tests

- Accounting: posting builders (balanced, sides, accounts, refusals).
- CoreGuard: CG-A13 detector cases (each finding on a broken fixture, silent on a clean one), G13 database tests (each refused move, each allowed move, no delete, duplicate cheque).
- Auth database: golden replay of GC-010 with the four events, all Sentinel checks silent.
- UI: browser check of the register, record, deposit, returned and debit-note screens at 1920, 1366×768 and tablet, with the layout checklist.
