import { defineCheck, s } from '../define';

export const CG_L02 = defineCheck({
  id: 'CG-L02',
  revision: 1,
  title: 'Entry without a debit or credit line; line on a missing or voided entry',
  explain: 'A journal entry has no debit line or no credit line, or a line belongs to an entry that no longer counts.',
  remediation: 'Find the writer that created the entry; reverse it and post a complete one.',
  area: 'ledger',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `SELECT 'missing_side' AS kind, je.id AS journal_entry_id, NULL::uuid AS journal_line_id,
       COUNT(jl.id) FILTER (WHERE jl.side = 'debit')  AS debit_lines,
       COUNT(jl.id) FILTER (WHERE jl.side = 'credit') AS credit_lines
  FROM journal_entries je
  LEFT JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL
 WHERE je.tenant_id = $1 AND je.voided_at IS NULL
 GROUP BY je.id
HAVING COUNT(jl.id) FILTER (WHERE jl.side = 'debit') = 0 OR COUNT(jl.id) FILTER (WHERE jl.side = 'credit') = 0
UNION ALL
SELECT 'orphan_line', jl.journal_entry_id, jl.id, NULL, NULL
  FROM journal_lines jl
  LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id
 WHERE jl.tenant_id = $1 AND jl.voided_at IS NULL AND (je.id IS NULL OR je.voided_at IS NOT NULL)`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.journal_line_id) || s(row.journal_entry_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), journalEntryId: s(row.journal_entry_id), journalLineId: s(row.journal_line_id) || undefined },
    message:
      s(row.kind) === 'missing_side'
        ? `Entry ${s(row.journal_entry_id)} has ${s(row.debit_lines)} debit and ${s(row.credit_lines)} credit lines.`
        : `Line ${s(row.journal_line_id)} belongs to entry ${s(row.journal_entry_id)}, which is missing or voided.`,
  }),
});
