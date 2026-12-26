import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

const WORDS: Record<string, string> = {
  entry_differs: 'The entry of the revaluation of {} is not the sum of its documents',
  not_taken_back: 'The revaluation of {} was not taken back on the first of the next month',
  other_entry: 'An entry dated {} touches a revaluation account outside the month-end revaluation',
};

/** The revaluation accounts hold month-end revaluations and nothing else (migration 126, guard G34). */
export const CG_A21 = defineCheck({
  id: 'CG-A21',
  revision: 1,
  title: 'Exchange revaluation does not agree with the books',
  explain: 'What customers and suppliers owe in other currencies is valued wrongly in the balance sheet, or an unrealised gain was never taken back.',
  remediation: 'Open Accounting → Foreign currency → Month end and run the month again. Correct an entry made by hand on a revaluation account.',
  area: 'subledgers',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH acc AS (
  SELECT 'receivable' AS side, receivable_account_id AS id FROM fx_settings WHERE tenant_id = $1 AND receivable_account_id IS NOT NULL
  UNION ALL SELECT 'payable', payable_account_id FROM fx_settings WHERE tenant_id = $1 AND payable_account_id IS NOT NULL
), moved AS (
  SELECT t.id, t.date, acc.side, t.reverses_transaction_id, SUM(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END) AS amount
    FROM acc JOIN journal_lines jl ON jl.account_id = acc.id AND jl.tenant_id = $1 AND jl.voided_at IS NULL
    JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.voided_at IS NULL
    JOIN transactions t ON t.id = je.transaction_id AND t.voided_at IS NULL
   GROUP BY t.id, t.date, acc.side, t.reverses_transaction_id
), wanted AS (
  SELECT r.id AS run, r.month, r.transaction_id AS id, l.side, SUM(l.posted) AS amount
    FROM fx_revaluations r JOIN fx_revaluation_lines l ON l.revaluation_id = r.id WHERE r.tenant_id = $1 GROUP BY 1, 2, 3, 4
)
SELECT 'entry_differs' AS rule, w.run AS id, w.month AS period, w.amount - COALESCE(m.amount, 0) AS amount
  FROM wanted w LEFT JOIN moved m ON m.id = w.id AND m.side = w.side WHERE COALESCE(m.amount, 0) <> w.amount
UNION ALL
SELECT 'not_taken_back', r.id, r.month, NULL FROM fx_revaluations r
 WHERE r.tenant_id = $1 AND r.transaction_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM transactions t JOIN transactions b ON b.id = t.reversed_by_transaction_id WHERE t.id = r.transaction_id AND b.id = r.reversal_transaction_id AND t.voided_at IS NULL AND b.voided_at IS NULL)
UNION ALL
SELECT 'other_entry', m.id, m.date, m.amount FROM moved m
 WHERE m.amount <> 0 AND NOT EXISTS (SELECT 1 FROM opening_balance_runs o WHERE o.tenant_id = $1 AND o.source_transaction_id = m.id)
   AND NOT EXISTS (SELECT 1 FROM fx_revaluations r WHERE r.tenant_id = $1 AND (r.transaction_id = m.id OR r.reversal_transaction_id = m.id))`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), id: s(row.id) },
    differenceCents: row.amount === null ? undefined : (centsOf(row.amount) ?? undefined),
    message: `${WORDS[s(row.rule)]!.replace('{}', s(row.period))}${row.amount === null ? '' : ` (${lkr(row.amount)})`}.`,
  }),
});
