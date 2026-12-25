import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/** Guard G33 refuses these when they are posted; this looks again, so one written past the guard is found. */
export const CG_D05 = defineCheck({
  id: 'CG-D05',
  revision: 1,
  title: 'A move between departments that changed an account',
  explain:
    'An entry that moves amounts between departments must take out of an account exactly what it puts back, at the same location and brand. This one did not, so it changed a balance or a report it should have left alone.',
  remediation: 'Reverse the entry in Accounting → Journal and make the move again. Then find what wrote it past guard G33.',
  area: 'ledger',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT je.id AS journal_entry_id, je.entry_date, a.code, a.type IN ('revenue', 'income', 'expense') AS can_move,
       jl.location_id, jl.brand_id, SUM(CASE jl.side WHEN 'debit' THEN jl.amount ELSE -jl.amount END) AS off
  FROM transactions t
  JOIN journal_entries je ON je.transaction_id = t.id AND je.voided_at IS NULL
  JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL
  JOIN accounts a ON a.id = jl.account_id
 WHERE t.tenant_id = $1 AND t.source_kind = 'department_move' AND t.voided_at IS NULL
 GROUP BY je.id, je.entry_date, a.id, a.code, a.type, jl.location_id, jl.brand_id
HAVING SUM(CASE jl.side WHEN 'debit' THEN jl.amount ELSE -jl.amount END) <> 0 OR a.type NOT IN ('revenue', 'income', 'expense')`,
  subjectKey: (row) => [row.journal_entry_id, row.code, row.location_id ?? '', row.brand_id ?? ''].map(s).join('|'),
  toFinding: (row) => ({
    subject: { journalEntryId: s(row.journal_entry_id), account: s(row.code) },
    differenceCents: centsOf(row.off) ?? undefined,
    message: row.can_move
      ? `The move between departments of ${s(row.entry_date)} changed account ${s(row.code)} by ${lkr(row.off)}.`
      : `The move between departments of ${s(row.entry_date)} is on account ${s(row.code)}, which is not income or an expense.`,
  }),
});
