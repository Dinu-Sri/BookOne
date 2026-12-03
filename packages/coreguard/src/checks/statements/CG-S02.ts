import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';

/**
 * Opening cash plus the movements of every month, once by the date of the entries and once by the date of the transactions
 * (the cash book). Both start at zero, so the opening balance is in the months before.
 */
export const CG_S02 = defineCheck({
  id: 'CG-S02',
  revision: 1,
  title: 'Cash moved in another month than its transactions say',
  explain: 'The cash, bank or card balance per month is not the same when it is worked out again from the transactions.',
  remediation: 'Open the entries of that month on this account and compare their dates with the transaction dates.',
  area: 'statements',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
moves AS (
  SELECT ll.account_id, left(ll.entry_date, 7) AS month, CASE ll.side WHEN 'debit' THEN ll.amount WHEN 'credit' THEN -ll.amount ELSE 0 END AS v
    FROM live_lines ll JOIN accounts a ON a.id = ll.account_id WHERE a.control_role IN ('cash','bank','card_clearing')
  UNION ALL
  SELECT ll.account_id, left(t.date, 7), -(CASE ll.side WHEN 'debit' THEN ll.amount WHEN 'credit' THEN -ll.amount ELSE 0 END)
    FROM live_lines ll JOIN accounts a ON a.id = ll.account_id JOIN transactions t ON t.id = ll.transaction_id
   WHERE a.control_role IN ('cash','bank','card_clearing')
)
SELECT m.account_id, a.code, m.month, SUM(m.v) AS difference
  FROM moves m JOIN accounts a ON a.id = m.account_id
 GROUP BY m.account_id, a.code, m.month
HAVING SUM(m.v) <> 0`,
  subjectKey: (row) => `${s(row.account_id)}:${s(row.month)}`,
  toFinding: (row) => ({
    subject: { accountId: s(row.account_id), account: s(row.code), month: s(row.month) },
    differenceCents: centsOf(row.difference) ?? undefined,
    message: `Account ${s(row.code)}, ${s(row.month)}: the ledger moved ${lkr(row.difference)} more than its transactions.`,
  }),
});
