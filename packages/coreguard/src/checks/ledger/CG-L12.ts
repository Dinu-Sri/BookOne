import { defineCheck, s } from '../define';

/**
 * The posting service writes the audit row in the same database transaction, so both have the same created_at (now()), also when
 * the audit row names the document instead. Judged from the first start with migration 064; without that history every row is.
 */
export const CG_L12 = defineCheck({
  id: 'CG-L12',
  revision: 1,
  title: 'Transaction without an audit record',
  explain: 'A transaction was saved without a record of who did it.',
  remediation: 'Find out which program wrote it; every posting must go through the posting service.',
  area: 'ledger',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT t.id FROM transactions t
 WHERE t.tenant_id = $1 AND t.voided_at IS NULL
   AND t.created_at > (SELECT COALESCE(min(m.created_at), '-infinity'::timestamptz) FROM coreguard.migration_runs m
                        WHERE m.file = '064_coreguard_operations.sql' AND m.outcome = 'applied')
   AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.tenant_id = $1 AND a.record_id = t.id)
   AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.tenant_id = $1 AND a.record_id = t.source_id)
   AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.tenant_id = $1 AND a.created_at = t.created_at)`,
  subjectKey: (row) => s(row.id),
  toFinding: (row) => ({
    subject: { transactionId: s(row.id) },
    message: `Transaction ${s(row.id)} has no audit record.`,
  }),
});
