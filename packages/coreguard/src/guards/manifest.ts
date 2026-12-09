/**
 * Database objects CoreGuard expects (from Appendix A migrations 060–070). CG-P01 reports any that are missing
 * or disabled. Never remove an entry (guide §4.7).
 */
export type ManifestTrigger = { name: string; table: string; migration: string };
export type ManifestFunction = { name: string; migration: string };
export type ManifestIndex = { name: string; table: string; migration: string };

const t = (name: string, table: string, migration = '062'): ManifestTrigger => ({ name, table, migration });

export const MANIFEST_TRIGGERS: readonly ManifestTrigger[] = [
  t('cg_g01_lines', 'journal_lines'),
  t('cg_g01_entries', 'journal_entries'),
  t('cg_g02_lines', 'journal_lines'),
  t('cg_g03_lines', 'journal_lines'),
  t('cg_g03_entries', 'journal_entries'),
  t('cg_g10_lines', 'journal_lines', '065'),
  t('cg_g04_lines', 'journal_lines'),
  t('cg_g04_entries', 'journal_entries'),
  t('cg_g04_transactions', 'transactions'),
  t('cg_g04_period_locks', 'period_locks'),
  t('cg_log_lines', 'journal_lines'),
  t('cg_log_entries', 'journal_entries'),
  t('cg_log_transactions', 'transactions'),
  t('cg_g05_entries', 'journal_entries'),
  t('cg_g05_movements', 'inventory_movements'),
  t('cg_g06_entries', 'journal_entries'),
  t('cg_g06_transactions', 'transactions'),
  t('cg_g06_movements', 'inventory_movements'),
  t('cg_g06_allocations', 'settlement_allocations'),
  t('cg_g06_documents', 'business_documents'),
  t('cg_g04_allocations', 'settlement_allocations', '066'),
  t('cg_g11_allocations', 'settlement_allocations', '066'),
  t('cg_g07_transactions', 'transactions'),
  t('cg_g08_chain', 'journal_entries', '067'),
  t('cg_g09_seal_entries', 'journal_entries'),
  t('cg_g09_seal_transactions', 'transactions'),
  t('cg_g09_check_lines', 'journal_lines'),
  t('cg_g09_check_entries', 'journal_entries'),
  t('cg_g12_golden_event_reviews', 'golden_event_reviews', '073'),
  t('cg_g12_golden_review_citations', 'golden_review_citations', '073'),
  t('cg_g12_golden_event_resolutions', 'golden_event_resolutions', '073'),
  t('cg_g12_golden_ca_answers', 'golden_ca_answers', '073'),
  t('cg_g12_golden_key_signoffs', 'golden_key_signoffs', '073'),
  t('cg_g13_cheques', 'cheques', '074'),
];

const f = (name: string, migration: string): ManifestFunction => ({ name, migration });

export const MANIFEST_FUNCTIONS: readonly ManifestFunction[] = [
  f('list_tenants', '060'),
  f('fail', '062'),
  f('maintenance_reason', '062'),
  f('is_iso_date', '062'),
  f('is_finite_number', '062'),
  f('period_lock_key', '062'),
  f('trg_log_maintenance', '062'),
  f('trg_g01_entry_balanced', '062'),
  f('trg_g02_line_shape', '062'),
  f('trg_g03_line_refs', '062'),
  f('trg_g03_entry_refs', '062'),
  f('trg_g04_immutable', '062'),
  f('trg_g05_period_lock', '062'),
  f('trg_g06_fields', '062'),
  f('trg_g07_tx_has_journal', '062'),
  f('trg_g09_record_seal', '062'),
  f('trg_g09_check_seal', '062'),
  f('tb_through_period', '063'),
  f('lock_period', '063'),
  f('unlock_period', '063'),
  f('record_check_result', '063'),
  f('tenant_status', '063'),
  f('claim_operation', '064'),
  f('trg_g10_party_on_control', '065'),
  f('trg_g04_allocations', '066'),
  f('trg_g11_third_party', '066'),
  f('entry_canonical', '067'),
  f('trg_g08_chain', '067'),
  f('verify_chain', '067'),
  f('backfill_chain', '067'),
  f('expire_waivers', '068'),
  f('apply_retention', '068'),
  f('cross_company_refs', '070'),
  f('trg_g12_append_only', '073'),
  f('trg_g13_cheques', '074'),
];

const i = (name: string, table: string, migration: string): ManifestIndex => ({ name, table, migration });

export const MANIFEST_INDEXES: readonly ManifestIndex[] = [
  i('runs_kind_time_idx', 'coreguard.runs', '060'),
  i('tenant_runs_tenant_time_idx', 'coreguard.tenant_runs', '060'),
  i('check_results_uidx', 'coreguard.check_results', '060'),
  i('findings_open_fingerprint_uidx', 'coreguard.findings', '060'),
  i('findings_tenant_status_idx', 'coreguard.findings', '060'),
  i('period_fingerprints_active_uidx', 'coreguard.period_fingerprints', '060'),
  i('jobs_claim_idx', 'coreguard.jobs', '060'),
  i('cg_jl_entry_idx', 'journal_lines', '061'),
  i('cg_jl_tenant_acct_idx', 'journal_lines', '061'),
  i('cg_je_tenant_tx_idx', 'journal_entries', '061'),
  i('cg_je_tenant_date_idx', 'journal_entries', '061'),
  i('cg_je_tenant_created_idx', 'journal_entries', '061'),
  i('cg_bd_tenant_type_idx', 'business_documents', '061'),
  i('cg_im_tenant_prod_idx', 'inventory_movements', '061'),
  i('cg_sa_tenant_inv_idx', 'settlement_allocations', '061'),
  i('cg_sa_tenant_pay_idx', 'settlement_allocations', '061'),
  i('cg_one_live_entry_per_tx', 'journal_entries', '061'),
  i('cg_period_locks_active_uidx', 'period_locks', '061'),
  i('cg_post_once_live', 'transactions', '064'),
  i('cg_movement_once', 'inventory_movements', '064'),
  i('cg_allocation_once', 'settlement_allocations', '066'),
];
