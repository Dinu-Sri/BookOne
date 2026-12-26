import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/schema/index.ts',
  out: './migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  // Startup (docker/entrypoint.sh → `db:migrate` → scripts/push-additive.ts)
  // diffs src/schema against the database and applies only additive
  // statements. Tables created only by SQL migrations (not declared in
  // src/schema) look "extra" to drizzle-kit; v2.17.3's `push --force`
  // dropped the Better Auth tables that way. Keep SQL-only tables out of the
  // diff here as a second guard.
  // Guarded by packages/auth/test/drizzle-push-table-filter.test.ts.
  // ledger_operations: CoreGuard operation keys (060). The coreguard.* schema is outside the default
  // schemaFilter ('public'), so push-additive never sees those tables.
  // assets, asset_*: the fixed asset register (078) is SQL-only so its checks and guard come with the tables.
  // stocktake_schedules, stocktake_campaigns: stocktake planning rows (081), SQL-only so their checks come with the tables.
  // input_vat_*: input VAT apportionment settings, rows and year-end adjustments (083), SQL-only so guard G20 comes with the tables.
  // loyalty_*: loyalty points settings, register and consumptions (085), SQL-only so guard G22 comes with the tables.
  // ai_*, platform_ai_*: the built-in AI (087), SQL-only so guard G24 comes with the tables.
  // bank_reconciliation_rules: saved narration rules (088), SQL-only with the reconciliation agent (ai_recon_shadow is under ai_*).
  // storefront_*: brand websites and their addresses (089), SQL-only so guard G25 comes with the tables.
  tablesFilter: ['*', '!auth_*', '!ledger_operations', '!assets', '!asset_*', '!stocktake_schedules', '!stocktake_campaigns', '!input_vat_*', '!loyalty_*', '!ai_*', '!platform_ai_*', '!bank_reconciliation_rules', '!storefront_*', '!tenant_access_events', '!platform_products', '!platform_prices', '!platform_subscription*', '!platform_billing_settings', '!platform_invoice*', '!platform_payments', '!platform_dunning_events', '!notification_outbox', '!user_notifications', '!programme_terms', '!partner_*', '!referral_*', '!access_grant*', '!external_access_log', '!support_*', '!business_holidays', '!emergency_access_*', '!access_notices', '!access_ending_notices', '!reseller_*', '!marketplace_settings', '!service_*', '!platform_fee_*', '!server_*'],
});
