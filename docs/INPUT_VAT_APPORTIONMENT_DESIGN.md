# Input VAT apportionment (roadmap item 5)

> Owner instruction 2026-12-11: write design docs for roadmap items 5–8 first. Status: built in v2.65.0 (CoreGuard 2.21.0; docs/changes/CHG-20261213-input-vat-apportionment.md, which lists where the build differs). Decisions taken 2026-12-11 (section 12).
> Golden: GC-011 E05a, E05b, E14, E18 (rule SM-02, CA-Q2); GC-012 E06a, E06b, E12, E18 (rule PR-03, CA-Q3). Both answer keys are drafts pending the chartered accountant.

## 1. What it is

A VAT-registered business that sells both taxable and exempt goods may claim input VAT only for what it uses to make taxable supplies (VAT Act No. 14 of 2002, section 22). VAT on a cost used only for taxable sales is claimed in full. VAT on a cost used only for exempt sales is not claimed: it becomes part of the cost. VAT on a **common** cost (rent, refrigeration, advertising) is split: the taxable share is claimed, the rest is a cost. The usual split is taxable supplies / total supplies, provisional during the year and corrected to the year's actual ratio at year end. **The accountant must confirm** the exact subsection, whether the ratio is monthly or annual, which supplies count, and any de-minimis rule; BookOne treats all of these as company settings, not code.

Example (GC-011, April). Rent LKR 200,000 + VAT 36,000 = 236,000, paid from bank. April sales: taxable 85,000.00 of 399,892.80 total. Claimable = 36,000 × 85,000 / 399,892.80 = **7,652.05**. Not claimable = **28,347.95**, added to rent: rent cost 228,347.95.

Today BookOne has only all-or-nothing: a tax invoice debits all VAT to `2300 Input VAT` (`buildVendorBillPosting` / `buildCashPurchasePosting` in `packages/accounting/src/engine/document-posting.ts`, gate in `engine/purchase-vat.ts`); a commercial invoice posts no VAT at all. There is no way to keep the VAT on the bill (the supplier is owed 236,000) but claim only part of it.

## 2. Data (migration 083)

- `business_documents.input_vat_use` varchar(10), default `taxable`: `taxable` (claim all, today's behaviour), `exempt` (claim none, add to cost), `common` (claim the taxable share). Used only on purchase posting documents (`isPurchaseInputVatPostingDocument`). Existing rows stay `taxable`, so nothing posted today changes.
- `purchase_settings` gains `vat_apportionment` ('0'/'1', default '0'), `vat_ratio_method` (`month_to_date` | `fixed`), `vat_provisional_ratio_bp` (integer basis points, null = none) and `vat_adjustment_account_code` (default `6970`, created on first use as an expense "Input VAT apportionment adjustment"; 6950/6960 are taken by assets).
- New table `input_vat_apportionments`: tenant, `document_id`, `transaction_id` (unique), `month` (YYYY-MM), `use` (`exempt` | `common`), `basis` (`month_to_date` | `fixed` | `fallback_fixed` | `none`), `ratio_num`, `ratio_den` (bigint; supplies in cents, or bp / 10,000), `vat_amount`, `claimable`, `blocked`, `claimable_net`, `blocked_net` (for the VAT summary boxes), `created_by`, `created_at`.
- New table `input_vat_true_ups`: tenant, `year_start`, `year_end` (one live row per year), `taxable_supplies`, `total_supplies`, `common_vat`, `claimed`, `entitlement`, `adjustment` (signed), `transaction_id`, `reversed_transaction_id`, `created_by`, `created_at`. Row-level security like every tenant table.

## 3. The rule (pure, `packages/accounting/src/engine/input-vat-apportionment.ts`)

All in integer cents with BigInt; the ratio is kept as a fraction and never rounded.

- `supplyRatio(lines)`: taxable = net (after discounts, before VAT) of posted `sales_invoice` and `pos_sale` lines whose product is not `exempt` (`lineIsOutputTaxable` in `engine/sales-vat.ts`), less `sales_return` lines; total = taxable + exempt lines. Weighed lines count at their posted value (1,235 g carrots = 592.80).
- `apportionInputVat({ vat, use, num, den })`: `taxable` → claim all; `exempt` → claim 0; `common` → claimable = ⌊(2·vat·num + den) / (2·den)⌋ (half up to the cent, as the answer key), blocked = vat − claimable. Refuses den ≤ 0 or num > den.
- `spreadBlocked(lines, blocked)`: blocked VAT is added to the standard-rated debit lines in proportion to their net, half up, last line takes the cents. On a stocked line it joins the lot cost like a landed charge.
- `claimableNet` = half-up(std net × claimable / vat); blocked net = std net − claimable net.
- **Ratio at posting.** `month_to_date`: supplies of the document's month dated up to and including its date (GC-011 posts rent on the last day, after the month's sales). `fixed`: `vat_provisional_ratio_bp` (GC-012: 4,000 bp). A month with no supplies falls back to the fixed ratio (`fallback_fixed`); with none set, the document is refused: *"VAT on shared costs needs a ratio, and there are no sales this month. Set a provisional ratio in VAT settings. Nothing is posted."* The ratio is fixed at posting; a later back-dated sale does not move it (the true-up corrects it).
- **Annual true-up** `trueUp({ commonVat, claimed, taxable, total })`: entitlement = half-up(common VAT × year taxable / year total); adjustment = entitlement − claimed. The form shows the ratio and amounts; the server works them out again and refuses a difference, as withholding tax does.

