import { defineCheck, s } from '../define';

export const CG_L04 = defineCheck({
  id: 'CG-L04',
  revision: 1,
  title: 'Transaction without exactly one live journal entry; entry on a missing or voided transaction',
  explain: 'A money transaction does not have exactly one journal entry, or an entry points to a transaction that no longer counts.',
  remediation: 'Find the writer; every transaction is posted with exactly one entry in the same database transaction.',
  area: 'ledger',
  severity: 'high',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `SELECT 'entry_count' AS kind, t.id AS transaction_id, NULL::uuid AS journal_entry_id, COUNT(je.id) AS live_entries
  FROM transactions t
  LEFT JOIN journal_entries je ON je.transaction_id = t.id AND je.voided_at IS NULL
 WHERE t.tenant_id = $1 AND t.voided_at IS NULL
 GROUP BY t.id
HAVING COUNT(je.id) <> 1
UNION ALL
SELECT 'orphan_entry', je.transaction_id, je.id, NULL
  FROM journal_entries je
  LEFT JOIN transactions t ON t.id = je.transaction_id
 WHERE je.tenant_id = $1 AND je.voided_at IS NULL AND (t.id IS NULL OR t.voided_at IS NOT NULL)`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.journal_entry_id) || s(row.transaction_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), transactionId: s(row.transaction_id), journalEntryId: s(row.journal_entry_id) || undefined },
    message:
      s(row.kind) === 'entry_count'
        ? `Transaction ${s(row.transaction_id)} has ${s(row.live_entries)} live journal entries (expected 1).`
        : `Entry ${s(row.journal_entry_id)} points to transaction ${s(row.transaction_id)}, which is missing or voided.`,
  }),
});
