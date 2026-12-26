/** Tenant portable archive format. Transformers live in transform.ts. */

export const ARCHIVE_FORMAT = 'bookone.tenant-archive';
export const ARCHIVE_SCHEMA_VERSION = 1;
export const ARCHIVE_MAGIC = Buffer.from('B1AR1');

export const ARCHIVE_PREFIX = '_archive';

export const ARCHIVE_EXPORT_NOTES = 'tenant.archive.export';
export const ARCHIVE_RESTORE_NOTES = 'tenant.archive.restore';
export const ARCHIVE_RESTORE_FILES_NOTES = 'tenant.archive.restore.files';
export const ARCHIVE_REMINDER_DAYS = 30;

/** Columns that store MinIO/S3 object keys. Remap tenant prefix only — never rewrite other UUIDs in the path. */
export const STORAGE_POINTER_KEYS = [
  'receiptRef',
  'logoImageKey',
  'imageKey',
  'storageKey',
  'key',
  'signatureKey',
] as const;

/** Blob keys whose bytes already live in the data archive. Do not count these as missing S3 objects. */
export function dbBackedAgentBridgeBlobKeys(tables: Record<string, Record<string, unknown>[]>): Set<string> {
  const keys = new Set<string>();
  for (const row of tables.agent_bridge_blobs ?? []) {
    if (typeof row.key === 'string' && typeof row.content === 'string' && row.content.length > 0) {
      keys.add(row.key);
    }
  }
  return keys;
}

/** Pointers that are neither in S3 nor stored as a non-empty DB-backed AgentBridge blob. */
export function missingOwnedAttachmentKeys(args: {
  pointers: string[];
  listed: Iterable<string>;
  dbBackedKeys: Iterable<string>;
  tenantId: string;
  isOwned: (tenantId: string, key: string) => boolean;
}): string[] {
  const listed = args.listed instanceof Set ? args.listed : new Set(args.listed);
  const dbBacked = args.dbBackedKeys instanceof Set ? args.dbBackedKeys : new Set(args.dbBackedKeys);
  return args.pointers.filter(
    (key) => args.isOwned(args.tenantId, key) && !dbBacked.has(key) && !listed.has(key),
  );
}

export type ArchiveKind = 'data' | 'files';

export type ArchiveManifest = {
  format: typeof ARCHIVE_FORMAT;
  exportId: string;
  schemaVersion: number;
  appVersion: string;
  appCommit: string;
  exportedAt: string;
  sourceTenantId: string;
  sourceName: string;
  sourceSlug: string;
  kind: ArchiveKind;
  dataSha256: string;
  filesSha256: string;
  fileCount: number;
  rowCounts: Record<string, number>;
  integrity: { trialBalanceHash: string };
};

export const ARCHIVE_EXCLUDED_TABLES = [
  'users',
  'platform_audit_events',
  'ops_request_logs',
  'ops_idempotency',
  'health_check_runs',
  'tenant_invites',
  'agent_bridge_connections',
  'agent_bridge_upload_sessions',
  'agent_bridge_oauth_codes',
  // Built-in AI (087): chats are private to each person and restore maps people to whoever restores, so chats, their runs,
  // steps, feedback and usage stay with the original company. The AI settings travel (ARCHIVE_SQL_TABLES).
  'ai_sessions',
  'ai_messages',
  'ai_runs',
  'ai_steps',
  'ai_feedback',
  'ai_usage_month',
  // AI credits (098): bought from BookOne by the original company and charged for its runs; they stay with it.
  'ai_credit_lots',
  'ai_credit_usage',
  'ai_credit_draws',
  // Reconciliation agent (088): trial suggestions and saved rules stay with the original company; cases the AI suggested
  // travel as plain reconciliation history (applyAiRestoreSafety).
  'ai_recon_shadow',
  'bank_reconciliation_rules',
  'platform_ai_settings',
  'platform_ai_providers',
  'platform_ai_models',
  // Brand websites (089): like the CommerceBridge channels they stand on, they stay with the original company. A site name
  // and a live address are unique across BookOne, so a restored copy could not take them; the restored company sets up its own.
  'storefront_sites',
  'storefront_site_hosts',
  'storefront_gateways',
  'storefront_payments',
] as const;

