# CHG-20261210-asset-purchase-accounts — Purchases can be posted to a fixed asset account

Status: implemented; to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Found in the staging flow check under the owner instruction "redeployed. go ahead" (2026-12-10): Cash Purchases, Purchases (bills), purchase orders and imports offered expense accounts only, so an asset could not be bought into its category cost account (1500) and "Add asset from a purchase" never had anything to add. The server already posts a line to any account it is given (the GC-003 replay buys chairs into 1500 this way).
- Product version: 2.53.3 → 2.53.4; base 53ac5f0. CoreGuard unchanged (2.13.0).
- Design: [ASSETS_MODULE_DESIGN.md](../ASSETS_MODULE_DESIGN.md) phase A "capitalise from bill or cash purchase".
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Area | Now |
|---|---|
| Purchase screens' account list (`getDocumentFormOptions().expenseAccounts`) | Expense accounts plus the cost account of each fixed asset category, named "… (fixed asset)" (active ones only). Never accumulated depreciation or cash accounts. Companies without asset categories see the same list as before |
| Hint | When a fixed asset account is chosen: "A fixed asset: after saving, add it under Fixed assets → Add asset so it is depreciated." |
| Code | Pure `purchaseAccountOptions` in `apps/web/src/lib/purchase-accounts.ts` |

## Effect on existing data

None.

## UI/UX impact

The purchase form keeps its existing account field (a native select already listed in the UI-02 baseline; not changed here) and gains one help line.

- [x] Plain words; the hint names the next step
- [ ] Checked on staging after the image is published

Shared consumers: `getDocumentFormOptions` feeds purchase orders, purchases, cash purchases, imports and returns; their list only grows for companies with asset categories. Sales screens use `revenueAccounts` (unchanged).

## CoreGuard impact (required)

Posting is unchanged: the cash purchase and bill builders already post the line to the account given (`buildCashPurchasePosting`, GC-003 E02). A purchase posted to a category cost account raises CG-F01 (register cost ≠ cost account) until the asset is added to the register, which is the intended reminder; CG-F05 caps what can be added from it. No check, guard, ratchet or lock change. `apps/web/src/app/actions/documents.ts` is on the financial surface.

## Evidence

- `packages/auth/test/purchase-account-options.test.ts` (3), failed first (module missing): expense only without categories; cost account added and marked, never accumulated depreciation or cash; inactive cost account left out.
- Workspace `pnpm lint` exit 0, `pnpm typecheck` exit 0, `pnpm test` 10/10 packages green.
