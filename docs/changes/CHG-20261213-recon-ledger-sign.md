# CHG-20261213-recon-ledger-sign — Reconciliation reads the bank's ledger; workbench beside the AI panel (v2.64.1, v2.64.2, v2.64.3)

Status: implemented and checked locally (unit, detector and registry tests; the dev app against `bookone_pilot`). Found while checking v2.64.0 on staging.

- Author/agent and date: Claude (Opus 5.5), 2026-12-13. Owner instruction: "v2.64.0 is live now, check it" (standing instruction: push to live with any fixes found on testing).
- Product version: 2.64.0 → 2.64.1. CoreGuard 2.19.0 → 2.20.0.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Staging check of v2.64.0 (staging.clossyan.com, ZZ-TEST v2.46 VAT)

- Version stamp `v2.64.0 · 5c0fb8a`. Ask the books with the live Anthropic model (Claude Sonnet 5.5): net sales LKR 106,500, loss LKR 53,025 and the customer balance table, the same figures as the dashboard and reports.
- A 10-line test statement for Commercial Bank (1100), 8–12 Dec, imported. "Reconcile with AI" ran with the live model: run done, 5 suggestions (1 to add, 4 unclear), LKR 16.27. SMS ALERT CHG → add to 6600 (confirmed: BookOne −91,300); CEFT JAYASINGHE → asks which customer; the customer advance and the hire deposit → not booked as income (both are in BookOne on another account); the returned cheque → asks the person to check. "Not right" on the hire deposit with a reason put the line back as Bank only. Tasks tab and AI Settings (usage by job, defaults) correct.

## Findings and fixes

| # | Where | Finding | Fix |
|---|---|---|---|
| 1 | Workbench, statement import, reconciliation agent | A dishonoured cheque (`CHQ-RTN-…`, an `invoice_bill` row marked `money_in` against the bank, ledger Cr bank) was shown as **money in**. The rules engine then offered the cheque *deposit* as its match, and the amount check before confirming (also direction based) would have accepted it; the agent was misled the same way | BookOne entries are signed from their journal lines on the bank (`lib/bank-ledger-sign.ts`: `bankLedgerNet`, `signedBankAmount`) in the candidate list, the case list, the compare view, waiting-to-clear totals, the statement import and the agent's `recon_open_items`/`recon_find_book`. The direction is used only for an entry with no line on that bank. New CoreGuard check **CG-L15** (high) finds a confirmed match the ledger does not support |
| 2 | Workbench beside the docked AI panel (1366) | The header did not wrap; with "Reconcile with AI" added it forced the grid to 945px inside 862px, so the panel covered "Left to explain", "Confirm sure matches", the BookOne amounts, and the dock's reason wrapped one word a line | The grid never grows past its space, the header wraps, and below 900px of its own width (container query on `.brc-page`) the workbench stacks like a narrow screen |
| 3 | Tasks tab | "Reconcile with AI" while the workbench says "Run AI again" for the same reconciliation | Same words: "Run AI again" once it has a run |

Pilot database, read before the fix: besides cheque returns, two POS sales and one return part-paid with loyalty points moved less cash than their totals; the ledger reading shows the cash that moved.

## Checked locally (bookone_pilot)

A cheque recorded, deposited to 1100 against a new invoice and marked returned: `CHQ-RTN-0001` is `money_in` 4,500 with ledger −4,500 on 1100. The candidate query for the December reconciliation now gives −4,500 for it and the same figures as before for every other entry. The workbench (compare and case list) loaded. Wrong in v2.64.1: Refresh did not add the new entries, which was the v2.64.2 failure below, not old behaviour.

Tests: CG-L15 detector (2 cases) and registry; `ai-reconcile.test.ts` 15 (ledger sign for the agent and the workbench helper).

## v2.64.2 — the CI failure on v2.64.1

The Docker image workflow failed on `e2e/coreguard-bank-recon.spec.ts`: the reconciliation page showed `Failed query: … WHERE "transaction_id" = "id" …` instead of the board. In a select from `transactions` alone (no join) Drizzle writes that table's columns without its name, so the ledger subquery's `id`, `voided_at`, `amount` and `side` were ambiguous and Postgres rejected the book candidates query (opening a reconciliation, Refresh, the statement import's candidates). Selects with a join qualified their columns, which is why the case list and compare query had worked locally.

Fix: `bankLedgerNet` writes its subquery with its own aliases and names the outer `"transactions"."id"`. Regression test `packages/auth/test/bank-ledger-sign.test.ts` renders the query from `transactions` alone and requires every column qualified (fails on v2.64.1, passes now). Reproduced and rechecked with the pilot's browser test run locally (restricted app login, production build).

## v2.64.3 — staging check of v2.64.2; the dock covered rows beside the AI panel

Staging v2.64.2 · 85e9593 (both workflows green), ZZ-TEST v2.46 VAT: the returned cheque line and CHQ-RTN-0001 now both read −12,500 and can be confirmed together (not confirmed, test data left as it was); Refresh rebuilt the suggestions (matched 6: the deposit with "Payment for INV-20261208-0001", the returned cheque with CHQ-RTN-0001, and the 59,000 customer advance that had not been picked up before); a company recheck on the v2.64.2 worker (CoreGuard 2.20.0) raised no CG-L15 finding. The AI note on the returned cheque line still has the wording of its run before the fix until Run AI again.

Finding: at 1366×768 with the AI panel docked the workbench stacks (no horizontal overflow, nothing past the panel), but the action dock covered the last BookOne rows (the bank charge and CHQ-RTN-0001) and scrolling did not move them out. The v2.64.1 container rule `.brc.brc-v2 { height: auto }` lost to the more specific full-window rule `.brc-page .brc.brc-v2 { height: calc(100dvh - …) }`, so the stacked board kept a fixed grid row and its lists ran under the sticky dock. Fix: the container rule uses the same selector. Checked on staging by injecting the rule (no row under the dock at the bottom of the page) and locally on the dev app after the change.

## CoreGuard impact (required)

- New check **CG-L15** (high, area `ledger`, revision 1): a confirmed reconciliation case (`match_1_1`, `group_match`, `transfer`, `create_entry`) whose bank lines do not add up to the ledger's movement on the session's bank account for its BookOne entries. Two detector cases (reversed sign and an entry that never moved the bank are found; a correct match and an unconfirmed suggestion are not). Ratchet 62 checks; ruleset lock regenerated. CHANGELOG 2.20.0, IMPLEMENTATION_GUIDE.
- Existing checks and guards that still cover this area: CG-X02 (an AI suggestion confirmed without a person) and guard G24 (`trg_g24_ai_cases`) are unchanged; the cheque dishonour posting (guard G13, `cheques-g13`) is unchanged: its ledger was right, only the reconciliation's reading of it was wrong.
- Financial surface: `apps/web/src/lib/bank-ledger-sign.ts` (81 entries). Test schema `base_real.sql` gains `bank_statement_imports`, `bank_statement_lines` and the case link tables. Full CoreGuard Postgres suite: 84 files, 482 tests passed.

## UI rulebook checklist

Existing workbench classes and the shared container/stacking rules reused; no new component, no native select or date input; the stacked layout is the existing narrow-screen layout. Checked at 1366×768 with the AI panel docked (staging, CSS injected before the change) and without it.

## After deploy (staging)

Open the ZZ-TEST v2.46 VAT December reconciliation: CHQ-RTN-0001 −12,500 next to RETURNED CHQ 100231, the cheque deposit next to "Payment for INV-20261208-0001"; Run AI again; Control Room health shows CG-L15 clean. With the AI panel open at 1366 nothing is covered.
