import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { WITH_LIVE_LINES } from '../../sql/live';
import { profitLinesSql } from '../../sql/profit-lines';

/** The reports read `profitLinesSql`; this check reads the same text and compares it with the ledger, month by month. */
export const CG_D01 = defineCheck({
  id: 'CG-D01',
  revision: 1,
  title: "Profit by location, brand and department is not the company's profit",
  explain:
    "For one month, the profits of all locations, brands and departments together, with what has none, are not the company's profit. A report by part of the business would leave an amount out or count it twice.",
  remediation:
    "Compare the month's income and expense lines with the report. A line is left out when its account or entry belongs to another company. Reverse that entry and post it again.",
  area: 'ledger',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `${WITH_LIVE_LINES},
ledger AS (
  SELECT left(l.entry_date::text, 7) AS month, SUM(CASE l.side WHEN 'credit' THEN l.amount ELSE -l.amount END) AS profit
    FROM live_lines l JOIN accounts a ON a.id = l.account_id
   WHERE a.type IN ('revenue', 'income', 'expense')
   GROUP BY 1
),
parts AS (
  SELECT left(p.entry_date::text, 7) AS month, p.location_id, p.brand_id, p.department_id,
         SUM(CASE p.side WHEN 'credit' THEN p.amount ELSE -p.amount END) AS profit
    FROM (${profitLinesSql('$1')}) p
   GROUP BY 1, 2, 3, 4
),
report AS (SELECT month, SUM(profit) AS profit FROM parts GROUP BY 1)
SELECT COALESCE(l.month, r.month) AS month, COALESCE(l.profit, 0) AS ledger, COALESCE(r.profit, 0) AS report
  FROM ledger l FULL JOIN report r ON r.month = l.month
 WHERE COALESCE(l.profit, 0) <> COALESCE(r.profit, 0)`,
  subjectKey: (row) => s(row.month),
  toFinding: (row) => {
    const ledger = centsOf(row.ledger);
    const report = centsOf(row.report);
    return {
      subject: { month: s(row.month) },
      differenceCents: ledger !== null && report !== null ? report - ledger : undefined,
      message: `${s(row.month)}: the parts add up to ${lkr(row.report)}, the company's profit is ${lkr(row.ledger)}.`,
    };
  },
});