## 4. Postings

| Event | Dr | Cr |
|---|---|---|
| GC-011 E05a April rent (ratio 8500000/39989280), CPUR-0003 | 6100 Rent 228,347.95; 2300 Input VAT 7,652.05 | 1100 Bank 236,000.00 |
| GC-011 E05b April refrigeration, BILL-0004 | 6800 General expense 57,086.99; 2300 1,913.01 | 2100 Accounts payable 59,000.00 (SUP-007) |
| GC-011 E14 May rent (9330000/40140000), CPUR-0006 | 6100 227,632.29; 2300 8,367.71 | 1100 236,000.00 |
| GC-011 E18 June rent (2900000/10775000), CPUR-0007 | 6100 226,310.90; 2300 9,689.10 | 1100 236,000.00 |
| GC-012 E06a advertising (fixed 40/100), CPUR-0002 | 6000 Marketing 332,400.00; 2300 21,600.00 | 1100 354,000.00 |
| GC-012 E06b, E12, E18 office rent (40/100), CPUR-0003/0005/0007 | 6100 166,200.00; 2300 10,800.00 | 1100 177,000.00 |
| Exempt-only cost (later GC-012 E04/E05) | cost or stock line incl. all VAT | 2100 gross |
| Year-end true-up, entitlement above claimed | 2300 difference | 6970 adjustment |
| Year-end true-up, entitlement below claimed | 6970 difference | 2300 difference |

The supplier is always owed the full gross, so payables, aging and statements are unchanged. A purchase return of a `common` document reverses VAT with the ratio stored on the original, not today's. Undo (reversal) of the document reverses its apportionment with it.

## 5. States

An apportionment row is **Claimed** (with its ratio and basis) or **Reversed** (its entry reversed; shown, not counted). A financial year's true-up is **Not due** (year open), **Due** (year ended, common VAT exists, no true-up), **Posted** or **Reversed** (may be posted again while the month is open).

## 6. Screens

