# Moving a running business into BookOne: design

Written 2026-12-24 at the owner's request. Roadmap item 18.

**Decision (owner, 2026-12-24): fill in the past in date order.** A business starts BookOne at its last year end with the quantities it had then, enters purchases and sales month by month up to today, keeps using paper until it has caught up, and then counts items a few at a time with the existing stocktake. This needs only small additions that help every company (section 10, releases S1 to S4). **S1, the opening stock date, is built in v2.94.0.**

The item-by-item mode of sections 3 to 6, 8 and 9 is **parked**. It changes the shared code of sales, purchases and POS, so it waits until a business cannot work out its opening quantities. Conditions if it is ever built: off by default and chosen during setup; no page, label or warning for other companies; existing and imported products stay live unless the mode is on; every existing test and golden company gives the same result with the mode off.

## 1. The problem

A business that already trades wants to start using BookOne part way through its year. Typical case (an art-material shop, about 100 items, not VAT-registered):

- its accounts are final up to the last year end, but the closing stock in them was an estimate;
- since then it has bought and sold goods, with sales on paper invoices that list the items, and a bank statement;
- it cannot stop and count everything at once. It can count **one item at a time, over days or weeks**, while it keeps selling.

BookOne assumes the opposite: every item has a correct quantity on one opening day.

## 2. What BookOne does today

Read from the code at v2.93.0.

| Need | Today |
|---|---|
| Add 100 products | One at a time (**Inventory → Products → New**). No CSV or Excel product import was found |
| Opening quantity | Only while creating the product, Dr 5100 / Cr 3000. Before v2.94.0 it was always dated the day it was entered; since v2.94.0 it has its own date |
| Opening balances | Any date, any accounts, must balance (`actions/opening-balances.ts`). Money only, no quantities |
| Sell an item that is not counted | A product line always moves stock. The only way round is a free-text line, which has no product, so sales by item are lost |
| Count one item | Stocktake "Selected products" or "Spot check", but it **holds the whole location** while counting (guard G14), and differences post to a loss or surplus account, which is wrong for a first count |
| Enter an old purchase late | Refused when a later sale of that product exists (`commercial-docs.ts`) |
| Correct or close with a journal | No general journal entry screen was found |

## 3. The item-by-item mode (parked)

**Each item goes live on its own day: the day it is counted.** Until then BookOne knows the product but not its quantity.

| Item state | Sales and purchases | Stock and cost |
|---|---|---|
| **Not counted yet** | Can be sold and bought by name on every document. Units are remembered | No quantity shown, no stock movement, no cost of sales |
| **Counted (live)** | Normal | Normal: stock, FIFO lots, cost of sales |

The value of all stock that is not yet live sits in one asset account, **Stock before BookOne** (proposed code 5170).

| Event | Debit | Credit |
|---|---|---|
| Opening stock from the last accounts | 5170 | 3000 (inside the opening balances) |
| Purchase of goods for an item not counted yet, dated from the start date | 5170 | Payables or bank |
| Item counted: quantity × unit cost | 5100 | 5170 |
| Closing, when every item is counted | 5000, and the difference (section 6) | 5170, to zero |

No opening quantity is credited to equity a second time, so nothing is counted twice.

## 4. Counting one item (the daily job)

**Inventory → Move-in** lists the items in tabs **To count**, **Counted** and **All**, ten a page, with search and scan. It works on a phone.

1. Find the item, press **Count**.
2. Enter **good** and **damaged** quantity. Zero is a count; blank is not.
3. Enter the **unit cost** with freight and duty. It is filled from the import or the last purchase when known. For a business that is not VAT-registered, VAT paid on the goods is part of the cost.
4. BookOne asks: **"Is anything you counted already sold, or sold but not entered?"** and lists that item's documents dated today, so the person says which goods had left the shelf.
5. Save. The item is live from that moment. Only this product is locked while saving; the shop keeps selling.

Rules:

- **The count moment decides, not the time of typing.** A document for goods that left or arrived before the count never moves stock, even if typed weeks later. A later one always does.
- A document dated on the count day, and one back-dated to before it, shows which side of the count it falls on before saving.
- An item kept in several places is counted at each place in one go. It goes live only when every place has a number.
- Damaged units go to the quarantine place, as in a stocktake.
- A count is never edited. A wrong count is undone while the item has not moved since, and counted again. After that a normal stocktake corrects it.
- Items not counted yet are not offered on websites or to connected shops, and are left out of ordinary stocktakes.
- POS sells an uncounted item and shows a small "Not counted yet" label.

## 5. Bringing in products and past documents

**Product import (CSV and Excel).** Code, name, category, brand, unit, barcode, selling price, unit cost, VAT treatment. Upload, match columns, preview, fix, import. Duplicate codes are refused with the row number. Imported items are normal products. An optional opening quantity, date and place for each row posts opening stock exactly as the product form does. (Only in the parked mode do they start as **Not counted yet**.)

**Past sales.** Paper invoices are entered with their items, **original date and original paper number**. Two ways: a fast entry screen (date, number, customer, items, how it was paid), and a CSV import with one row per item. BookOne does not issue a new number for an invoice already given to a customer. The same paper number twice is refused.

**Past purchases.** Same treatment, including import purchases with freight and duty.

**Bank.** The existing bank import and reconciliation stays. Past sales must match bank lines, not be created again from them. The Move-in page shows bank receipts with no sale and sales with no receipt.

## 6. Closing the move-in

