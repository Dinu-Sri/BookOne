# CHG-20261203-coreguard-step-8 — Allocations and third-party payments

Status: implemented; no image from `0a03024` (see CI below). Pushed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-03. Owner instructions: "work on step 6,7,8 all 3 together" and "agree to all" (2026-12-03).
- Product version and base: 2.40.9 → 2.41.x; base `19c2500`.
- QA repository revision and companion change: rules first, as the guide asks. `bookone-qa` `24625bf`, rulebook 1.1.0, hash `fc380c2ee8829dc7ad3fee6de49cdd9d7d325470bc4e37f97eae4e4bacffb0c7`: RB-PAY-03 (BR-1), RB-PAY-04 (BR-2), RB-PAY-05 (BR-3), RB-INV-05 (BR-4), RB-PUR-02 (BR-5), RB-ACC-02 (BR-6). The browser journey for the customer statement is not written.
- Codebase Memory MCP: not available in this session; discovery used grep.

## Owner decisions of 2026-12-03

| Topic | Decision |
| --- | --- |
| Rules BR-1 to BR-6 | Pushed to `bookone-qa` |
| Hire items missing on return | Written off to 5150 Rental fleet write-off |
| VAT on advances | Waiver CGW-0001, staging, until 2027-03-03 |
| Branch protection (B3) | Not yet |
| Lab | CI only. Staging now has the same default as production (`COREGUARD_LAB_ENABLED` 0), because the owner wants both to match. Guide D14 says so. It had no effect before either. |

## Parts

| Part | Version | What |
| --- | --- | --- |
| 8a | 2.41.0 | Migration 066, guard G11, checks CG-A04, A09, A10, A12; `allocate` in ledger-core; the three old allocation writers use it |
| 8b | 2.42.0 | Type of business, third-party settings, "Paid by" on Receive payment, the text on receipt, invoice and return, refund of a customer credit to who paid (BR-2), money before the invoice is an advance for a VAT company (BR-3) |
| Hire | 2.42.0 | Hire items missing on return: Dr 5150 Rental fleet write-off, Cr 5100, stock lots and on-hand in the same posting |
| BR-4 | 2.42.0 | A sale of a physical product at zero cost is refused; BR-5 and BR-6 were already so, BR-5 now has a test |

## Decisions and differences from the guide

- **Columns:** the migration also adds the columns, so an existing database gets them. `businessSector` is on `company_profiles`: there is no `company_settings` table.
- **Payment in parts:** the part not allocated yet is on the control account but on no document. CG-A01, A02 and A08 (revision 2) count it as an open item.
- **CG-A09:** a receipt stores its payer as text only, so "payer is not the receipt's party" is checked as "one payment, one payer".
- **CG-A04 and A12:** a paid amount above the allocations is in A12, because money also comes from a cash sale or a hire deposit.
- **CG-A12, attachments:** only payments recorded after the company turned the requirement on.
- **Undo:** reversing a receipt or payment on the Transactions screen now adds reversing allocations and opens its invoices again. Before, the invoice stayed paid and the books disagreed. Refused instead of leaving the books wrong: reversing an invoice that has payments, an applied advance, or an applied return.
- **Returns:** a return against a source that is not posted no longer changes that source's balance.

- **Permission:** `sales.third_party_refund.approve`, in the form of the existing catalog (the guide calls it `approve_third_party_refund`). Owner and admin get it from their templates.
- **Refund amounts:** who paid can get back what they paid less earlier refunds. The customer gets more than their own share only with the approval, a reason and a proof (audit action `APPROVE_THIRD_PARTY_REFUND`). Nobody else can be refunded. A cash-settled return is refused when someone else paid the invoice; save it as a credit, then refund.
- **Customer statement:** BookOne has no customer statement screen. The text of the guide shows on the receipt, the invoice and the return.
- **Proof:** the file key is checked for the company, not for existence in storage.
- **Ageing on a past date:** an undone payment counts until the day it was undone.
- **BR-4 and web shops:** a website order for a physical product without a cost is refused until the cost is set, because web orders post invoices. How the connector retries a refused order was not checked. Products of the web-shop practice catalog (own SKU `SAMPLE-…`) have no cost on purpose and are exempt.
- **Missing hire items recorded before this version** are not corrected. The Health check may show them; a stock adjustment fixes them.

## Found, not fixed

- "Invoice hire charges" fails with two or more locations.
- Incorporation copies income and expense balances, does not move open documents, and is not one transaction.

- Reversing the entry of an unpaid invoice or bill on the Transactions screen leaves the document open. CG-A01, A02 and A08 report it.

## UI/UX impact and existing-design compatibility

