# CHG-20261224-paper-invoice-numbers — past invoices keep their paper number, and are quicker to enter

Status: ready-for-QA.

- Author/agent and date: Claude, 2026-12-24
- Version: 2.96.0, base `e684134`, master. Roadmap item 18, release S3 (`docs/MOVE_IN_DESIGN.md`)
- QA repository revision: `24625bfbb1dc`; no companion change yet
- Intended behaviour: a sales invoice dated before today has the optional box **Paper invoice no.** and the button **Post and add next**. The number is used once in a company, is shown and searched in the invoice list, and is shown on the invoice and its print
- Existing behaviour that must remain correct: an invoice dated today looks and posts as before; BookOne still gives every invoice its own number
- Small change for every past invoice: the date of supply follows the invoice date until the person changes it. Before, it stayed at today's date. For an invoice of today nothing changes
- **Post and add next** posts, then opens a new page with the same date, brand, location, invoice kind and mode of payment, and names the invoice just posted
- Actual changed paths: `packages/db/migrations/112_original_number.sql`, `packages/db/src/schema/business-documents.ts`, `apps/web/src/app/actions/commercial-docs.ts`, `document-print.ts`, `apps/web/src/lib/print-data.ts`, `components/sales/invoice-document-form.tsx`, `commercial-document-list.tsx`, `components/purchase/commercial-document-detail.tsx`, `components/print/document-print-sheet.tsx`, `components/module/document-lines-editor.tsx` (return type only), the new and edit invoice pages, help page, tests
- Migration: 112 adds the empty column `business_documents.original_number` and one index. No data changes. Rollback: the older app ignores both
- Dependencies, settings, deployment: none
- Known limits: the number cannot be added or changed after posting; purchases already have the supplier's invoice number; past invoices are entered one by one (no invoice import)
- Next exact action: S4, general journal

## UI/UX impact and existing-design compatibility

- One `TextField` and one secondary button, both shown only for a past date. **Post** and **Post & print** are unchanged
- The two date boxes and the other native fields of this form were there before and were not replaced here
- Checked at 1366 × 768: fields in line, nothing cut off
- External UX/UXW/WB refs: none assigned; QA companion review pending

## CoreGuard impact

- Financial surface files touched: `apps/web/src/app/actions/commercial-docs.ts`, migration 112
- Added: index `cg_original_number_uidx`, in the guard manifest. CoreGuard 2.40.0
- Covered by: G05 (closed months: a past invoice cannot enter one), G29 and CG-T06 (tax invoice numbers, unchanged), CG-A01, CG-I01, index `cg_post_once_live` (one live posting for each invoice)
- The number changes no amount, account, stock or tax figure
- Waivers: none

## Checks

- `pnpm lint`, web type check: passed. `packages/auth` unit tests: 562 passed
- Full CoreGuard suite on Postgres 16, in three parts: 870 tests passed, with 3 new ones for the index (`original-number.postgres.test.ts`)
- Through the real actions (`coreguard-stock-costs-postgres.test.ts`, 15 passed, 2 new): number kept beside BookOne's own, the same number refused by name whatever its capitals, a draft keeps it when posted, two invoices without a number, checks silent. The 12 golden companies also pass
- Browser, local build, 1366 × 768: an invoice dated today shows neither the box nor the button; for 5 April both appear; paper 1045 a second time is refused; list, invoice and print show the number
- Found and fixed: moving to the next form by a server redirect broke the page in the development build (React's development-only code). The next form now opens as a new page
- Not run: QA browser suite; staging check after deployment