When every item is counted, BookOne shows the result for each item and in total. Example in LKR:

| | Amount |
|---|---|
| Opening stock in the last accounts (an estimate) | 1,000,000 |
| + Purchases before each item was counted | 600,000 |
| − Counted stock moved to 5100 | 900,000 |
| = Left in 5170 | **700,000** |
| of which units sold before the count × unit cost | 640,000 |
| Difference | **60,000** |

The 640,000 is cost of sales. The 60,000 is stock the last accounts showed that cannot be explained by sales: the opening estimate was too high, or goods were lost, damaged or not billed.

**BookOne does not decide what the difference is.** The person closing chooses, with their accountant: loss or cost of this year, or a correction of last year's accounts (which may also mean amending a tax return). The reason is required and kept. The closing entry then clears 5170 to zero, and the move-in is final.

For each item the same sum gives a check on the estimate: *counted + sold before − bought before = stock on the start date*. A negative answer means a missing purchase or a sale entered twice, and is listed for fixing.

Until closing, profit reports say: **"Provisional: N items are not counted yet, so cost of sales is not complete."** Closing is expected before the financial year ends.

## 7. General journal

A journal entry screen (Accounting → Journal → New) for accountants: date, lines, reason, attachment, balanced to the cent, with reversal. Accounts kept by BookOne itself (5100, 5170, receivables, payables, VAT) are refused, so a journal cannot break stock or customer balances. The move-in closing has its own posting and does not depend on this screen.

## 8. Data (next free migration, 112 at the time of writing)

| Change | Purpose |
|---|---|
| `move_ins` (tenant, start date, state open / closed, closed by, difference treatment, reason) | One open move-in for each company |
| `inventory_products.stock_state` (`live` default, `uncounted`), `live_from` timestamptz | Existing products stay `live`; nothing changes for current companies |
| `move_in_counts` (product, place, good, damaged, unit cost, counted at, counted by, undone by; append-only) | The first count |
| `business_document_lines.stock_effect` (`normal`, `before_count`) | Remembers units sold or bought before the count |
| `business_documents.original_number` | Paper number; unique for each company and document type |
| Account 5170 Stock before BookOne | Created on first use |

All tables get tenant row security and are added to the company backup.

## 9. CoreGuard (rules before code)

Numbers are proposals, free on 2026-12-24.

| Rule | What it protects |
|---|---|
| **G31** (guard) | No stock movement or cost lot for an uncounted product; an item goes live only through a complete count; counts are append-only |
| **G32** (guard) | A closed move-in is final; it cannot close with an uncounted item or with 5170 not at zero |
| **CG-I10** (high) | 5170 = opening + purchases before the count − counted value − closing entry |
| **CG-I11** (high) | A `before_count` line that has a movement, or a `normal` line of a live physical product that has none |
| **CG-I12** (warning) | A move-in still open after the financial year end |
| CG-I01, I02, I03, I06 | Must stay silent throughout; CG-I03 compares 5100 only |

New golden scenario proposed: a trader that moves in part way through its year, with the numbers of section 6 worked out item by item. **Expected values come from the business rule owner, not from running BookOne.** Property test: any order of counts, sales, purchases and late entries gives the same final stock and the same total cost.

## 10. Releases

| Release | Content | State |
|---|---|---|
| **S1** | Opening stock date on a new product: the journal, movement and cost lot take it; future dates and closed months are refused | **Built, v2.94.0** |
| **S2** | Product import (CSV and Excel) with preview, and optional opening quantity, with one date and place for each file | **Built, v2.95.0** |
| **S3** | Original paper number on past sales, unique for each company, searchable and printed (purchases already keep the supplier's number); quicker entry of past invoices | **Built, v2.96.0** |
| **S4** | General journal (section 7), without attachments; help guide “Moving a running business to BookOne” | **Built, v2.97.0** |
| Parked | Item-by-item mode: item states, account 5170, one-item count, closing (sections 3 to 6, 8, 9) | Only on a real need, under the conditions at the top |

Each release meets the roadmap's definition of done. The onboarding questionnaire (item 13, step 9) will explain the date-order way and get its help page and video.

### How a business does it with S1

1. Opening balances at the start date, without stock.
2. Each product with the quantity it had on the start date (bought before − sold before) and that date.
3. Month by month: purchases by arrival date, then sales in date order, then the bank statement matched to them.
4. On reaching today: a stocktake of a few items at a time. The place is held only while those items are counted.
5. The total of opening stock is compared with the last accounts. A large difference goes to the accountant: it may be a correction of last year, not a cost of this year.

Out of scope: item-by-item move-in for rental fleets, manufacturing work in progress, serial and batch numbers, and copying whole ledgers from another system.

## 11. Decisions, only if the parked mode is built

| # | Question | Recommendation |
|---|---|---|
| MV-D1 | Sell items that are not counted yet? | **Yes**, with a label. A setting can block it |
| MV-D2 | Cost shown on sales before the count | **None until closing**, with the provisional banner. Setting: estimate from the item's unit cost |
| MV-D3 | Where the opening difference goes | **Always ask**, with the accountant; no default |
| MV-D4 | Who may count and who may close | Warehouse and up may count; **Owner, Admin or Accountant** closes |
| MV-D5 | Account 5170 as a separate asset account | **Yes**; the accountant confirms the code and how it is shown on the balance sheet |

Questions for the accounting experts: treatment of an opening stock estimate later found wrong (this year or a prior-period correction), and whether past paper invoices need anything beyond their original number and date.
