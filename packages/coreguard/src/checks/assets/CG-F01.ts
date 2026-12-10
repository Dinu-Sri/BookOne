import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';
import { ASSET_NOW_CTE } from './shared';

/** The cost of the assets in the register equals each asset cost account in the books (design section 10). */
export const CG_F01 = defineCheck({
  id: 'CG-F01',
  revision: 1,
  title: 'Asset register cost does not agree with the books',
  explain:
    'The cost of the assets in the register (less what was disposed) differs from the balance of the asset cost account. Usually an asset bought on a bill was not added to the register, or an entry was posted to the cost account by hand.',
  remediation: 'Open Fixed assets. Add the assets bought on the bills that posted to this account, or move a wrong posting to the right account.',
  area: 'subledgers',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE}, ${ASSET_NOW_CTE},
cost_accounts AS (SELECT DISTINCT cost_account_id AS account_id FROM asset_categories WHERE tenant_id = $1),
register AS (SELECT cost_account_id AS account_id, SUM(cost_left) AS amount FROM asset_now GROUP BY 1),
books AS (SELECT account_id, SUM(CASE WHEN side = 'debit' THEN amount ELSE -amount END) AS amount
            FROM live_lines WHERE account_id IN (SELECT account_id FROM cost_accounts) GROUP BY 1)
SELECT acc.code, COALESCE(b.amount, 0) - COALESCE(r.amount, 0) AS amount
  FROM cost_accounts ca
  JOIN accounts acc ON acc.id = ca.account_id
  LEFT JOIN register r ON r.account_id = ca.account_id
  LEFT JOIN books b ON b.account_id = ca.account_id
 WHERE COALESCE(b.amount, 0) <> COALESCE(r.amount, 0)`,
  subjectKey: (row) => s(row.code),
  toFinding: (row) => ({
    subject: { account: s(row.code) },
    differenceCents: centsOf(row.amount) ?? undefined,
    message: `Account ${s(row.code)}: the books and the asset register differ by ${lkr(row.amount)} (books less register).`,
  }),
});
