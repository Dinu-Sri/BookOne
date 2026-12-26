# CoreGuard financial surface

Mirror of `packages/coreguard/src/surface.ts` (added in Step 3; [IMPLEMENTATION_GUIDE.md §6.5](IMPLEMENTATION_GUIDE.md)). A diff that touches any of these paths needs a "CoreGuard impact" section in its CHG (Rule Zero, CI-1). Removing an entry needs an owner-approved waiver (§4.7, §6.6).

```
packages/accounting/**              packages/ledger-core/**          packages/coreguard/**
packages/commerce/**                packages/agent-bridge/src/**     packages/db/migrations/**
packages/db/src/archive/**          scripts/init-db.ts               scripts/coreguard/**
docker/entrypoint.sh                apps/web/src/lib/post-balanced-journal.ts
apps/web/src/lib/ledger-lines.ts    apps/web/src/lib/entry-party.ts
apps/web/src/lib/operation.ts    apps/web/src/lib/cheques.ts    apps/web/src/lib/stocktake.ts
apps/web/src/lib/stocktake-posting.ts    apps/web/src/lib/stock-moves.ts    apps/web/src/lib/withholding.ts
apps/web/src/lib/withholding-db.ts    apps/web/src/lib/assets.ts    apps/web/src/lib/assets-db.ts    apps/web/src/lib/asset-tracking.ts    apps/web/src/lib/asset-verification.ts    apps/web/src/lib/asset-writes.ts
apps/web/src/lib/loyalty-db.ts    apps/web/src/lib/ai-reconcile-tools.ts    apps/web/src/lib/bank-ledger-sign.ts    apps/web/src/lib/input-vat-db.ts
apps/web/src/lib/commerce-runtime.ts    apps/web/src/lib/storefront-api.ts    apps/web/src/app/api/storefront/**    apps/web/src/lib/shop-cards.ts    apps/web/src/app/api/shops/**
apps/web/src/lib/platform-invoices.ts    apps/web/src/lib/departments.ts    apps/web/src/lib/department-admin.ts    apps/web/src/lib/settlements.ts    apps/web/src/lib/deferred-revenue.ts    apps/web/src/lib/foreign-currency.ts
packages/db/src/schema/{accounts,transactions,journal-entries,journal-lines,business-documents,settlement-allocations,
  party-advances,opening-balances,inventory,inventory-settings,reconciliation,sales-settings,purchase-settings,
  tenants,company-settings,parties,cheques,stocktakes,withholding,settlements,deferred-revenue,foreign-currency}.ts
apps/web/src/app/actions/{record-entry,commercial-docs,documents,inventory,entity-lifecycle,rental-money,rental-bookings,
  advances,supplier-rebate,cheques,stocktakes,opening-balances,bank-reconciliation,reconciliation,statement-import,bank-import-studio,financial-statements,
  workspace,dashboard,cashbook,cashbook-banks,chart-of-accounts,accounts,parties,pos-session,pos-registers,commerce,
  agent-bridge,withholding,assets,asset-tracking,asset-verification,loyalty,ai-reconcile,input-vat,general-journal,settlements,deferred-revenue,foreign-currency}.ts
```
