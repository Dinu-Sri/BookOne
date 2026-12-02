import { defineCheck, s } from '../define';

export const CG_L07 = defineCheck({
  id: 'CG-L07',
  revision: 1,
  title: 'is_balanced flag disagrees with the lines',
  explain: "An entry is marked balanced when its lines aren't, or the other way round.",
  remediation: 'Check the writer that sets is_balanced; the lines are the truth.',
  area: 'ledger',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `SELECT je.id AS journal_entry_id, je.is_balanced,
       COALESCE(SUM(CASE jl.side WHEN 'debit' THEN jl.amount WHEN 'credit' THEN -jl.amount ELSE 0 END), 0) AS net
  FROM journal_entries je
  LEFT JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL
 WHERE je.tenant_id = $1 AND je.voided_at IS NULL
 GROUP BY je.id, je.is_balanced
HAVING (je.is_balanced = '1') IS DISTINCT FROM
       (COALESCE(SUM(CASE jl.side WHEN 'debit' THEN jl.amount WHEN 'credit' THEN -jl.amount ELSE 0 END), 0) = 0)`,
  subjectKey: (row) => s(row.journal_entry_id),
  toFinding: (row) => ({
    subject: { journalEntryId: s(row.journal_entry_id) },
    message: `Entry ${s(row.journal_entry_id)} has is_balanced = '${s(row.is_balanced)}' but its lines net to ${s(row.net)}.`,
  }),
});
