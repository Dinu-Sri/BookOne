# CHG-20261223-tax-invoice-number — tax invoices as gazette 2481/22, and browser security headers

Status: ready-for-QA.

- Author/agent and date: Claude, 2026-12-23
- Product version and base: 2.92.0 on `76ac31e`, master. CoreGuard 2.38.0. Roadmap item 16.
- Source: gazette 2481/22 (27 March 2026), Annexure I, read directly. Its start, 1 October 2026 by gazette 2500/106, is known from two articles; the second gazette was not read.

## Tax invoice numbers

- Before: `26JUL_01/1`, restarting every month, a code of up to 40 of any characters, and two invoices posted at once could take the same number.
- After: `YYMMM_CODE_SERIAL`, for example `26JUL_BR03_1`. Code: 1 to 15 letters and digits with at least one digit. Serial: digits, continues from the month before. At most 40 characters. One number at a time per company and code.
- Separator: underscores. Earlier notes said the gazette's example has hyphens; the printed page shows underscores in the rule and in the example.
- "At least one digit but not more than fifteen digits" can mean digits or characters. Our rule satisfies both.
- Setting (Tax → VAT settings → Tax invoice numbers): Continue each month (recommended, the gazette's rule), Restart each month, Restart each year (allowed "where it is necessary"). Existing companies move to Continue once: the old value was never on a screen.
- A code saved before the rule is made to fit: symbols dropped, cut to length, `01` added when it has no digit. The settings screen shows the code as it is printed.
- Issued numbers never change. The serial goes on after an old number: after `26DEC_01/5` comes `26DEC_01_6`.

## Date of supply and printing

- Every new tax invoice keeps a date of supply: the one entered, or the invoice date. The invoice form names the field "Date of supply".
- It prints on the standard sheet and on print designs, also designs made before the rule. The standard sheet's total says LKR.
- POS: a tax invoice receipt (browser and thermal) shows a bold title, the seller's legal name, address and TIN, the buyer's address and TIN, and dates as MM/DD/YYYY. It uses the standard slip and not a POS bill design, which may leave these out. Tax invoices with an old number reprint as before.

## Browser security headers

- All pages of the app send HSTS (one year, this host only), nosniff, a rule that other websites cannot frame BookOne, a referrer rule, and a permissions rule (camera for the asset scanner, serial port for the POS printer, nothing else). `X-Powered-By` is gone.
- Not included: a script policy, which needs a value per request as in the shop app.

## Restore test script

- `scripts/production/restore-test.ps1` does the monthly restore test in one step on the owner's computer. It reads the key and the backup, and removes only the database and network it made.

## Startup schema step on a slow server

- The step compares the database with the program through a tool whose progress spinner writes more the slower the computer is. Node stopped it after 1 MB of output, and the start then failed with `drizzle-kit pull exited null`. Found by the CoreGuard lab on a fully loaded computer; a busy production server could have hit it during an update.
- The limit is now 256 MB (`packages/db/src/run-tool.ts`), and the message names the cause. What the step compares and applies is unchanged.

## Must remain correct

- Amounts, VAT, ledger and stock of every sale; document numbers (`INV-…`); numbers of issued tax invoices; backup and restore of old companies.

## CoreGuard impact

- Financial surface files touched: `apps/web/src/app/actions/commercial-docs.ts` (`nextTaxInvoiceNumber`, `loadSalesVatConfig`, the stored date of supply), `apps/web/src/app/actions/sales-settings.ts` (VAT settings), `apps/web/src/app/actions/pos-session.ts` (receipt data, read only).
- Behaviour before and after: an invoice of LKR 10,000.00 posts the same entry (receivable 11,800.00, income 10,000.00, output VAT 1,800.00). Only its number, `26DEC_BR03_1` instead of `26DEC_BR03/1`, and its date of supply differ.
- Guards/checks added: **G29** (migration 110) and **CG-T06** (high). Written first; the new application test failed on the old code because G29 refused `26DEC_01/…`, and the format helper did not exist.
- Golden events, properties, waivers: none changed.

## Migration

- `110_tax_invoice_number.sql`: setting default, `coreguard.tax_invoice_number_ok`, trigger `cg_g29_tax_invoice_number`, index `cg_tax_invoice_number_uidx`. Idempotent. Numbers with a slash are left out of the index so an old duplicate cannot stop an update. No backfill.
- **Going back to 2.91.2 or older:** everything works except posting tax invoices, which the database refuses (G29), because the old version makes numbers with a slash. Nothing is damaged. Go forward again, or have a VAT-registered company wait.

## UI/UX impact

- Screens: Tax → VAT settings (new section with existing TextRow and SelectRow), sales invoice form (label; the description column is wider and totals stay on one line; the line editor and totals are shared by all document forms), printed invoice, POS receipt.
- Shared component: `TextRow` takes an optional `rule`, checked by the browser before saving, so a refused value is not lost.
- UI rulebook: existing kit only, no native select added, one-line help, one primary button. Checked at 1280 and 375 px, no sideways scroll.
- QA repository: no rule changed.

## Checks

- Lint and type check pass. CoreGuard suite 121 files, 860 tests pass. All package tests pass; one commerce test passed its 5-second limit while the computer was fully loaded, and all 191 pass when run alone.
- The restore script was tried with a made-up backup of a local test database (6 companies).
- CoreGuard lab: guards, flows, detectors and all 12 golden companies passed. The first run failed in two parts: the schema step above, and the pilot, where the ledger writer snapshot still expected the old number `26APR_01/1` (three lines updated; accounts, amounts and dates are the same) and one test's clean-up passed its 10-second limit (now 120 seconds, like its set-up). Both parts were run again after the fixes: both pass. The browser and properties suites run in the image workflow. The commerce VAT comparison test now makes one assertion for its 32,436 pairs, because one each passed its 5-second limit on a busy computer.
- New tests: `packages/db/test/run-tool.test.ts`, `packages/accounting/test/tax-invoice-number.test.ts`, `packages/auth/test/tax-invoice-number-postgres.test.ts`, `packages/auth/test/security-headers.test.ts`, `packages/coreguard/test/tax-invoice-number-g29.postgres.test.ts`, `packages/coreguard/test/detectors/CG-T06.test.ts`.
- By hand on a local copy: settings saved and refused, an invoice posted and printed, the POS receipt page, headers on `/login`.
- Not run: a real thermal printer; a restored real company; headers behind Cloudflare.

## Outstanding

- Gazette rule 4.2: a tax invoice may hold only supplies subject to VAT. BookOne still allows exempt lines on one. The owner decides: refuse them, or split into two invoices.
- The purchaser's TIN and address are printed as entered; a missing TIN prints a dash and is not refused.
- The website may claim the format once this version is live (`taxInvoiceNumberReady`).
