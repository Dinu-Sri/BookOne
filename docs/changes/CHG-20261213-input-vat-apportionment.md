# CHG-20261213-input-vat-apportionment — Input VAT on shared costs (roadmap item 5)

Status: implemented and checked locally (unit, Postgres and golden tests; the dev app at 1920, 1366×768 and tablet 768×1024); checked on staging in v2.65.0 (results below); one tablet layout finding fixed in v2.65.1.

- Author/agent and date: Claude (Opus 5.5), 2026-12-13. Owner instruction (2026-12-13): "Smaller loose ends from the recent staging checks and start item 5". Design: docs/INPUT_VAT_APPORTIONMENT_DESIGN.md (owner decisions section 12). Owner principle: where Sri Lankan practice allows more than one approach, it is a company setting with the recommendation as the default.
- Product version: 2.64.4 → 2.65.0; 2.65.1 for the staging layout fix. CoreGuard 2.20.0 → 2.21.0.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged. Golden GC-011 and GC-012 (draft keys) now replay their eight `input VAT apportionment` events.

## What it does

1. **Settings** (Company → Sales settings → VAT on shared costs; shown when VAT registered): on/off ("We make both taxable and exempt sales"), ratio method (a fixed provisional ratio by default, or this month's sales so far), provisional %, a monthly claim-all threshold (0, off, by default), where VAT not claimed goes (the cost line by default, or a separate expense account) and the year-end adjustment account (6970, made on first use). Applies from when saved; recorded in Activity.
2. **Each purchase** (cash purchase, purchase bill) that claims VAT asks "VAT on this bill is for": Taxable sales, Exempt sales or Both. No default (the form sends `inputVatAsked`, and the server refuses an answer left out). With Both, a statement beside the field gives the claim and what is added to the cost, worked out the same way as the server (half up, in cents).
3. **Posting**: taxable as before; exempt puts all the VAT on the cost and none on 2300; shared claims the taxable share on 2300 and spreads the rest over the cost lines (or the chosen account). The claim is recorded in `input_vat_apportionments` in the same transaction. A bill approved later uses the use it was saved with.
4. **Returns** take VAT back at the share their bill claimed (`source_document`; an exempt bill's return takes none).
5. **Undo** on the Journal undoes the claim with the purchase (the row records the reversal once). A purchase whose VAT a return has taken back must have the return undone first.
6. **Purchase → Input VAT** (ScreenTabs): head strip (share of taxable sales so far, claimed, added to cost; financial years), Months, Documents (10 a page, month and use filters, undone marked), Year-end adjustment (statement, one primary button), What it posts.
7. **Year-end adjustment**: once per financial year, dated the last day, after it: the year's actual share applied to the common VAT, less what was claimed; Dr 2300 · Cr adjustment account, or the reverse. The server works it out again and refuses a different figure; once per form and under an advisory lock.
8. **VAT summary** (Reports): "Input tax not claimable (added to cost)" under VAT to pay, and in the CSV.
9. **Assistants**: AgentBridge read tool `list_input_vat` (settings, months, documents, adjustments; cents).

Permissions: the screen uses Purchases (`purchase.bills.read`; menu alias "Input VAT" → Purchases); settings and the year-end adjustment need `company.sales_settings.write`.

## Deviations from the design

| Design | Built | Why |
|---|---|---|
| Settings as columns on `purchase_settings` | A table `input_vat_settings` | Its own row with `updated_by`, kept out of the Drizzle push like the other SQL-only tables |
| `packages/db/src/schema/input-vat.ts` | No Drizzle schema for the new tables (only `business_documents.input_vat_use`) | Read and written with SQL in `lib/input-vat-db.ts`, as `loyalty-db.ts` does |
| Use chosen on every purchase | Stock items and import purchases are refused with Exempt or Both ("VAT on stock items is claimed in full for now…") | Splitting VAT into stock cost needs FIFO lot costs changed; later item |
| Use required everywhere | The form requires it; an API call without `inputVatUse` is taxable | Back-compatibility for AgentBridge, Commerce API and existing tests |

## Checked in the dev app (bookone_pilot, owner login of the local pilot fixture)

Turned VAT registered on for Pilot Alpha and VAT on shared costs on at 40 %. Cash purchase of rent 100,000 + VAT 18,000, "Both": the statement read "Claim 7,200.00 of 18,000.00 (Provisional ratio 40.00%). 10,800.00 is added to Rent Expense."; saved as CSH-20261213-0001, posted Dr 6100 110,800 · Dr 2300 7,200 · Cr 1000 118,000 with its apportionment row. Input VAT screen: head, Months and Documents show 18,000 / 7,200 / 10,800; Year-end adjustment for 2026 shows the statement and "The year ends on 2026-12-31…" with the button off. VAT summary: input VAT 7,200, "Input tax not claimable (added to cost) LKR 10,800.00".

Findings fixed during the check:

| # | Screen | Finding | Fix |
|---|---|---|---|
| 1 | Purchase form | Option labels wrapped to two lines; placeholder cut off | Short labels (Taxable sales, Exempt sales, Both) with one-line descriptions; placeholder "Choose…" |
| 2 | Purchase form | The field and statement sat in one grid column, leaving a tall empty block beside them | The field is a full row at the end of the header (after Expense account, which the statement names), select and statement side by side |
| 3 | Purchase form at 768 | The statement squeezed into a thin column | Container query: under 560 px the statement goes under the field at full width |
| 4 | Year-end adjustment | The not-yet notice used the large dashed empty-state block inside the form | A help line (`field-help`) above the sticky foot |
| 5 | What it posts | A right-aligned statement list cramped the entries | A two-column table |
| 6 | Months and What it posts at 768 | The global 720 px table minimum made short tables scroll sideways | `ivat-compact` drops the minimum; the 8-column Documents table keeps the scroll |

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Overview uses `ScreenTabs` with a head strip; one primary button (Post adjustment) on its tab; `VAT settings` link as the action
- [x] Registry controls on the new parts (SelectField, Button, Badge, askConfirm, PagedTable/Pager, `withFormPending`, operation key); settings card uses the existing `SettingsForm` rows
- [x] Documents list paged at 10 rows with month and use filters
- [x] Checked at 1920, 1366×768 and tablet 768×1024 (sidebar open and closed)
- [x] The purchase form's existing native date inputs and selects are unchanged (not part of this change); the new field is a registry `SelectField`
- [ ] Rechecked on staging after the image is published

Shared consumers: `createCommercialDocument` and the approval flow (cash purchase, purchase bill, purchase return), `createReversingEntry`, the commercial document form and `loadSalesFormData`, Company → Sales settings, Reports (`getReports`, VAT summary, `composeVatSummary`/`vatReportCsv`), nav suites / hints / access aliases, permission catalog, tenant archive lists, CoreGuard pilot clean-up, AgentBridge service, MCP and runtime.

## CoreGuard impact (required)

- Guard **G20** (migration 083): apportionment rows and year-end rows are never deleted; the only change is writing the reversal link once; the arithmetic holds (`coreguard.half_up_share`); the document has the same use; a document's use cannot change once posted. Nine guard tests.
- Check **CG-T04** (high): a posted exempt or shared-use purchase without its row, a row whose document is not posted that way, an entry whose input VAT is not the row's claimable amount. Four detector cases.
- Check **CG-T05** (high): a live year-end adjustment that disagrees with the year's rows, or whose entry is not 2300 against the adjustment account by its amount. Three detector cases.
- **CG-T02 revision 2**: the document side of an apportioned purchase is its tax less the blocked VAT. Two detector cases.
- Registered in checks index, ratchet (64 checks, guard G20, financial surface 83 entries), registry test, guard manifest, error map, labels, KNOWN_ERRORS, IMPLEMENTATION_GUIDE, CHANGELOG; ruleset lock regenerated.
- Financial surface adds `apps/web/src/lib/input-vat-db.ts` and `apps/web/src/app/actions/input-vat.ts`.
- `drizzle.config.ts` excludes `input_vat_*`; backup and restore carry the three tables; pilot clean-up deletes them (`scripts/coreguard/seed.ts`).
- Golden: `BUILT_MODULES` gains `input VAT apportionment`; the driver maps the key's claim (full → taxable, none → exempt, a fraction → common) and sets the company's method from the key (GC-011 this month's sales, GC-012 fixed 40 %). All 12 companies pass; GC-011 E05a, E05b, E14, E18 and GC-012 E06a, E06b, E12, E18 now run and match. GC-012 E04/E05 (exempt land costs) still wait on property sales (E02).

## Tests

- `packages/accounting`: input VAT rule 19/19 (half up, ratios, spread, posted lines with a return, true-up); VAT report 2/2.
- `packages/coreguard`: G20 9/9; CG-T02, CG-T04, CG-T05 detectors; registry 10/10.
- `packages/auth`: input VAT Postgres 7/7 (shared cash purchase, exempt bill, taxable, partial return, stock refused with nothing posted, undo marked once and G20 refuses clearing it, screen and VAT summary agree, Sentinel clean); tenant archive and CoreGuard error map; golden replay 12/12.
- `packages/agent-bridge`: input VAT tool 3 new; whole package 194/194.
- Full `pnpm lint`, `pnpm typecheck`, `pnpm test` and the CoreGuard gate before commit (see TASK_LOG).

## After deploy (staging)

On a VAT-registered test company: turn on VAT on shared costs (40 %); a cash purchase with "Both" posts the share and its row; Purchase → Input VAT shows it; the VAT summary shows the not-claimable line; undo the purchase and check it shows Undone.

### Checked on staging, v2.65.0 · cd8b510 (ZZ-TEST v2.46 VAT, 2026-12-13)

- Settings: turned VAT on shared costs on at a 40 % fixed ratio; it saved and reloaded as saved.
- Cash purchase CSH-20261213-0001 (rent 100,000 + VAT 18,000, "Both"): the line beside the field read "Claim 7,200.00 of 18,000.00 (Provisional ratio 40.00%). 10,800.00 is added to Rent Expense." The journal posted 6100 Dr 110,800 / 2300 Dr 7,200 / 1000 Cr 118,000.
- Purchase → Input VAT: the months, documents and head totals showed 18,000 / 7,200 / 10,800. The year-end form proposed "Claim more 10,800" (this company's sales are all taxable, so its actual share is 100 %), and Post stays disabled until 31 Dec.
- Reports → VAT summary showed "Input tax not claimable (added to cost) LKR 10,800.00".
- Reversed the purchase from Transactions: the row shows Undone, the head totals went back to 0, and the VAT summary line went away. Delete on a posted cash purchase is refused, so it cannot leave a claim behind.
- Left on staging: the setting stays on (40 %) and the purchase plus its reversal remain on ZZ-TEST v2.46 VAT.

**Finding fixed in v2.65.1:** at tablet the Documents and Months tables split dates, ratios and document numbers over two or three lines. The cause was the shared under-1100px rule `.screen-tab-panel .table td { white-space: normal }`, which is more specific than `.ivat-table td`. The input VAT rule now matches at the higher specificity, and the supplier column keeps a 120px minimum where it may wrap. Also fixed: the VAT summary on Reports split dates ("2026-12-/13") at 1309px; the date and account cells no longer wrap (`.rp-nowrap`). Previewed on staging by adding the same rule in the browser at 768×1024.

**Owner report fixed in v2.65.1 (AI panel, not part of item 5):** "check ai chat history panel. its items are cropping". The History view's grid had no column template, so its column grew to the longest chat title (one line, no wrap) and ran 417px wide inside the 420px panel minus its 14px padding. "Archived", each row's third action icon and the privacy note were clipped, and a sideways scrollbar appeared. `.ai-history` and its lists now use `grid-template-columns: minmax(0, 1fr)`; a long title ends in … and shows in full on hover (`title`); the action icons no longer shrink. Previewed on staging by adding the rule in the browser: nothing in the panel passes its right edge.

