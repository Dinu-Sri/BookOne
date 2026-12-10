import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';

const WORDS: Record<string, string> = {
  transfer_undone: 'moved between brands, but its brand transfer entry was undone',
  transfer_wrong: 'moved between brands, but its brand transfer entry does not move exactly its cost and depreciation between the two brands',
  out_of_step: 'is not in the brand its last move took it to',
};

/**
 * A move between brands posts the brand transfer entry (owner decision 2026-12-10, docs/ASSETS_MODULE_DESIGN.md section 3):
 * Dr cost (new brand) / Cr cost (old brand) for the cost moved, Dr accumulated depreciation (old brand) / Cr accumulated
 * depreciation (new brand) for the depreciation moved, and nothing else. The asset stays in the brand of its last move.
 */
export const CG_F09 = defineCheck({
  id: 'CG-F09',
  revision: 1,
  title: 'Asset moved between brands without a right transfer entry',
  explain:
    "An asset was moved to another brand, but the entry that moves its cost and depreciation to that brand is missing, undone, posts other amounts or accounts, or the asset's brand was changed without a move. Brand balance sheets then show the asset under the wrong brand.",
  remediation: 'Open the asset in Fixed assets and look at its history. Ask support to correct the brand transfer entry; record a new move if the asset is in another brand now.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
moves AS (
  SELECT e.*, x.tag, c.cost_account_id, c.accumulated_account_id
    FROM asset_events e
    JOIN assets x ON x.id = e.asset_id
    JOIN asset_categories c ON c.id = x.category_id
   WHERE e.tenant_id = $1 AND e.kind = 'moved' AND e.from_brand_id IS DISTINCT FROM e.to_brand_id
),
nets AS (
  SELECT m.id,
         COALESCE(SUM(CASE WHEN l.account_id = m.cost_account_id AND l.brand_id IS NOT DISTINCT FROM m.to_brand_id
                           THEN CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END END), 0) AS cost_to,
         COALESCE(SUM(CASE WHEN l.account_id = m.cost_account_id AND l.brand_id IS NOT DISTINCT FROM m.from_brand_id
                           THEN CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END END), 0) AS cost_from,
         COALESCE(SUM(CASE WHEN l.account_id = m.accumulated_account_id AND l.brand_id IS NOT DISTINCT FROM m.to_brand_id
                           THEN CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END END), 0) AS acc_to,
         COALESCE(SUM(CASE WHEN l.account_id = m.accumulated_account_id AND l.brand_id IS NOT DISTINCT FROM m.from_brand_id
                           THEN CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END END), 0) AS acc_from,
         COALESCE(SUM(CASE WHEN l.account_id IS DISTINCT FROM m.cost_account_id AND l.account_id IS DISTINCT FROM m.accumulated_account_id
                           THEN l.amount END), 0) AS other
    FROM moves m
    LEFT JOIN live_lines l ON l.transaction_id = m.transaction_id
   GROUP BY m.id
),
latest AS (
  SELECT DISTINCT ON (e.asset_id) e.asset_id, e.to_brand_id
    FROM asset_events e WHERE e.tenant_id = $1 AND e.kind = 'moved'
   ORDER BY e.asset_id, e.happened_on DESC, e.created_at DESC, e.id DESC
)
SELECT 'transfer_undone' AS rule, m.tag AS id, m.cost_moved AS amount
  FROM moves m JOIN transactions t ON t.id = m.transaction_id
 WHERE t.voided_at IS NOT NULL OR t.reversed_by_transaction_id IS NOT NULL
UNION ALL
SELECT 'transfer_wrong', m.tag,
       abs(n.cost_to - m.cost_moved) + abs(n.cost_from + m.cost_moved) + abs(n.acc_to + m.accumulated_moved) + abs(n.acc_from - m.accumulated_moved) + n.other
  FROM moves m
  JOIN nets n ON n.id = m.id
  JOIN transactions t ON t.id = m.transaction_id
 WHERE t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL
   AND abs(n.cost_to - m.cost_moved) + abs(n.cost_from + m.cost_moved) + abs(n.acc_to + m.accumulated_moved) + abs(n.acc_from - m.accumulated_moved) + n.other <> 0
UNION ALL
SELECT 'out_of_step', x.tag, NULL
  FROM latest lt JOIN assets x ON x.id = lt.asset_id
 WHERE x.tenant_id = $1 AND x.brand_id IS DISTINCT FROM lt.to_brand_id`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), asset: s(row.id) },
    differenceCents: centsOf(row.amount) ?? undefined,
    message: `Asset ${s(row.id)} ${WORDS[s(row.rule)]}${row.amount == null ? '' : `: ${lkr(row.amount)}`}.`,
  }),
});
