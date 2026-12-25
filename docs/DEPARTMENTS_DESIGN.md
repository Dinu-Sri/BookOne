# Departments (cost centres): design

> Status: DP1 (v2.99.0), DP2 (v2.100.0) and DP3 (v2.101.0) built; sections 12 to 14 say what differs from this design. Written 2026-12-21 (v2.82.0) from owner decision D2 in `docs/ONBOARDING_DESIGN.md`:
> "yes we need to build department. lets follow similar approach if possible like in sage or quickbooks. this may be a big feature which require lots of tests."
> Rule Zero: this changes what journal lines carry and what reports add up, so the CoreGuard rules in section 8 and their tests come before code.

## 1. Why

Many Sri Lankan companies are run by department: sales, workshop, transport, administration, a training unit. Owners want to know what each one earns and costs. BookOne has brands (trading names) and locations (places that hold stock and sell), but nothing for a department that is neither. Using locations for departments would put "Accounts department" into stock screens, transfers, the POS and websites (onboarding design, section 7).

## 2. How others do it

| Product | What it has | What we take |
|---|---|---|
| QuickBooks Online | **Classes** (and **Locations**, which can be renamed Department, Division, Store, Territory…). Turned on in settings; a class per transaction or per line; an option to warn when a line has none; Profit and Loss by Class report; classes can have sub-classes. | A setting to turn it on; per line with a default from the document; the "warn when empty" option; P&L with a column per department; one level of sub-departments. |
| Sage 50 | **Departments** set on each nominal posting line; reports filtered or analysed by department. | One department on each ledger line; reports by department. |
| Sage Intacct | **Dimensions** (department, location, project, class…) on every line, with rules that make a dimension required for some accounts. | Required-for-some-accounts rules; department on every line rather than on the document only. |
| Xero | **Tracking categories** (two), with options, on each line; P&L by tracking category. | Plain naming, a short list, filters on every report. |

The common shape: one optional tag on each ledger line, defaulted from the document so staff rarely pick it, required only where the company says so, and reports that split the profit and loss by it.

## 3. Rules

1. **Off by default.** Company → Departments: turn on "Track departments". Off, nothing changes on any screen.
2. **A department is a tag on a ledger line**, like the existing `brand_id` and `location_id` on `journal_lines`. It is not an account and not a location; it holds no stock and no money.
3. **Where it applies**: income and expense lines (revenue, cost of sales, expenses, other income). Balance sheet lines (bank, receivables, payables, VAT, stock, fixed assets) carry no department. A setting "Also on balance sheet lines" is left for later (expert question CA-Q20).
4. **How it is filled** (most specific wins): the line's own choice → the document's department → the location's default department → the user's default department → none.
5. **Required or not** (company setting): *optional*, *warn when empty* (QuickBooks), or *required* on income and expense lines; and per account "always needs a department" (Intacct) for accounts such as salaries.
6. **Cost of sales follows the sale**: the cost of sales line of a sale takes the sale line's department; the stock side takes none.
7. **Posted lines are not edited.** Moving an amount to another department is a **department reclassification**: a journal on the same account, one line out of department A and one into department B, net zero per account. It has a reason and is logged (same rule as every correction, decision D2 of the ledger).
8. **One level of sub-departments** (for example Sales → Colombo sales). Reports can roll sub-departments up.
9. **Archived departments** cannot be chosen on new entries; their history stays and reports still show them.
10. **Brands and locations must be filled first (found 2026-12-24, roadmap item 19).** In the test data income and expense lines almost never carry a brand, and the location is mostly on the entry, not the line. DP1 therefore makes every posting path fill `brand_id` and `location_id` beside the department, and fills old lines from their documents where that is certain; lines it cannot place show as "Not set".
11. **Brands, locations and departments are three separate tags.** A sale can be brand "Perera Paints", location "Kandy shop", department "Retail sales".

## 4. Data

