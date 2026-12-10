import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';

const WORDS: Record<string, string> = {
  purchase_undone: 'The purchase or opening entry of this asset was voided or reversed, but the asset is still in the register',
  more_than_purchase: 'The assets added from this entry cost more than it put on the asset cost account',
};

/** Every asset has its purchase (or opening) entry, and no entry is capitalised twice (design section 10). */
export const CG_F05 = defineCheck({
  id: 'CG-F05',
  revision: 1,
  title: 'Asset without its purchase entry',
  explain: 'An asset in the register comes from a bill or opening entry that was undone, or more was added to the register from one entry than it capitalised.',
  remediation: 'Open Fixed assets. Remove the asset added by mistake (one without depreciation can be removed), or post the bill again and add the asset from it.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE}
SELECT 'purchase_undone' AS rule, a.tag AS id, a.cost AS amount
  FROM assets a JOIN transactions t ON t.id = a.source_transaction_id
 WHERE a.tenant_id = $1 AND (t.voided_at IS NOT NULL OR t.reversed_by_transaction_id IS NOT NULL)
UNION ALL
SELECT 'more_than_purchase', x.tx::text, x.cost - COALESCE((
    SELECT SUM(l.amount) FROM live_lines l WHERE l.transaction_id = x.tx AND l.account_id = x.account_id AND l.side = 'debit'), 0)
  FROM (SELECT a.source_transaction_id AS tx, c.cost_account_id AS account_id, SUM(a.cost) AS cost
          FROM assets a JOIN asset_categories c ON c.id = a.category_id
         WHERE a.tenant_id = $1 AND a.source_transaction_id IS NOT NULL GROUP BY 1, 2) x
 WHERE x.cost > COALESCE((
    SELECT SUM(l.amount) FROM live_lines l WHERE l.transaction_id = x.tx AND l.account_id = x.account_id AND l.side = 'debit'), 0)`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), id: s(row.id) },
    differenceCents: centsOf(row.amount) ?? undefined,
    message: `${WORDS[s(row.rule)]}: ${lkr(row.amount)}.`,
  }),
});
