import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';
import { ACCOUNT_TYPES, sqlTextArray } from '../../constants';

/**
 * Balances are signed debit − credit per account. With every type mapped,
 * Assets − (Liabilities + Equity + (Revenue − Expenses)) equals the sum of all signed balances, so the
 * equation row reports any amount that the five statement types leave unexplained.
 */
export const CG_S01 = defineCheck({
  id: 'CG-S01',
  revision: 1,
  title: 'Statements do not add up: unmapped account type or Assets ≠ Liabilities + Equity + profit',
  explain: 'An account with a balance belongs to neither the profit and loss nor the balance sheet, or the balance sheet does not balance.',
  remediation: 'Fix the account type (asset, liability, equity, revenue or expense); then look at CG-L01/L03 for unbalanced entries.',
  area: 'statements',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
bal AS (
  SELECT a.id, a.code, a.type,
         SUM(CASE ll.side WHEN 'debit' THEN ll.amount WHEN 'credit' THEN -ll.amount ELSE 0 END) AS net
    FROM live_lines ll
    JOIN accounts a ON a.id = ll.account_id
   GROUP BY a.id, a.code, a.type
)
SELECT 'unmapped_type' AS kind, code, type, net AS amount
  FROM bal
 WHERE net <> 0 AND (type IS NULL OR type <> ALL(${sqlTextArray(ACCOUNT_TYPES)}))
UNION ALL
SELECT 'equation', NULL, NULL, x.diff
  FROM (SELECT COALESCE(SUM(net), 0) AS diff FROM bal WHERE type = ANY(${sqlTextArray(ACCOUNT_TYPES)})) x
 WHERE x.diff <> 0`,
  subjectKey: (row) => (s(row.kind) === 'equation' ? 'equation' : `unmapped_type:${s(row.code)}`),
  toFinding: (row) => ({
    subject: { kind: s(row.kind), accountCode: s(row.code) || undefined },
    differenceCents: centsOf(row.amount) ?? undefined,
    message:
      s(row.kind) === 'equation'
        ? `Assets − (liabilities + equity + revenue − expenses) = ${lkr(row.amount)} (should be 0).`
        : `Account ${s(row.code)} has type '${s(row.type)}' and a balance of ${lkr(row.amount)}.`,
  }),
});
