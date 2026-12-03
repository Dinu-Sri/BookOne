import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';

export const CG_S04 = defineCheck({
  id: 'CG-S04',
  revision: 1,
  title: 'Opening balances differ from their journal',
  explain: 'The saved opening balances are not what was posted to the ledger.',
  remediation: 'Open the opening balance screen and compare it with the entry.',
  area: 'statements',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
posted AS (
  SELECT transaction_id, SUM(CASE WHEN side = 'debit' THEN amount ELSE 0 END) AS debit, SUM(CASE WHEN side = 'credit' THEN amount ELSE 0 END) AS credit
    FROM live_lines GROUP BY transaction_id
)
SELECT r.id, CASE WHEN r.debit_total <> COALESCE(p.debit, 0) THEN r.debit_total - COALESCE(p.debit, 0)
                  ELSE r.credit_total - COALESCE(p.credit, 0) END AS difference
  FROM opening_balance_runs r
  LEFT JOIN posted p ON p.transaction_id = r.source_transaction_id
 WHERE r.tenant_id = $1 AND r.voided_at IS NULL AND r.status = 'posted'
   AND (r.debit_total <> COALESCE(p.debit, 0) OR r.credit_total <> COALESCE(p.credit, 0))`,
  subjectKey: (row) => s(row.id),
  toFinding: (row) => ({
    subject: { runId: s(row.id) },
    differenceCents: centsOf(row.difference) ?? undefined,
    message: `Opening balances ${s(row.id)} differ from their entry by ${lkr(row.difference)}.`,
  }),
});
