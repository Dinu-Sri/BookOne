import { defineCheck, s } from '../define';
import { LIVE_LINES_CTE } from '../../sql/live';

export const CG_L09 = defineCheck({
  id: 'CG-L09',
  revision: 1,
  title: 'Reversal links or lines do not match',
  explain: 'An entry and its reversal do not point to each other, do not cancel out exactly, or an entry was reversed more than once.',
  remediation: 'Open both entries. Reverse the wrong reversal, then reverse the original again through the app.',
  area: 'ledger',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
pairs AS (
  SELECT r.id AS reversal_id, r.reverses_transaction_id AS original_id, o.reversed_by_transaction_id AS points_back
    FROM transactions r
    LEFT JOIN transactions o ON o.id = r.reverses_transaction_id
   WHERE r.tenant_id = $1 AND r.voided_at IS NULL AND r.reverses_transaction_id IS NOT NULL
),
sums AS (SELECT transaction_id, account_id, SUM(CASE ll.side WHEN 'debit' THEN ll.amount WHEN 'credit' THEN -ll.amount ELSE 0 END) AS v FROM live_lines ll GROUP BY transaction_id, account_id)
SELECT 'link_not_symmetric' AS kind, reversal_id, original_id FROM pairs WHERE points_back IS DISTINCT FROM reversal_id
UNION ALL
SELECT 'link_not_symmetric', o.reversed_by_transaction_id, o.id
  FROM transactions o
  LEFT JOIN transactions r ON r.id = o.reversed_by_transaction_id AND r.voided_at IS NULL
 WHERE o.tenant_id = $1 AND o.voided_at IS NULL AND o.reversed_by_transaction_id IS NOT NULL AND r.reverses_transaction_id IS DISTINCT FROM o.id
   AND NOT EXISTS (SELECT 1 FROM pairs p WHERE p.original_id = o.id AND p.points_back IS DISTINCT FROM p.reversal_id)
UNION ALL
SELECT 'lines_not_mirrored', p.reversal_id, p.original_id FROM pairs p
 WHERE EXISTS (SELECT 1 FROM sums x WHERE x.transaction_id IN (p.reversal_id, p.original_id) GROUP BY x.account_id HAVING SUM(x.v) <> 0)
UNION ALL
SELECT 'reversed_twice', NULL, original_id FROM pairs GROUP BY original_id HAVING count(*) > 1`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.reversal_id)}:${s(row.original_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), reversalId: s(row.reversal_id), originalId: s(row.original_id) },
    message:
      s(row.kind) === 'reversed_twice'
        ? `Entry ${s(row.original_id)} was reversed more than once.`
        : s(row.kind) === 'lines_not_mirrored'
          ? `Reversal ${s(row.reversal_id)} does not cancel entry ${s(row.original_id)}.`
          : `Reversal ${s(row.reversal_id)} and entry ${s(row.original_id)} do not point to each other.`,
  }),
});
