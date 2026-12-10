import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';
import { ASSET_NOW_CTE } from './shared';

/** Accumulated depreciation in the register equals each accumulated depreciation account in the books (design section 10). */
export const CG_F02 = defineCheck({
  id: 'CG-F02',
  revision: 1,
  title: 'Asset register depreciation does not agree with the books',
  explain:
    'Accumulated depreciation in the register (opening depreciation, monthly runs, less disposals) differs from the balance of the accumulated depreciation account. Usually a depreciation entry was reversed or posted by hand.',
  remediation: 'Post depreciation from Fixed assets → Run depreciation only. Move a hand-made entry to the right account; ask support about a reversed run.',
  area: 'subledgers',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE}, ${ASSET_NOW_CTE},
acc_accounts AS (SELECT DISTINCT accumulated_account_id AS account_id FROM asset_categories WHERE tenant_id = $1 AND accumulated_account_id IS NOT NULL),
register AS (SELECT accumulated_account_id AS account_id, SUM(accumulated_left) AS amount FROM asset_now WHERE accumulated_account_id IS NOT NULL GROUP BY 1),
books AS (SELECT account_id, SUM(CASE WHEN side = 'credit' THEN amount ELSE -amount END) AS amount
            FROM live_lines WHERE account_id IN (SELECT account_id FROM acc_accounts) GROUP BY 1)
SELECT acc.code, COALESCE(b.amount, 0) - COALESCE(r.amount, 0) AS amount
  FROM acc_accounts aa
  JOIN accounts acc ON acc.id = aa.account_id
  LEFT JOIN register r ON r.account_id = aa.account_id
  LEFT JOIN books b ON b.account_id = aa.account_id
 WHERE COALESCE(b.amount, 0) <> COALESCE(r.amount, 0)`,
  subjectKey: (row) => s(row.code),
  toFinding: (row) => ({
    subject: { account: s(row.code) },
    differenceCents: centsOf(row.amount) ?? undefined,
    message: `Account ${s(row.code)}: accumulated depreciation in the books and the asset register differ by ${lkr(row.amount)} (books less register).`,
  }),
});
