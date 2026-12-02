# CHG-20261202-coreguard-step-7 — One posting service (`packages/ledger-core`)

Status: in progress, see the PR table. Pushed directly to master.

- Author/agent and date: Claude Code (Opus 5.5), from 2026-12-02. Owner instruction: "work on step 6,7,8 all 3 together".
- Base `e29e6c0` (2.39.0). Each part is its own commit and version.
- QA repository revision and companion change: none. The guide wants BR-4 and BR-5 in `bookone-qa` before 7i; that repository is outside the owner's push authorization.
- Must remain correct: the same amounts on the same accounts. Proof: `packages/auth/test/coreguard-ledger-writers-postgres.test.ts` runs the real actions and compares every row they write with a snapshot **taken from the old writers** before the first move, and the company's trial balance with it. A changed snapshot line is a changed posting and is listed below.

## Parts

| Part | Version | Content |
| --- | --- | --- |
| 7a | 2.40.0 | `packages/ledger-core` (`postOperation`, `reverseOperation`), migration 064, `inventory_movements.source_line_id`, `useOperationKey()`, snapshot of all writers. No writer uses the service yet. |

## Decisions and differences from the guide

- `allocations` arrive in `postOperation` with Step 8, because their payer and debtor columns do.
- `PostOperationInput` has a few more fields the old writers need: `transaction.amount` (a sale's amount is not the sum of its debits, which include cost of sales), `categoryConfidence`, `isAlreadySettled`, `entryNotes`, `audit.action` and `audit.notes`. Lines do not inherit brand and location.
- A reversal copies the original line by line and keeps the brand, location and personal/business side of the original.
- Operation keys are kept as they are; nothing deletes old ones.
- The pilot clean-up now also removes operation keys, month locks, advances, hire events and settings rows.

## Found on the way, not changed

- "Invoice hire charges" passes no location, so it fails for a company with two or more locations.

## Checks executed

7a, throwaway `postgres:16-alpine`, Windows 11:

- Flows C2, C3, C4 (8 cases): 5 failed without migration 064, then 14/14 flow cases passed with it.
- `@bookone/ledger-core` 17/17 on the real schema, with the same flows against `postOperation` and `reverseOperation`. The service was written before these tests, so they have no red run.
- Snapshot test 6/6, three runs with the same result.

## UI/UX impact and existing-design compatibility

None. `IdempotencyField` uses the new hook and still sends the same field.

## CoreGuard impact (required when the diff touches the financial surface)

- Financial surface files touched: `packages/ledger-core/**`, `packages/coreguard/**`, `packages/db/migrations/064_coreguard_operations.sql`, `packages/db/src/schema/inventory.ts`, `scripts/coreguard/**`.
- Behaviour before → after: a document that names its source can have one live posting; a document line can move stock once. No writer names its source yet, so nothing changes for users.
- Guards/checks that cover this: G01–G07, G09 and CG-P01 (expects the new function and indexes).
- Guards/checks added or changed: `coreguard.claim_operation`, `cg_post_once_live`, `cg_movement_once`.
- Golden events, properties, tolerances, waivers: none.
- CoreGuard version: 2.1.0 → 2.2.0.