New migration (the number after partner slice 3's migration 104).

| Change | Purpose |
|---|---|
| `departments` (id, tenant, code, name, parent_id, status, created/archived at, by) | The list. Code and name unique per company among active rows; parent in the same company, one level. |
| `journal_lines.department_id` | The tag on the ledger line (same company: composite foreign key). |
| `business_document_lines.department_id`, `business_documents.department_id` | Default on the document and the line, carried to posting. |
| Expense, Simple Entry, POS and journal entry lines: `department_id` | Same. |
| `locations.default_department_id`, `tenant_memberships.default_department_id` | Defaults (rule 4). |
| `department_settings` (tenant, mode: off / optional / warn / required, accounts that always need one) | Settings (rule 5). |
| `accounts.requires_department` | Per account rule (rule 5). |

## 5. Screens

Every screen follows `docs/UI_DESIGN_RULEBOOK.md` (registry `SelectField`, calm screens, 10-row lists).

- **Company → Departments**: list (code, name, parent, status, default for locations), New department, archive and restore. Settings section: track departments, required mode, accounts that always need one.
- **Department field** on sales and purchase documents, expenses, Simple Entry, journal entries and POS registers (a register's location default fills it), shown only when tracking is on: one field on the document and an optional column on the lines.
- **Reports**: Profit and loss **by department** (a column per department plus "No department" and Total); department filter on the profit and loss, general ledger, account transactions and expense reports. The report code is written for any tag, so brand and location columns come with it (neither has a report today).
- **Reclassify** (Accounting → Department reclassification): pick lines or an account and period, move amounts between departments with a reason; preview before posting.
- **Import**: department column in the CSV imports that take lines.

## 6. Other surfaces

- **AgentBridge and Commerce API**: an optional `department` code on lines; unknown or archived code refused (422).
- **Assistant**: can answer "what did transport cost last month".
- **Archive and restore** (tenant portable archive) include departments.
- **Permissions**: `departments.manage`; a later option to limit a user to some departments in reports.

## 7. Out of scope for the first release

Budgets by department, allocation of shared costs (for example rent split by floor space) with an allocation journal, department managers and approvals, a department on balance sheet lines, more than one level of sub-departments, a second custom tag (Xero's second tracking category).

## 8. CoreGuard (rules before code)

Guards (database, migration):
- **G-D1** a line's department belongs to the same company (composite foreign key) and is active on the posting date (trigger).
- **G-D2** `journal_lines.department_id` cannot change after posting (extends the existing posted-line immutability guard).
- **G-D3** a department reclassification nets to zero for each account and does not change any account's balance.

Checks (sentinel):
- **CG-D01** (high) the profit and loss by department adds up to the company's profit and loss for every month (departments + no department = total).
- **CG-D02** (warning) income or expense lines without a department while the company requires one, or on an account marked "always needs a department".
- **CG-D03** (high) a department used after it was archived, or belonging to another company.
- **CG-D04** (warning) a department on a balance sheet line while that is off.
- **CG-D05** (high) a reclassification that does not net to zero per account.

Golden: new events in a golden company that has departments (proposed: GC-006 IT services with delivery, sales and administration), covering a sale with cost of sales split by department, expenses with defaults from location and user, a reclassification, an archived department refused, and P&L by department totals. The experts certify them through the review area (CA-Q20 asks whether balance sheet lines need a department).

## 9. Tests

The owner expects this to need many tests. Per release: unit tests for defaulting (rule 4) and the required rules; Postgres tests for each guard (red first: each fails on the code before it); detector tests for CG-D01 to CG-D05 (clean company, then one planted defect); posting tests on every path that writes journal lines (sales, purchases, returns, POS, expenses, Simple Entry, journals, assets, payroll later, Commerce API, AgentBridge); report tests (by-department totals equal the company total); UI tests at 1920, 1366 × 768 and 768 × 1024 with the layout check; the golden replay.

## 10. Releases

| Release | Content |
|---|---|
| DP1 | Departments list, settings, guards G-D1 to G-D3, `department_id` on journal lines and on every posting path with defaults; CG-D01 to CG-D03, CG-D05 |
| DP2 | Profit and loss by department (and by brand and location), filters on the other reports, CG-D04 |
| DP3 | Reclassification screen, imports, AgentBridge and Commerce API field, golden events |
| Later | Budgets, cost allocation, department permissions in reports |

## 11. Open questions

1. Balance sheet lines with a department (CA-Q20): off in DP1.
2. Should a POS register or a website order carry a department (for example "Online sales")? Proposed: yes, from the register's or the website's default.
3. Payroll (HR module): salaries split by employee department when payroll posts; needs the HR posting design.

## 12. Decisions while building DP1 (2026-12-24)

1. **Posted lines are not filled afterwards** (changes rule 10). The entry already holds the brand and location of old lines, so reports read the line's tag, then the entry's, then the location's brand. Posted history stays as it is.
2. **One place fills the tags:** `packages/ledger-core/src/tags.ts`, called by `postOperation`, so every posting path has them. Brand and location are filled with departments off too. Balance sheet lines keep only what they name.
3. **"Required" stops a person, not BookOne.** A form does not save without a department. An entry BookOne posts by itself (a website order, depreciation) goes through and CG-D02 lists it.
4. **Guard G32** is G-D1 and G-D2 together, and refuses a department on a balance sheet line. **CG-D03** covers another company's department and a balance sheet line, so CG-D04 is not needed.
5. **Rules that need a screen come with it:** CG-D01 with the report by department (DP2); G-D3 and CG-D05 with reclassification (DP3).
6. **Fixed assets keep their own department list** (`asset_departments`, migration 079): it says who looks after an item. Turning departments on offers those names as a first list.
7. Migration 115, not 105.
8. **Since DP2 (v2.100.0) a document line can name its own department;** an empty one means the document's. The till has none per line. In DP1: **One department per document.** Every income and expense line of a sale or a bill takes the document's department, and its cost of sales with it. A department per document line is left for DP2: the posting adds lines of one account together, so it must first split them. The column `business_document_lines.department_id` is ready. Journal entries have one per line now.
9. **An empty field takes the usual department** (location, then person), and the field says which: "Sales (usual)". With "ask when empty" a person answers "No department" once.
10. **What a person is asked about:** forms (documents, Simple Entry, journal entries). Not asked: the till, cashbook, bank reconciliation, statement import, approving a bill, and making one document from another; they take the document's or the usual department, and CG-D02 lists what has none.
11. **A copied department that was archived since is left out** of the new document, so the document can still be saved.
12. **Found on the way:** approving a purchase bill posted it without its brand and location (fixed); an invoice made from several orders did not pass them on (fixed); the dashboard of a person limited to some shops filtered single lines, and now filters whole entries.

## 13. Decisions while building DP2 (2026-12-25)

1. **One text says where an amount belongs:** `packages/coreguard/src/sql/profit-lines.ts`, read by the reports and by CG-D01.
2. **What has none is a column**, "No location", so the columns always add up to the company.
3. **Only profit or loss is split.** Balance sheet and cash flow stay the whole company's, because balance sheet lines have no department.
4. **Freight, delivery and price differences** of a document take the document's department, not a line's.
5. **An archived department on a copied line** falls back to the document's.

## 14. Decisions while building DP3 (2026-12-25)

1. **A move is its own entry**, kind `department_move`, on one account. Guard G33 makes sure that the account, the location and the brand keep their totals. Posted lines never change.
2. **The screen shows the month before and after.** More than a department has is a warning, not a stop: a correction can come before the entry it corrects.
3. **A person limited to some locations** moves amounts of one of those locations only.
4. **From outside, a department is a code** (or a name when it has none). An unknown or archived one is refused, never guessed: 422 on the Commerce API, a question on a bill from an AI tool.
5. **A refund from a website takes the departments of its sale**, so the sale and its refund meet in one place.
6. **Bank lines:** the department is on the reconciliation screen, where a bank line becomes an entry, and a person is asked as on any form (changes section 12.10 for this screen). The older import wizards are not opened from any page, so they have no field.
7. **Not done:** golden company events for departments (proposed GC-006). They need amounts an accountant has certified.
