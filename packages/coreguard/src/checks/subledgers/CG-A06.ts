import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';

export const CG_A06 = defineCheck({
  id: 'CG-A06',
  revision: 1,
  title: 'Advances do not add up',
  explain: 'An advance was used differently from what its own steps say, or the open advances are not the advance account.',
  remediation: 'Open the advance and compare its history with the amounts applied, refunded, settled and returned.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
adv AS (
  SELECT pa.id, pa.kind, pa.issued_amount, pa.applied_amount + pa.refunded_amount + pa.expense_settled_amount + pa.returned_cash_amount AS used
    FROM party_advances pa WHERE pa.tenant_id = $1 AND pa.voided_at IS NULL
),
steps AS (
  SELECT aa.advance_id, SUM(aa.amount) AS v FROM party_advance_allocations aa WHERE aa.tenant_id = $1 AND aa.voided_at IS NULL GROUP BY aa.advance_id
),
control AS (
  SELECT a.control_role AS role, SUM(CASE WHEN (ll.side = 'debit') = (a.control_role <> 'customer_advance') THEN ll.amount ELSE -ll.amount END) AS v
    FROM live_lines ll JOIN accounts a ON a.id = ll.account_id
   WHERE a.control_role IN ('customer_advance','supplier_advance','staff_advance') GROUP BY a.control_role
),
open_by_role AS (SELECT kind || '_advance' AS role, SUM(issued_amount - used) AS v FROM adv GROUP BY kind)
SELECT 'steps_differ' AS kind, adv.id::text AS id, adv.used - COALESCE(steps.v, 0) AS difference
  FROM adv LEFT JOIN steps ON steps.advance_id = adv.id WHERE adv.used <> COALESCE(steps.v, 0)
UNION ALL
SELECT 'used_more_than_issued', adv.id::text, adv.used - adv.issued_amount FROM adv WHERE adv.used > adv.issued_amount
UNION ALL
SELECT 'control_differs', COALESCE(c.role, o.role), COALESCE(c.v, 0) - COALESCE(o.v, 0)
  FROM control c FULL JOIN open_by_role o ON o.role = c.role WHERE COALESCE(c.v, 0) <> COALESCE(o.v, 0)`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), id: s(row.id) },
    differenceCents: centsOf(row.difference) ?? undefined,
    message:
      s(row.kind) === 'control_differs'
        ? `The ${s(row.id).replace('_', ' ')} account differs from the open advances by ${lkr(row.difference)}.`
        : s(row.kind) === 'steps_differ'
          ? `Advance ${s(row.id)}: the used amount differs from its steps by ${lkr(row.difference)}.`
          : `Advance ${s(row.id)}: ${lkr(row.difference)} more was used than issued.`,
  }),
});
