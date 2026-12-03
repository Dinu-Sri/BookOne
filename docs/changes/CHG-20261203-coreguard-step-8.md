# CHG-20261203-coreguard-step-8 — Allocations and third-party payments

Status: in progress. Pushed directly to master (owner decision 2026-12-02).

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

## Decisions and differences from the guide

- **Columns:** the migration also adds the columns, so an existing database gets them. `businessSector` is on `company_profiles`: there is no `company_settings` table.
- **Payment in parts:** the part not allocated yet is on the control account but on no document. CG-A01, A02 and A08 (revision 2) count it as an open item.
- **CG-A09:** a receipt stores its payer as text only, so "payer is not the receipt's party" is checked as "one payment, one payer".
- **CG-A04 and A12:** a paid amount above the allocations is in A12, because money also comes from a cash sale or a hire deposit.
- **CG-A12, attachments:** only payments recorded after the company turned the requirement on.
- **Undo:** reversing a receipt or payment on the Transactions screen now adds reversing allocations and opens its invoices again. Before, the invoice stayed paid and the books disagreed. Refused instead of leaving the books wrong: reversing an invoice that has payments, an applied advance, or an applied return.
- **Returns:** a return against a source that is not posted no longer changes that source's balance.

## Found, not fixed

- Reversing the entry of an unpaid invoice or bill on the Transactions screen leaves the document open. CG-A01, A02 and A08 report it.

## CoreGuard impact (required when the diff touches the financial surface)

- Financial surface files touched: `packages/ledger-core/**`, `packages/coreguard/**`, `packages/db/migrations/066_coreguard_allocations.sql`, `documents.ts`, `advances.ts`, `commercial-docs.ts`.
- Behaviour before → after: receipt 70,800.00 for someone else's invoice: before, recorded as if the customer paid; after, refused without reason and reference.
- Guards/checks that cover this: G04, G06, G11; CG-A01, A02, A04, A08, A09, A10, A12.
- Guards/checks added or changed: G11 and G04 for allocations added; A04, A09, A10, A12 added at revision 1; A01, A02, A08 revision 2.
- Golden events: GC-001 E25a, E25b, E25d1, E25d2, E25d3 in `packages/ledger-core/test/allocations.postgres.test.ts`, with the amounts of the draft answer key.
- Red evidence: before the migration and checks existed, 7 of the 10 G11 cases and all 9 new detector cases failed (the other 3 G11 cases expect success). The ledger-core allocation tests were written before the code but not run before it.
- CoreGuard version: 2.3.0 → 2.4.0.
- Waivers used: none. CGW-0001 is for the golden replay, which is not built.
