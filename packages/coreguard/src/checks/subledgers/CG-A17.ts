import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

const WORDS: Record<string, string> = {
  over_consumed: 'More points were used from these earned points than were earned',
  spend_not_covered: 'These spent or expired points are not matched to the points they used',
  value_not_lots: 'The value of these spent or expired points differs from the value of the points they used',
  expired_early: 'Points were expired before their expiry date',
  left_open: 'Points are still open more than a month after they expired; run Expire points',
  earn_not_rule: 'The points earned differ from the earning rule for this sale',
};

/**
 * The loyalty points arithmetic (docs/LOYALTY_POINTS_DESIGN.md sections 3 and 7). Guard G22 stops most of these as they are
 * written; this check sees rows written past the guard and points left open after their expiry date.
 * Amounts are points, except value_not_lots, which is money (cents).
 */
export const CG_A17 = defineCheck({
  id: 'CG-A17',
  revision: 1,
  title: 'Loyalty points arithmetic is wrong',
  explain: 'Points were used more than once, a spend is not matched to earned points, points expired early or were left open, or a sale earned points different from the rule.',
  remediation: 'Open the customer\'s Points tab and compare the history with the sale. Correct the points with an adjustment, or run Expire points for the month.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH e AS (SELECT * FROM loyalty_entries WHERE tenant_id = $1),
c AS (SELECT * FROM loyalty_consumptions WHERE tenant_id = $1),
used AS (SELECT lot_entry_id AS id, SUM(points) AS p FROM c GROUP BY lot_entry_id),
took AS (SELECT consumer_entry_id AS id, SUM(points) AS p, SUM(value) AS v FROM c GROUP BY consumer_entry_id)
SELECT 'over_consumed' AS rule, e.id::text AS id, u.p - e.points AS points, NULL::numeric AS value
  FROM e JOIN used u ON u.id = e.id WHERE u.p > e.points
UNION ALL
SELECT 'spend_not_covered', e.id::text, -e.points - COALESCE(t.p, 0), NULL
  FROM e LEFT JOIN took t ON t.id = e.id WHERE e.kind IN ('redeem', 'expire') AND COALESCE(t.p, 0) <> -e.points
UNION ALL
SELECT 'value_not_lots', e.id::text, NULL, -e.value - COALESCE(t.v, 0)
  FROM e JOIN took t ON t.id = e.id WHERE e.kind IN ('redeem', 'expire') AND t.p = -e.points AND t.v <> -e.value
UNION ALL
SELECT DISTINCT 'expired_early', x.id::text, NULL::integer, NULL::numeric
  FROM e x JOIN c ON c.consumer_entry_id = x.id JOIN e lot ON lot.id = c.lot_entry_id
 WHERE x.kind = 'expire' AND (lot.expires_on IS NULL OR x.entry_date < lot.expires_on)
UNION ALL
SELECT 'left_open', e.id::text, e.points - COALESCE(u.p, 0), NULL
  FROM e LEFT JOIN used u ON u.id = e.id
 WHERE e.points > 0 AND e.expires_on IS NOT NULL AND e.points > COALESCE(u.p, 0)
   AND e.expires_on < to_char(CURRENT_DATE - interval '1 month', 'YYYY-MM-DD')
UNION ALL
SELECT 'earn_not_rule', e.id::text, e.points - (floor(e.base_amount / e.earn_unit) * e.points_per_unit)::integer, NULL
  FROM e WHERE e.kind = 'earn' AND e.earn_unit > 0 AND e.points <> (floor(e.base_amount / e.earn_unit) * e.points_per_unit)::integer`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), id: s(row.id), ...(row.points === null ? {} : { points: Number(row.points) }) },
    differenceCents: row.value === null ? undefined : (centsOf(row.value) ?? undefined),
    message: `${WORDS[s(row.rule)]}${row.points === null ? '' : `: ${Number(row.points)} points`}${row.value === null ? '' : `: ${lkr(row.value)}`}.`,
  }),
});
