# CHG-20261224-opening-stock-date — opening stock with its own date; moving a running business into BookOne

Status: ready-for-QA.

- Author/agent and date: Claude, 2026-12-24
- Version: 2.94.0, base `cc6993f`, master
- QA repository revision: `24625bfbb1dc`; no companion change yet
- Intended behaviour: a new product with 10 units at 250.00 on 2026-04-01 posts Dr 5100 2,500 / Cr 3000 2,500 on 1 April, and its movement and cost lot carry 1 April. Before, all three were dated the day of entry, so sales entered for April came before their own opening stock
- Existing behaviour that must remain correct: no date means today; products without an opening quantity post nothing; editing a product cannot change its opening stock
- Small change of the default: today is the day in Sri Lanka, not the UTC day (they differed from midnight to 05:30)
- Actual changed paths: `apps/web/src/lib/opening-stock-date.ts` (new), `apps/web/src/app/actions/inventory.ts` (`createProductFromFormInner`), `apps/web/src/components/inventory/product-form.tsx`, `apps/web/content/docs/inventory/products.mdx`, tests below, `docs/MOVE_IN_DESIGN.md`, roadmap item 18
- Accounting and stock effects: only the date of the opening entry of a new product. Accounts and amounts are unchanged
- Migrations: none
- Dependencies, settings, deployment: none
- Known limits: opening stock is entered only while creating a product; one opening place and date for each product; a purchase older than an existing later sale of the item is still refused
- Next exact action: owner enters April on staging, then S2 (product import)

## UI/UX impact and existing-design compatibility

- One registry `DateField` in the Stock tab of New product, between Opening qty and Opening location. No new styles
- Edit product is unchanged; no other screen uses `ProductForm`
- External UX/UXW/WB refs: none assigned for this field; QA companion review pending

## CoreGuard impact

- Financial surface files touched: `apps/web/src/app/actions/inventory.ts`
- Covered by: G05 (closed months, on both the journal and the movement), CG-I01, CG-I02, CG-I03, CG-I06
- Guards and checks added or changed: none. The date is an input of an existing posting, and G05 already refuses closed months
- Golden: GC-001 E03 now sends the date of the event. The answer key is unchanged
- Example worked by hand: opening 10 at 250 on 1 April, 5 bought at 300 on 10 May, 12 sold on 10 June: cost of sales 10 × 250 + 2 × 300 = 3,100, 3 left at 300
- Red evidence, before the code: journal, lot and movement were 2026-12-24 instead of 2026-04-01; a date in 2999 was accepted
- Waivers: none
- CoreGuard version: 2.39.0, unchanged

## Checks

- `pnpm lint` and `pnpm typecheck`: passed. `pnpm turbo run test --continue --force`: 13 of 13 packages passed (database tests are run apart, below)
- Local Postgres 16: opening stock, stock costs, stock documents, ledger writers, golden companies, stocktake posting and third-party suites passed. The first run failed on a new test that planted an incomplete month lock (CG-S03 reported it); the test now closes the month with the real action inside a transaction that is rolled back
- Browser, local build: New product → Stock, 10 at 250.00 dated 1 April 2026: the journal (5100 / 3000) and the stock ledger show 1 April
- Not run: QA browser suite; staging check after deployment
