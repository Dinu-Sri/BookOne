import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { ASSET_NOW_CTE } from './shared';

const WORDS: Record<string, string> = {
  after_disposal: 'is depreciated for a month after it was disposed',
  below_residual: 'is depreciated below its residual value',
  beyond_life: 'is depreciated after the end of its useful life',
};

/** An asset is depreciated only within its life, down to its residual value, and not after disposal (design section 10). */
export const CG_F03 = defineCheck({
  id: 'CG-F03',
  revision: 1,
  title: 'Asset depreciated too much or at the wrong time',
  explain: 'Depreciation was posted for a month after the asset was disposed or after its useful life, or takes it below its residual value.',
  remediation: 'Open the asset in Fixed assets and compare its schedule with the posted months; ask your accountant to correct the extra depreciation with a new entry.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${ASSET_NOW_CTE}
SELECT 'after_disposal' AS rule, a.tag, SUM(l.amount) AS amount
  FROM asset_now a JOIN asset_depreciation_lines l ON l.asset_id = a.id
 WHERE a.status = 'disposed' AND l.month > substr(a.disposed_on, 1, 7)
 GROUP BY a.tag
UNION ALL
SELECT 'beyond_life', a.tag, SUM(l.amount)
  FROM asset_now a JOIN asset_depreciation_lines l ON l.asset_id = a.id
 WHERE a.life_months IS NOT NULL
   AND l.month >= to_char(to_date(a.start_month || '-01', 'YYYY-MM-DD') + make_interval(months => a.life_months), 'YYYY-MM')
 GROUP BY a.tag
UNION ALL
SELECT 'below_residual', a.tag, a.accumulated_left - (a.cost_left - a.residual_left)
  FROM asset_now a
 WHERE a.units_left > 0 AND a.accumulated_left > a.cost_left - a.residual_left`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.tag)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), asset: s(row.tag) },
    differenceCents: centsOf(row.amount) ?? undefined,
    message: `Asset ${s(row.tag)} ${WORDS[s(row.rule)]}: ${lkr(row.amount)}.`,
  }),
});