export const ARCHIVE_DATA_TABLE_NAMES = [
  'tenants',
  'accounts',
  'parties',
  'party_advances',
  'party_advance_allocations',
  'opening_balance_runs',
  'opening_balance_lines',
  'transactions',
  'journal_entries',
  'journal_lines',
  'settlement_allocations',
  'audit_log',
  'period_locks',
  'bank_statement_profiles',
  'bank_statement_profile_versions',
  'bank_statement_imports',
  'bank_statement_lines',
  'bank_statement_import_events',
  'bank_import_issues',
  'bank_reconciliation_sessions',
  'bank_reconciliation_session_imports',
  'bank_reconciliation_cases',
  'bank_reconciliation_case_bank_lines',
  'bank_reconciliation_case_book_transactions',
  'bank_reconciliation_outstanding_items',
  'bank_reconciliation_events',
  'bank_reconciliation_snapshots',
  'business_documents',
  'business_document_lines',
  'document_styles',
  'tenant_memberships',
  'company_profiles',
  'tax_profiles',
  'financial_years',
  'brands',
  'departments',
  'department_settings',
  'statement_settings',
  'locations',
  'company_domains',
  'inventory_products',
  'inventory_product_categories',
  'inventory_stock_levels',
  'inventory_stock_docs',
  'inventory_stock_doc_lines',
  'inventory_movements',
  'inventory_cost_layers',
  'inventory_cost_layer_consumptions',
  'sales_discounts',
  'sales_settings',
  'tax_invoice_sequences',
  'sales_invoice_sources',
  'purchase_settings',
  'inventory_settings',
  'rental_settings',
  'rental_events',
  'rental_booking_lines',
  'rental_return_photos',
  'rental_kit_components',
  'rental_serials',
  'pos_registers',
  'pos_shifts',
  'tenant_roles',
  'tenant_role_permissions',
  'tenant_membership_roles',
  'tenant_permission_overrides',
  'tenant_teams',
  'tenant_team_members',
  'tenant_membership_scopes',
  'agent_bridge_settings',
  'agent_bridge_documents',
  'agent_bridge_proposals',
  'agent_bridge_approvals',
  'agent_bridge_operations',
  'agent_bridge_blobs',
  'agent_bridge_jobs',
  'agent_bridge_batches',
  'agent_bridge_facts_keys',
  'print_designs',
  'print_design_assets',
  'cheques',
  'settlement_channels',
  'settlement_batches',
  'settlement_batch_lines',
  'deferred_revenue_schedules',
  'deferred_revenue_releases',
  'fx_settings',
  'fx_rates',
  'fx_settlements',
  'fx_revaluations',
  'fx_revaluation_lines',
  'withholding_deductions',
  'stocktake_schedules',
  'stocktake_campaigns',
  'stocktake_sessions',
  'stocktake_holds',
  'stocktake_lines',
  'stocktake_baselines',
  'stocktake_count_attempts',
  'stocktake_events',
  'stocktake_postings',
  'stocktake_write_downs',
  'asset_settings',
  'asset_categories',
  'asset_departments',
  'asset_areas',
  'assets',
  'asset_codes',
  'asset_acceptances',
  'asset_verification_rounds',
  'asset_events',
  'asset_files',
  'asset_depreciation_runs',
  'asset_depreciation_lines',
  'asset_disposals',
  'asset_verification_items',
  // Loyalty points (migration 085): settings, the register, then what each row used.
  'loyalty_settings',
  'loyalty_entries',
  'loyalty_consumptions',
  // Input VAT apportionment (migration 083): settings, one row per apportioned purchase, year-end adjustments.
  'input_vat_settings',
  'input_vat_apportionments',
  'input_vat_true_ups',
  // Built-in AI settings (migration 087).
  'ai_settings',
] as const;

export const TRADING_COUNT_KEYS = [
  'parties',
  'transactions',
  'journal_entries',
  'journal_lines',
  'business_documents',
  'business_document_lines',
  'inventory_products',
  'inventory_stock_docs',
  'inventory_movements',
  'settlement_allocations',
  'pos_shifts',
  'bank_statement_imports',
  'bank_reconciliation_sessions',
  'rental_events',
] as const;

export type TradingCountKey = (typeof TRADING_COUNT_KEYS)[number];

