import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';
import { ASSET_NOW_CTE } from './shared';

const WORDS: Record<string, string> = {
  still_has_value: 'is disposed but still has cost or depreciation in the register',
  disposal_not_posted: 'has a disposal whose entry does not take its cost off the cost account, or was undone',
};

/** A disposed asset leaves nothing in the register, and every disposal has its entry (design section 10). */
export const CG_F06 = defineCheck({
  id: 'CG-F06',
  revision: 1,
  title: 'Disposed asset not cleared from the books',
  explain: 'A disposed asset still carries cost or accumulated depreciation, or a disposal’s entry does not credit the asset cost account by the cost removed (or was voided or reversed).',
  remediation: 'Open the asset in Fixed assets and compare the disposal with its entry; ask support to correct a disposal entry that was undone.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE}, ${ASSET_NOW_CTE}
SELECT 'still_has_value' AS rule, a.tag AS id, a.cost_left + a.accumulated_left AS amount
  FROM asset_now a
 WHERE a.status = 'disposed' AND (a.cost_left <> 0 OR a.accumulated_left <> 0)
UNION ALL
SELECT 'disposal_not_posted', a.tag, d.cost_removed - COALESCE((
    SELECT SUM(l.amount) FROM live_lines l WHERE l.transaction_id = d.transaction_id AND l.account_id = a.cost_account_id AND l.side = 'credit'), 0)
  FROM asset_disposals d
  JOIN asset_now a ON a.id = d.asset_id
  JOIN transactions t ON t.id = d.transaction_id
 WHERE d.tenant_id = $1
   AND (t.reversed_by_transaction_id IS NOT NULL OR d.cost_removed <> COALESCE((
    SELECT SUM(l.amount) FROM live_lines l WHERE l.transaction_id = d.transaction_id AND l.account_id = a.cost_account_id AND l.side = 'credit'), 0))`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), asset: s(row.id) },
    differenceCents: centsOf(row.amount) ?? undefined,
    message: `Asset ${s(row.id)} ${WORDS[s(row.rule)]}: ${lkr(row.amount)}.`,
  }),
});
