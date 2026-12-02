import { defineCheck, s } from '../define';

/**
 * Seals exist only for rows written after guard 062 was installed, so rows are judged from the first boot that
 * applied 062 (coreguard.migration_runs). Older rows cannot be judged by this check. If that history is missing,
 * every row is judged (fails closed).
 */
export const CG_L14 = defineCheck({
  id: 'CG-L14',
  revision: 1,
  title: 'Entry or transaction without a seal; line added to an entry later',
  explain: 'A ledger record was written with the database guards switched off, or a line was added to an entry after it was posted.',
  remediation: 'Check coreguard.bypass_log and the database logs for that time; reverse and repost through the app.',
  area: 'ledger',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `WITH since AS (
  SELECT COALESCE(min(created_at), '-infinity'::timestamptz) AS t FROM coreguard.migration_runs
   WHERE file = '062_coreguard_guards.sql' AND outcome = 'applied'
)
SELECT 'entry_unsealed' AS kind, je.id AS row_id, je.created_at
  FROM journal_entries je, since
 WHERE je.tenant_id = $1 AND je.created_at > since.t
   AND NOT EXISTS (SELECT 1 FROM coreguard.entry_seal x WHERE x.journal_entry_id = je.id)
UNION ALL
SELECT 'transaction_unsealed', t.id, t.created_at
  FROM transactions t, since
 WHERE t.tenant_id = $1 AND t.created_at > since.t
   AND NOT EXISTS (SELECT 1 FROM coreguard.tx_seal x WHERE x.transaction_id = t.id)
UNION ALL
SELECT 'line_added_later', jl.id, jl.created_at
  FROM journal_lines jl
  JOIN journal_entries je ON je.id = jl.journal_entry_id
 CROSS JOIN since
 WHERE jl.tenant_id = $1 AND jl.voided_at IS NULL
   AND je.created_at > since.t AND jl.created_at <> je.created_at`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.row_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), id: s(row.row_id) },
    message:
      s(row.kind) === 'line_added_later'
        ? `Line ${s(row.row_id)} was written at ${s(row.created_at)}, not with its entry.`
        : `${s(row.kind) === 'entry_unsealed' ? 'Entry' : 'Transaction'} ${s(row.row_id)} has no seal (written ${s(row.created_at)}).`,
  }),
});
