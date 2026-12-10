import { defineCheck, s } from '../define';
import { ASSET_NOW_CTE } from './shared';

/** Every closed month has the depreciation of each asset in use (design section 10: a missed run). */
export const CG_F04 = defineCheck({
  id: 'CG-F04',
  revision: 1,
  title: 'Closed month without depreciation of an asset',
  explain: 'A month was closed while an asset in use still had depreciation to take for it, so that month’s profit is overstated.',
  remediation: 'Reopen the month, run depreciation for it in Fixed assets, and close it again.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${ASSET_NOW_CTE}
SELECT a.tag, pl.period
  FROM asset_now a
  JOIN period_locks pl ON pl.tenant_id = a.tenant_id AND pl.status = 'locked' AND pl.voided_at IS NULL
 WHERE a.status = 'active' AND a.method <> 'none'
   AND pl.period >= a.start_month
   AND (a.depreciated_through IS NULL OR pl.period > a.depreciated_through)
   AND (a.life_months IS NULL
        OR pl.period < to_char(to_date(a.start_month || '-01', 'YYYY-MM-DD') + make_interval(months => a.life_months), 'YYYY-MM'))
   AND a.accumulated_left < a.cost_left - a.residual_left
   AND NOT EXISTS (SELECT 1 FROM asset_depreciation_lines l WHERE l.asset_id = a.id AND l.month = pl.period)`,
  subjectKey: (row) => `${s(row.tag)}:${s(row.period)}`,
  toFinding: (row) => ({
    subject: { asset: s(row.tag), period: s(row.period) },
    message: `${s(row.period)} is closed without the depreciation of asset ${s(row.tag)}.`,
  }),
});
