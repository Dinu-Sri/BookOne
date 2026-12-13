# CHG-20261213-staging-loose-ends — Loose ends from the v2.64.x staging checks (v2.64.4)

Status: implemented and checked locally (unit and Postgres tests; the dev app against `bookone_pilot`). Found while checking v2.64.0 to v2.64.3 on staging (ZZ-TEST v2.46 VAT).

## Findings and fixes

1. **Fixed assets: "already in the opening balances" was taken on trust.** ZZ-TEST v2.46 VAT has 6 critical health findings since 11 Dec (CG-F01 and CG-F02 on 1500–1550): assets were registered as "Owned before BookOne (in the opening balances)" while the books held no opening balances for them. The findings are right; the form let it happen. `addOpeningAsset` now refuses "Yes: register it only" unless the asset account holds at least the asset's cost that is not in the register yet, and the accumulated depreciation account its depreciation to date (books balance less the register, as CG-F01/F02 count it). The message says how much the books hold and suggests entering the opening balances first or choosing "No: post it against equity". Pure rule `openingInBooksProblem` (`apps/web/src/lib/assets.ts`), query `notInRegister` (`apps/web/src/lib/assets-db.ts`). The ZZ-TEST data itself is left as it is: it is QA test data.
2. **Health heading.** The asset checks share the `subledgers` area, shown as "Customers & suppliers". The group is now "Customers, suppliers and assets" (label only; no check or area changed).
3. **Receivables figures on the dashboard disagreed.** ZZ-TEST VAT showed receivables 57.3K (the 1300 ledger balance) and "58,250 overdue of 59,250" (open documents). The aging strip now says "of … open invoices" ("open bills" for suppliers) and, when the open documents and the control account differ, adds a line with the books' balance and the difference ("credit notes not yet set against an invoice, or journals"). Credit POS sales are now open customer items in the aging (`AR_INVOICE_TYPES` gains `pos_sale`, as `AR_BALANCE_TYPES` and receiving payments already had).
4. **React error #418 on the dashboard and POS.** POS rendered the printer status ("Printer: …" on the server, "Not connected" in the browser) and the Web Serial checks during the first render; they are now filled in after mount. The dashboard's "figures as of" stamp and the header date were formatted without a time zone (the server runs in UTC); both now use Asia/Colombo. POS money uses `en-LK` instead of the server's default locale.
5. **Cheque deposit looked as if nothing happened.** Reproduced locally: the deposit saved in 2.6 s and the toast showed, but the form stayed on screen until the page came back (11 s on the dev server). The form now gives way at once to "Deposited · Updating this page…". Checked: the notice at 4.1 s, the page as Deposited at 6.1 s.
6. **AI agent and liability accounts.** The agent proposes only income and expense accounts because a person can pick only those in the reconciliation workbench, and that entry is posted as a sale or an expense. Allowing balance-sheet accounts needs its own posting type (cash flow reads the type), CoreGuard rules first, and a design note; it is left for its own change. Fixed now: a chosen account the entry cannot use was silently swapped for 4300 Other income or 6800 General expense; it is now refused with a message.

## Tests

- `packages/auth/test/asset-opening-in-books.test.ts` (new): accepted when the books hold it; refused on cost or depreciation; counts in cents.
- `packages/auth/test/assets-copies-postgres.test.ts`: refused when the books hold nothing beyond the register, nothing registered, no finding (ran against the local test database: 4 passed).
- `packages/auth/test/bank-recon-book-balance.test.ts`: a chosen account is refused before any default is picked.
- `apps/web/e2e/coreguard-health.spec.ts`: the renamed heading.

## CoreGuard impact (required)

- No check, guard, ratchet or ruleset change. The opening-asset refusal prevents the state CG-F01 (cost) and CG-F02 (accumulated depreciation) report, and counts the same way; the Postgres test runs the sentinel after the refusal and expects no findings.
- The reconciliation refusal keeps entries on the account a person picked; CG-L15 and guard G24 are unchanged.
- Financial surface: unchanged (`apps/web/src/app/actions/assets.ts` and `bank-reconciliation.ts` are already listed).

## UI rulebook checklist

Existing classes and registry controls only; the deposit notice reuses `ux-card`; the aging note is one muted line (`dash-strip-note`). Checked on the dev app: dashboard aging strip, POS printer status (no console errors), cheque deposit flow.

## After deploy (staging)

ZZ-TEST v2.46 VAT dashboard: the customer strip shows "open invoices" and a line with the books' 1300 balance and the difference. No #418 in the console on the dashboard or POS. Control Room health: the asset findings sit under "Customers, suppliers and assets". Adding an asset owned before BookOne with "Yes: register it only" on an account with no opening balance is refused.

### Checked on staging, v2.65.0 · cd8b510 (2026-12-13)

All as above: the dashboard says "of 58,250.00 LKR open invoices" and "Receivables in the books 57,250.00. The 1,000.00 difference is credit notes not yet set against an invoice"; no console errors on the dashboard or POS (printer reads "Not connected"); the health page lists the six asset findings under "Customers, suppliers and assets"; an opening asset "register it only" on 1540 with nothing in the books was refused ("The books hold LKR 0.00 on account 1540 that is not in the register yet…"). Nothing was saved.

