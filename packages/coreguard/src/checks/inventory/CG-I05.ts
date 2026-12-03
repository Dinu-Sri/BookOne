import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';
import { UNBILLED_CTE } from './shared';

export const CG_I05 = defineCheck({
  id: 'CG-I05',
  revision: 1,
  title: 'Goods received, not billed: account differs from the receipts',
  explain: 'The account for goods received without a bill is not the value of those goods.',
  remediation: 'Compare the receipts with their bills; look for a bill at another price or quantity.',
  area: 'inventory',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
${UNBILLED_CTE},
gl AS (
  SELECT COALESCE(SUM(-(CASE ll.side WHEN 'debit' THEN ll.amount WHEN 'credit' THEN -ll.amount ELSE 0 END)), 0) AS v FROM live_lines ll JOIN accounts a ON a.id = ll.account_id WHERE a.control_role = 'grni'
),
goods AS (SELECT COALESCE(SUM(u.v), 0) AS v FROM unbilled u WHERE u.has_entry)
SELECT gl.v AS gl, goods.v AS goods, gl.v - goods.v AS difference FROM gl, goods WHERE gl.v <> goods.v`,
  subjectKey: (row) => 'grni',
  toFinding: (row) => ({
    subject: { control: 'grni' },
    differenceCents: centsOf(row.difference) ?? undefined,
    message: `Goods received account ${lkr(row.gl)} ≠ goods received and not billed ${lkr(row.goods)}.`,
  }),
});
