import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/** Reference SQL from guide §6.2. */
export const CG_L01 = defineCheck({
  id: 'CG-L01',
  revision: 1,
  title: 'Journal entry does not balance or has an invalid line',
  explain: "A journal entry's debits and credits are not equal, or one of its lines has an invalid side or amount.",
  remediation: 'Open the entry by its id; post a reversal and a correct entry. Find the writer that produced it.',
  area: 'ledger',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `SELECT je.id AS journal_entry_id, je.entry_date,
       SUM(CASE WHEN jl.side = 'debit'  THEN jl.amount ELSE 0 END) AS debit,
       SUM(CASE WHEN jl.side = 'credit' THEN jl.amount ELSE 0 END) AS credit,
       COUNT(*) FILTER (WHERE jl.side IS NULL OR jl.side NOT IN ('debit','credit')) AS invalid_sides,
       COUNT(*) FILTER (WHERE jl.amount IS NULL OR jl.amount = 'NaN'::numeric OR jl.amount <= 0) AS invalid_amounts
  FROM journal_entries je
  JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL
 WHERE je.tenant_id = $1 AND je.voided_at IS NULL
 GROUP BY je.id, je.entry_date
HAVING SUM(CASE jl.side WHEN 'debit' THEN jl.amount WHEN 'credit' THEN -jl.amount ELSE 0 END) <> 0
    OR COUNT(*) FILTER (WHERE jl.side IS NULL OR jl.side NOT IN ('debit','credit')) > 0
    OR COUNT(*) FILTER (WHERE jl.amount IS NULL OR jl.amount = 'NaN'::numeric OR jl.amount <= 0) > 0`,
  subjectKey: (row) => s(row.journal_entry_id),
  toFinding: (row) => {
    const debit = centsOf(row.debit);
    const credit = centsOf(row.credit);
    return {
      subject: { journalEntryId: s(row.journal_entry_id), entryDate: s(row.entry_date) },
      differenceCents: debit !== null && credit !== null ? debit - credit : undefined,
      message: `Entry ${s(row.journal_entry_id)} (${s(row.entry_date)}): debits ${lkr(row.debit)}, credits ${lkr(row.credit)}, ${s(row.invalid_sides)} invalid side(s), ${s(row.invalid_amounts)} invalid amount(s).`,
    };
  },
});