- **Company → Sales** (`apps/web/src/app/company/sales/page.tsx`, where VAT registration lives): section **VAT on shared costs**: switch "We make both taxable and exempt sales", `SelectField` ratio method (This month's sales so far / A fixed provisional ratio), `TextField` provisional ratio %. Shown only when VAT-registered.
- Bill, cash purchase and expense forms (`/purchase/purchases`, `/purchase/bills`, `/purchase/expenses`): when the switch is on, a required `SelectField` "VAT on this bill is for" — Taxable sales (claim all) / Exempt sales (add VAT to cost) / Both (claim the taxable share). No silent default. With "Both", one statement line: *"Claim 7,652.05 of 36,000.00 (April sales so far: 85,000.00 taxable of 399,892.80). 28,347.95 is added to Rent."*
- **Purchase → Input VAT** (`/purchase/input-vat`, overview screen with `ScreenTabs`): head strip with the year's ratio so far, claimed and not claimed; tabs **Months** (ratio, claimed, not claimed), **Documents** (10 rows a page, filter by month and use), **Year-end adjustment** (`DateField`, amounts as a statement, one blue button) and **What it posts**.
- **Reports → VAT summary** (`apps/web/src/app/reports/page.tsx`, `vat-report.ts`): adds "Input tax not claimable (added to cost)" from the apportionment rows, beside the 2200/2300 figures.

## 7. CoreGuard (Rule Zero)

- **G20** (migration 083, `coreguard.trg_g20_input_vat`): apportionment and true-up rows are never deleted and never change except the reversal link written once; 0 ≤ num ≤ den, den > 0; claimable + blocked = VAT; claimable = the half-up formula; `exempt` claims 0; one row per transaction, one live true-up per year; `business_documents.input_vat_use` cannot change once `posted_at` is set. Message: *"VAT claimed on a shared cost stays as it was posted. To correct it, undo the document and enter it again."*
- **CG-T02 revision 2**: the document side becomes `tax_total − blocked` of its apportionment row. Without this, every apportioned bill flags. Exact, no tolerance; owner approval needed because it changes an existing check.
- **CG-T04** (high): a live `exempt`/`common` purchase entry whose 2300 debit ≠ claimable, whose cost lines ≠ net + blocked, or whose credit ≠ gross; such a document without a row, or a row without its document; a `fixed` row whose ratio ≠ the setting's bp at posting.
- **CG-T05** (high): a year ended with common VAT and no live true-up (after the year's last month is locked); a true-up whose amounts ≠ recomputed from the year's rows and supplies; a true-up entry that is not exactly 2300 against the adjustment account by its amount.
- T is the tax family (CG-T01–T03 exist), so T04 and T05 fit the guide's families.
- Financial surface (add to `packages/coreguard/src/surface.ts` and `FINANCIAL_SURFACE.md`): `apps/web/src/lib/input-vat.ts`, `apps/web/src/lib/input-vat-db.ts`, `apps/web/src/app/actions/input-vat.ts`, `packages/db/src/schema/input-vat.ts`. Already covered: `packages/accounting/**` (new engine file, `document-posting.ts`, `vat-report.ts`), `commercial-docs.ts`, `purchase-settings.ts`, `business-documents.ts`, migrations. Writes go through `packages/ledger-core`; the ratio is read inside the posting transaction.

## 8. Tests

- Pure (`packages/accounting/test/input-vat-apportionment.test.ts`): the golden fractions give 765205, 191301, 836771, 968910 and 40/100 gives 2160000 / 1080000 cents; half-up at exactly .5; spread over two lines; exempt; zero supplies fallback and refusal; num > den refused; true-up both signs. Posting tests extend `purchase-vat.test.ts` with the exact lines of section 4.
- Database (`packages/auth/test/input-vat-postgres.test.ts`): G20 refuses update, delete and bad arithmetic; the writer recomputes and refuses a mismatched ratio; undo and purchase return; detectors for CG-T04, CG-T05 and CG-T02 rev 2 (clean on an apportioned bill, still fires on a hand-made 2300 entry).
- Golden: drop `requiresModule` for the eight events in `_model/gc011.py` / `gc012.py` (expected values unchanged) and map `inputVatClaim` in `packages/auth/test/golden-driver.ts`: `full` → taxable, `none` → exempt (today it becomes a commercial invoice and loses the VAT), a fraction → common. The driver never passes the fraction: GC-011 runs on `month_to_date`, GC-012 on `fixed` 40 %, and BookOne must reach the same fraction itself.

## 9. AgentBridge

Read only, base `read` capability: `list_input_vat` (optional `month`) returns the month's ratio (num, den, basis), claimed and not claimed (`*Minor`, cents) and each document. Invoice intake drafts (`packages/agent-bridge/src/preview.ts`) may propose `inputVatUse`; a person approves. No tool posts, changes the ratio or posts a true-up.

## 10. ERP docs pages

New `apps/web/content/docs/purchase/input-vat-apportionment.mdx` (what it is, settings, choosing the use, the ratio, year-end adjustment, what it posts, mistakes and undo). Update `purchase/bill.mdx`, `purchase/cash-purchase.mdx`, `accounting/reports.mdx` (VAT summary line) and `developers/agentbridge.mdx`.

## 11. Out of scope (later)

A different use per line of one bill; capital goods adjustments over several years; blocked items (vehicles, entertainment) as a separate rule; SVAT; per-brand or per-location ratios; filing the VAT return; the property sales module (GC-012 E02 onwards).

## 12. Decisions (owner, 2026-12-11)

Owner: "I will move with your recommendations based on standards of accounting and taxation in Sri Lanka. When there are two choices depending on the scenario, put a setting in the respective settings page for the company to choose." So each recommendation below is decided. Where Sri Lankan practice allows more than one approach, it is a **company setting** with the recommendation as the default. Settings are company data, are changed only by the owner or accountant, apply from the date they are saved (never re-posting the past), and are recorded in Activity.

| # | Decision | Fixed or setting | Default |
|---|---|---|---|
| 1 | Taxable or exempt costs: claim all or none by document. Common costs: split by the turnover ratio. | Fixed | — |
| 2 | Ratio period | **Setting** (VAT settings): fixed provisional % or this month's sales so far | Fixed provisional % |
| 3 | Annual true-up, once per financial year, dated the last day, before that month is locked | Fixed | — |
| 4 | Supplies in the ratio: zero-rated exports count as taxable; asset disposals, land outside VAT, advances, forfeited deposits and interest are left out | Fixed (VAT Act); the accountant confirms | — |
| 5 | De-minimis threshold | **Setting**: below this amount of common VAT in a month, claim it all | 0 (off). No Sri Lankan threshold is known. |
| 6 | Use of each purchase (taxable / exempt / common) is chosen per document when apportionment is on. Nothing is defaulted silently. | Fixed | — |
| 7 | Where blocked VAT goes | **Setting**: added to the cost line, or to a separate "Irrecoverable VAT" expense account | Added to the cost line (both answer keys) |
| 8 | True-up account | **Setting** (account picker) | 6970 Input VAT apportionment adjustment |
| 9 | Order: build after loyalty points (item 7), so GC-011 E14 and E18 pass in the same release | Fixed | — |
| 10 | CG-T02 revision 2 (document side = tax total − blocked) | Approved | — |