- Reused: `.ux-*` kit, settings kit, `SelectField`, `DateField`, `TextField`, `FormBackLink`, `Button`, `askConfirm`, `withFormPending`, `pushStatusToast`. Added to `globals.css`: `.pay-grid`, `.pay-sub`, `.pay-table`. Added `formatLKR2` (always two decimals) next to `formatLKR`; only the new parts use it.
- External QA: `bookone-qa` `24625bf`, `ux/workbook.json` SHA256 `c6fb86e2473c7e981051a7e36382841fc1f9bb89515017dc13bb34ee038ae74b`. Rules UX-001, 002, 005, 011, 013, 014, 021, 022, 029, 030. WB cases: none named for these flows. QA has not run any case.
- Direct screens: Receive payment, receipt, sales invoice, sales return, Company details, Sales settings, company setup. Shared consumers changed: `settings-kit` (`SelectRow` got an optional `onValue`), `list-page.tsx` (one new function).
- Sizes checked with screenshots on synthetic data: 1920×860, 1366×768, 768×1024; no sideways scroll of the page (asserted by the spec). The first pass showed a card without top spacing, the amount box off screen at 768, a wrapped amount, and a receipt that named the customer as who paid; fixed and rechecked.
- Not checked: the new question in company setup on screen, attaching a real proof file in the browser, screen reader, full keyboard pass, zoom.
- Revert: the columns stay; hide "Paid by" with the setting.

Rule book checklist:

- [x] Purpose sentence and exactly one primary action per view. Exception: settings screens repeat the same Save button, as before
- [x] No jargon, ids or enums on the main surface; technical detail folded. Exception: account codes in account lists, as elsewhere
- [x] Sentence case; no uppercase labels (the printed receipt keeps its existing design)
- [x] Only applicable actions shown; long text folded
- [x] Status words plus Badge tone; one counting unit across screens (document badges unchanged)
- [x] Sums as a statement; money with 2 decimals in the new parts. The invoice and return cards above them still use the old format
- [x] Empty, finished and error states say what to do next
- [x] Nothing posted, published or approved without a person
- [x] No browser pop-ups
- [x] Checked at 1920, 1366×768 and 768×1024
- [x] Registry controls only; the amount box in the invoice table is the existing `AllocationAmountField`

## Checks executed

Throwaway container `postgres:16-alpine`, Windows 11.

- `@bookone/ledger-core` 23/23, `accounting` 320/320, `db` 5/5, `agent-bridge` 167/167, `coreguard-worker` 28/28, `auth` 305/305, `coreguard` 195/195. Run before the last layout change of the invoice table.
- `pnpm coreguard:pilot` with the browser lane on a fresh database: PASS. Sentinel 0 findings, browser 10/10. The first run failed: three database tests passed the 5 s limit on this busy machine (no wrong value); `packages/auth/vitest.config.ts` now allows 60 s, as most of these tests already did.
- CI on `0a03024`: Production Check [47043372579](https://github.com/Dinu-Sri/BookOne/actions/runs/47043372579) passed. Docker web image [47043372530](https://github.com/Dinu-Sri/BookOne/actions/runs/47043372530) **failed**: one browser test (`coreguard-bank-recon.spec.ts`) opened a page while the sign-in was still loading another one. 9 of 10 passed. So no image of v2.42.0 was published; the next version carries it. Fixed in CHG-20261203-coreguard-step-11 (`apps/web/e2e/login.ts`).

## CoreGuard impact (required when the diff touches the financial surface)

- Financial surface files touched: `packages/ledger-core/**`, `packages/coreguard/**`, `packages/db/migrations/066_coreguard_allocations.sql`, `packages/db/src/schema/company-settings.ts`, `documents.ts`, `advances.ts`, `commercial-docs.ts`, `record-entry.ts`, `rental-bookings.ts`, `third-party-payments.ts`, `sales-settings.ts`, `payment-idempotency.ts`.
- Behaviour before → after: receipt 70,800.00 for someone else's invoice: before, recorded as if the customer paid; after, refused without reason and reference. A hire item of cost 500.00 missing on return: before, the quantity fell without a ledger entry or a stock lot; after, Dr 5150 500.00, Cr 5100 500.00. A physical product sold with cost 0.00: before, posted with profit equal to the price; after, refused. A receipt from a customer without an open invoice in a VAT company: before, credited to receivables; after, refused with the advice to record an advance.
- Guards/checks that cover this: G04, G06, G11; CG-A01, A02, A04, A08, A09, A10, A12.
- Guards/checks added or changed: G11 and G04 for allocations added; A04, A09, A10, A12 added at revision 1; A01, A02, A08 revision 2.
- Golden events: GC-001 E25a, E25b, E25d1, E25d2, E25d3 in `packages/ledger-core/test/allocations.postgres.test.ts`, with the amounts of the draft answer key.
- Red evidence: before the migration and checks existed, 7 of the 10 G11 cases and all 9 new detector cases failed (the other 3 G11 cases expect success). The ledger-core allocation tests were written before the code but not run before it. 8b: all 9 cases of `coreguard-third-party-postgres.test.ts` failed before the code; the receipt name check failed before its fix.
- CoreGuard version: 2.3.0 → 2.4.0.
- Waivers used: none. CGW-0001 is for the golden replay, which is not built.
