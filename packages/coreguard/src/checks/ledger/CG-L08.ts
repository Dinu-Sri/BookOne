import { defineCheck, s } from '../define';

export const CG_L08 = defineCheck({
  id: 'CG-L08',
  revision: 1,
  title: 'Voided ledger row',
  explain: 'A ledger record was voided. Posted records are never voided; mistakes are corrected with a reversal.',
  remediation: 'Find who voided it (audit log, bypass log); undo the void and post a reversal instead.',
  area: 'ledger',
  severity: 'high',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `SELECT 'transactions' AS table_name, id AS row_id FROM transactions WHERE tenant_id = $1 AND voided_at IS NOT NULL
UNION ALL
SELECT 'journal_entries', id FROM journal_entries WHERE tenant_id = $1 AND voided_at IS NOT NULL
UNION ALL
SELECT 'journal_lines', id FROM journal_lines WHERE tenant_id = $1 AND voided_at IS NOT NULL
UNION ALL
SELECT 'settlement_allocations', id FROM settlement_allocations WHERE tenant_id = $1 AND voided_at IS NOT NULL`,
  subjectKey: (row) => `${s(row.table_name)}:${s(row.row_id)}`,
  toFinding: (row) => ({
    subject: { table: s(row.table_name), id: s(row.row_id) },
    message: `${s(row.table_name)} row ${s(row.row_id)} is voided.`,
  }),
});
