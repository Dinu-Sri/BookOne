# CHG-20261224-product-import — products from an Excel or CSV file, with opening stock

Status: ready-for-QA.

- Author/agent and date: Claude, 2026-12-24
- Version: 2.95.0, base `216830f`, master. Roadmap item 18, release S2 (`docs/MOVE_IN_DESIGN.md`)
- QA repository revision: `24625bfbb1dc`; no companion change yet
- Intended behaviour: `/inventory/products/import` reads a file, shows each row as New, Already in BookOne or Needs a fix, and then adds all new products with their opening stock, or none
- Existing behaviour that must remain correct: the product form (same fields, checks, journal, lot and movement); bank statement files
- Actual changed paths: `apps/web/src/lib/product-import.ts` (new), `apps/web/src/app/actions/inventory.ts` (`saveNewProduct` taken out of the form action unchanged; `previewProductImport`, `importProducts`), `apps/web/src/app/inventory/products/import/page.tsx` (new), `apps/web/src/components/inventory/product-import.tsx` (new), `product-list.tsx` (Import link), `globals.css`, `packages/statement-import/src/workbook.ts` (option to keep empty rows; default unchanged), sample file, help page, tests
- Rules: 500 products and 5 MB a file; item code and name are needed; an item code already in BookOne is skipped, never changed; a repeated code in the file, an unknown brand or type, or an unclear number stops the import; a new category is created; prices are rounded to 2 decimals before they are shown
- The opening date is not filled in for the person: they must choose it when the file has quantities
- Migrations, dependencies, settings, deployment: none (`xlsx` was already used)
- Known limits: one opening date and place for each file; first sheet only; no rental items; no update of existing products
- Next exact action: S3, original paper numbers on past invoices

## UI/UX impact and existing-design compatibility

- New work screen from the calm-screen kit: `ux-split`, `ux-card`, `ux-guide`, `ux-statement`, `ux-next`, `PagedTable` (10 rows), `SelectField`, `DateField`, `FormBackLink`, the statement importer's drop area. One primary action in each state
- Products list: one secondary link, Import, before New product
- Checked at 1366 × 768: nothing cut off or overlapping after the unit column was folded into the name line
- External UX/UXW/WB refs: none assigned; QA companion review pending

## CoreGuard impact

- Financial surface files touched: `apps/web/src/app/actions/inventory.ts`
- Covered by: G05 (closed months), CG-I01, CG-I02, CG-I03, CG-I06, once-per-form key (`product_import`), one database transaction for the whole file
- Guards and checks added or changed: none. Each product posts through the same function as the form
- The preview uses the posting function for the value of each row, and the import refuses if its own totals differ from the ones shown
- Example worked by hand: 10 at 250.00 and 3 at 33.33: 2,500.00 + 99.99 = 2,599.99 in 5100 and 3000 on 1 April; then 2 sold: cost of sales 500.00
- Waivers: none. CoreGuard version: 2.39.0, unchanged

## Checks

- `pnpm lint`, `pnpm typecheck` of the web app: passed. All package tests pass; the first run showed two key-generation timeouts and two suites started without a database address, all caused by running everything at once, and they pass when run alone
- Local Postgres 16: stock costs (with 3 new import tests), stock documents, ledger writers, golden companies, stocktake posting and third-party suites passed
- New tests: `packages/auth/test/product-import.test.ts` (5), and in `coreguard-stock-costs-postgres.test.ts`: import with journal, lots and a retry; existing items skipped; a refused item leaves nothing behind
- Browser, local build, 1366 × 768: a file with two mistakes shows them and cannot be imported; the corrected file added 2 products, LKR 32,602.00 dated 1 April 2026, and left 1 existing product alone
- Not run: QA browser suite; staging check after deployment
