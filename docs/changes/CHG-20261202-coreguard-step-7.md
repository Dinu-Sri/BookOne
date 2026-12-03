# CHG-20261202-coreguard-step-7 — One posting service (`packages/ledger-core`)

Status: implemented. CI passed on `19c2500` (Production Check 46927864059, Docker web image 46927863966). Pushed directly to master.

- Author/agent and date: Claude Code (Opus 5.5), from 2026-12-02. Owner instruction: "work on step 6,7,8 all 3 together".
- Base `e29e6c0` (2.39.0). Each part is its own commit and version.
- QA repository revision and companion change: none. The guide wants BR-4 and BR-5 in `bookone-qa` before 7i; that repository is outside the owner's push authorization.
- Must remain correct: the same amounts on the same accounts. Proof: `packages/auth/test/coreguard-ledger-writers-postgres.test.ts` runs the real actions and compares every row they write with a snapshot **taken from the old writers** before the first move, and the company's trial balance with it. A changed snapshot line is a changed posting and is listed below.

## Parts

| Part | Version | Content |
| --- | --- | --- |
| 7a | 2.40.0 | `packages/ledger-core` (`postOperation`, `reverseOperation`), migration 064, `inventory_movements.source_line_id`, `useOperationKey()`, snapshot of all writers. No writer uses the service yet. |
| 7b | 2.40.1 | Advances and opening balances. `post-balanced-journal.ts` is gone; `ledger-lines.ts` only resolves accounts. |
| 7c | 2.40.2 | Simple Entry and reversals, with their callers in the cashbook, bank import and bank reconciliation. |
| 7d | 2.40.3 | Hire deposits, refunds and charges. `postOperation` can put the party on the lines that must name one. |
| 7e | 2.40.4 | Incorporation of a sole proprietor. Its snapshot was taken from the old writer first. |
| 7f | 2.40.5 | Opening stock, adjustments, transfers, unassigned stock, hire dispatch, return and bay release, cost lots, sample catalog. |
| 7g | 2.40.6 | Customer invoices and vendor bills from Documents, receipts and supplier payments. |
| 7h | 2.40.7 | Sales, purchases, POS, returns, goods receipts, conversions and bill approval. No file outside `packages/ledger-core` writes to the ledger (`ledgerWriterFiles` 1 → 0). |
| 7i | 2.40.8 | Every customer, supplier and advance line names the party. Migration 065 (guard G10), checks CG-A08, A11 and I06. |
| Fixes | 2.40.9 | Findings of the gate on Step 7. |

## Decisions and differences from the guide