/** Insert order for data restore (FK-safe). `tenants` is updated in place, never inserted. */
export const ARCHIVE_RESTORE_INSERT_ORDER = [
  'accounts',
  'brands',
  'departments',
  'department_settings',
  'statement_settings',
  'locations',
  'company_profiles',
  'tax_profiles',
  'financial_years',
  'company_domains',
  'tenant_roles',
  'tenant_role_permissions',
  'tenant_memberships',
  'tenant_membership_roles',
  'tenant_permission_overrides',
  'tenant_teams',
  'tenant_team_members',
  'tenant_membership_scopes',
  'document_styles',
  'sales_settings',
  'tax_invoice_sequences',
  'purchase_settings',
  'inventory_settings',
  'rental_settings',
  'inventory_product_categories',
  'parties',
  'inventory_products',
  'inventory_stock_levels',
  'sales_discounts',
  'pos_registers',
  'pos_shifts',
  'period_locks',
  'transactions',
  'journal_entries',
  'journal_lines',
  'business_documents',
  'business_document_lines',
  'sales_invoice_sources',
  'settlement_allocations',
  'party_advances',
  'party_advance_allocations',
  'opening_balance_runs',
  'opening_balance_lines',
  'inventory_stock_docs',
  'inventory_stock_doc_lines',
  'inventory_movements',
  'inventory_cost_layers',
  'inventory_cost_layer_consumptions',
  'bank_statement_profiles',
  'bank_statement_profile_versions',
  'bank_statement_imports',
  'bank_statement_lines',
  'bank_statement_import_events',
  'bank_import_issues',
  'bank_reconciliation_sessions',
  'bank_reconciliation_session_imports',
  'bank_reconciliation_cases',
  'bank_reconciliation_case_bank_lines',
  'bank_reconciliation_case_book_transactions',
  'bank_reconciliation_outstanding_items',
  'bank_reconciliation_events',
  'bank_reconciliation_snapshots',
  'rental_events',
  'rental_booking_lines',
  'rental_return_photos',
  'rental_kit_components',
  'rental_serials',
  'audit_log',
  'agent_bridge_settings',
  'agent_bridge_documents',
  'agent_bridge_blobs',
  'agent_bridge_proposals',
  'agent_bridge_approvals',
  'agent_bridge_operations',
  'agent_bridge_jobs',
  'agent_bridge_batches',
  'agent_bridge_facts_keys',
  'print_designs',
  'print_design_assets',
  'cheques',
  'settlement_channels',
  'settlement_batches',
  'settlement_batch_lines',
  'deferred_revenue_schedules',
  'deferred_revenue_releases',
  'fx_settings',
  'fx_rates',
  'fx_settlements',
  'fx_revaluations',
  'fx_revaluation_lines',
  'withholding_deductions',
  'stocktake_schedules',
  'stocktake_campaigns',
  'stocktake_sessions',
  'stocktake_holds',
  'stocktake_lines',
  'stocktake_baselines',
  'stocktake_count_attempts',
  'stocktake_events',
  'stocktake_postings',
  'stocktake_write_downs',
  'asset_settings',
  'asset_categories',
  'asset_departments',
  'asset_areas',
  'assets',
  'asset_codes',
  'asset_acceptances',
  'asset_verification_rounds',
  'asset_events',
  'asset_files',
  'asset_depreciation_runs',
  'asset_depreciation_lines',
  'asset_disposals',
  'asset_verification_items',
  // Loyalty points (migration 085): settings, the register, then what each row used.
  'loyalty_settings',
  'loyalty_entries',
  'loyalty_consumptions',
  // Input VAT apportionment (migration 083): settings, one row per apportioned purchase, year-end adjustments.
  'input_vat_settings',
  'input_vat_apportionments',
  'input_vat_true_ups',
  // Built-in AI settings (migration 087).
  'ai_settings',
] as const;

/**
 * Tables with no Drizzle model (fixed assets are written with SQL). The archive reads and restores them with SQL,
 * keys camelCase in the file like every other table. Order is FK-safe.
 */
export const ARCHIVE_SQL_TABLES = [
  // Stocktake schedules and campaigns (migration 081) before the sessions that point at a campaign.
  'stocktake_schedules',
  'stocktake_campaigns',
  'asset_settings',
  'asset_categories',
  'asset_departments',
  'asset_areas',
  'assets',
  'asset_codes',
  'asset_acceptances',
  'asset_verification_rounds',
  'asset_events',
  'asset_files',
  'asset_depreciation_runs',
  'asset_depreciation_lines',
  'asset_disposals',
  'asset_verification_items',
  // Loyalty points (migration 085): settings, the register, then what each row used.
  'loyalty_settings',
  'loyalty_entries',
  'loyalty_consumptions',
  // Input VAT apportionment (migration 083): settings, one row per apportioned purchase, year-end adjustments.
  'input_vat_settings',
  'input_vat_apportionments',
  'input_vat_true_ups',
  // Built-in AI settings (migration 087).
  'ai_settings',
] as const;

/** Columns that point at a user (remapped to the person restoring). */
export const ARCHIVE_USER_FK_KEYS = [
  'userId',
  'createdBy',
  'openedBy',
  'closedBy',
  'preparedBy',
  'reconciledBy',
  'confirmedBy',
  'attachedBy',
  'overlapOverriddenBy',
  'startedBy',
  'postedBy',
  'reversedBy',
  'releasedBy',
  'countedBy',
  'actor',
  'requestedBy',
  'removedBy',
  'handedOverBy',
  'cancelledBy',
  'decidedBy',
  'updatedBy',
  'providerNoticeBy',
] as const;

export function camelKey(column: string): string {
  return column.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
}

export function snakeKey(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

export function camelRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[camelKey(k)] = v;
  return out;
}

export function isOperationallyEmpty(counts: Record<string, number>): boolean {
  return TRADING_COUNT_KEYS.every((key) => (counts[key] ?? 0) === 0);
}

export function archiveObjectPrefix(tenantId: string): string {
  return `tenants/${tenantId}/${ARCHIVE_PREFIX}/`;
}

/** Rewrite `tenants/{source}/…` to `tenants/{target}/…`. Other path segments stay as exported. */
export function rewriteTenantPrefix(key: string, sourceTenantId: string, targetTenantId: string): string {
  if (typeof key !== 'string' || !sourceTenantId || sourceTenantId === targetTenantId) return key;
  const from = `tenants/${sourceTenantId}/`;
  if (!key.startsWith(from)) return key;
  return `tenants/${targetTenantId}/${key.slice(from.length)}`;
}

export function isArchiveObjectKey(tenantId: string, key: string): boolean {
  return key.startsWith(archiveObjectPrefix(tenantId));
}

export function jsonReplacer(_key: string, value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
    return { $binary: value.toString('base64') };
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, jsonReplacer);
}