- `allocations` arrive in `postOperation` with Step 8, because their payer and debtor columns do.
- `PostOperationInput` has a few more fields the old writers need: `transaction.amount` (a sale's amount is not the sum of its debits, which include cost of sales), `categoryConfidence`, `isAlreadySettled`, `entryNotes`, `audit.action` and `audit.notes`. Lines do not inherit brand and location.
- A reversal copies the original line by line and keeps the brand, location and personal/business side of the original.
- Operation keys are kept as they are; nothing deletes old ones.
- The pilot clean-up now also removes operation keys, month locks, advances, hire events and settings rows.

- An action that posts and also writes its own record runs inside `runOperation` (web: `oncePerForm`), so the whole action happens once per form. Each posting inside it has a key derived from the form's key.

## Behaviour changes

| Part | Before | After |
| --- | --- | --- |
| 7b | The advances screen made its key from type, party, date and amount. A second equal advance on the same day was silently treated as a repeat and not saved. | One key per opened form. Both advances are saved. |
| 7b | An error in an advance or opening balance escaped the action's `catch`, so the person saw a general failure. | The plain message is shown. |
| 7b | No message for a missing or reused form key. | "Reload the page" and "already saved" messages. |
| 7c | The reversal of a personal or business entry did not keep that side, so it was missing from totals of one side only. | It keeps the side of the original. These are the only two changed snapshot lines; the trial balance is the same. Old reversals are not corrected. |
| 7c | In the cashbook, an edit that failed after its reversal could not be tried again. | The retry continues after the reversal. |
| 7c | A bank line entered twice at the same moment, or again after a lost reply, gave two entries. | One entry, until that entry is reversed (`bank-line-key.ts`). |
| 7d | Hire charges read the open deposit before locking it, so two people could use the same deposit. A second click collected a deposit twice. | Read under the lock; one key per form. |
| 7d | Hire deposit lines did not name the customer. | The receivable line of an applied deposit does. |
| 7e | The opening entry of a new company had no audit row of its own. | It has one. |
| 7f | A double click on a stock document, a hire return or "Mark ready" moved stock twice. | Once per form. A document line can move stock once (`source_line_id`). |
| 7g | Receiving payments made a new key on every click, so a second click could pay twice. Pay vendors had no key. | One key per form. A refused payment is not remembered, so it can be corrected. Another amount with the same key is refused (BUG-0032). |
| 7g | The audit row of a payment had the payment id twice, as record id and inside the new values. | Only as record id (four changed snapshot lines). |
| 7h | The POS terminal sent no form key, so a lost reply or double click could sell or refund twice. Converting an order and approving a bill had no key either. | One key per sale, return, conversion and approval. |
| 7h | The same key with other contents returned the first document as if the change was saved. | Refused: "already saved". |
| 7h | The audit row of an approved bill held the entry id in its new values. | It does not (one changed snapshot line); the document holds it. |
| 7h | Receivable and payable lines of these documents named no party. | They do. |
| 7i | Simple Entry on a customer or supplier account named nobody. | The typed name becomes the party. An unknown customer or supplier is added, as invoices and bills already do. An unknown staff member is refused. This also applies to bank lines entered that way. |
| 7i | Opening balances took one line for all customers together. | One line for each customer, supplier or staff member, chosen from a list. |
| 7i | Advances named nobody on their control line. | They do. |
| 7i | Incorporation moved customers and suppliers as one sum, and did not create them in the new company. | One line for each, and the customers and suppliers are created by name. Their open documents are still not moved. |
| 7i | A merged duplicate kept its posted lines without a link to the party that is left. | `parties.merged_into_id` links them. A reversal uses the party that is left. |
| 7i | A renamed party with posted entries but no documents could be deleted. | Refused. |

## 7i — decisions

- **Old entries are not changed.** CG-A08 reads their party from the document, payment or advance they belong to. What has none (an old Simple Entry) is left to the control totals, CG-A01 and CG-A02.
- **Difference from Appendix A.065:** the reversal of an entry from before the guard may mirror it without a party. Without this, old entries could never be corrected. Tested: the mirror must have the same account, the same amount and the opposite side.
- CG-A10 needs the operation key on allocations, so it comes with Step 8.
- A wrong bill or invoice balance is now two findings: the company total and the party.

## Found on the way, not changed

- Hire items reported missing on return reduce stock on hand, but not the cost lots and not the Inventory account. CG-I02 will report it. This needs an owner decision on the write-off account, so it is a follow-up.
- Incorporation copies the income and expense balances of the old books into the opening entry of the new company, and it makes the company before it posts, so a failure in between leaves an empty company and archived old books.
- "Invoice hire charges" passes no location, so it fails for a company with two or more locations.

## Checks executed

7a, throwaway `postgres:16-alpine`, Windows 11:

- Flows C2, C3, C4 (8 cases): 5 failed without migration 064, then 14/14 flow cases passed with it.
- `@bookone/ledger-core` 17/17 on the real schema, with the same flows against `postOperation` and `reverseOperation`. The service was written before these tests, so they have no red run.
- Snapshot test 6/6, three runs with the same result.

7i, same machine: ledger-core 19/19, accounting 320/320, db 5/5, agent-bridge 167/167, auth 292/292, coreguard-worker and coreguard all passed after two expectations were updated (the extra CG-A08 finding). No snapshot line changed in 7i: amounts and accounts are the same.

## UI/UX impact and existing-design compatibility

Up to 7h, no layout, text or control changed on any screen. `IdempotencyField` uses the new hook and still sends the same field. The advances and opening balance screens keep one key per opened form. New error messages appear in the existing error places. External QA rules and cases: none touched; none run. Not checked in a browser: the advances and opening balance screens.

7i changes **Opening balances** only: when the chosen account must name somebody, a second list (`SelectField`) appears under the account in the same line. The rest of the line, the Preview rule and the test ids are as before; new ids are `open-party-*`. One new class, `.opening-account`. It was not checked in a browser or with assistive technology.

Rule book checklist for that line: registry control, plain words, shown only when it applies, empty list says what to do, sentence case in the new text. The old upper-case column heads of this screen are unchanged.

## CoreGuard impact (required when the diff touches the financial surface)

- Financial surface files touched: `packages/ledger-core/**`, `packages/coreguard/**`, `packages/db/migrations/064_coreguard_operations.sql`, `packages/db/src/schema/inventory.ts`, `scripts/coreguard/**`, and every file named in the parts table.
- Behaviour before → after: a document that names its source can have one live posting; a document line can move stock once. Advances name their source since 7b.
- Guards/checks that cover this: G01–G07, G09 and CG-P01 (expects the new function and indexes).
- Guards/checks added or changed: `coreguard.claim_operation`, `cg_post_once_live`, `cg_movement_once`.
- Golden events, properties, tolerances, waivers: none.
- 7i adds guard G10 and checks CG-A08, CG-A11 and CG-I06. Red evidence: 8 of 22 cases failed before the migration and checks existed, then 22/22 passed.
- CoreGuard version: 2.1.0 → 2.2.0 (7a) → 2.3.0 (7i).
