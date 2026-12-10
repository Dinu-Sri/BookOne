/** SQL pieces shared by the fixed asset checks (docs/ASSETS_MODULE_DESIGN.md section 10; migration 078). */

/** Each asset now: units, cost and accumulated depreciation left after disposals, and the residual of the units left. */
export const ASSET_NOW_CTE = `asset_now AS (
  SELECT a.*, c.cost_account_id, c.accumulated_account_id,
         a.quantity - COALESCE(d.units, 0) AS units_left,
         a.cost - COALESCE(d.cost_removed, 0) AS cost_left,
         a.opening_accumulated + COALESCE(dl.amount, 0) - COALESCE(d.accumulated_removed, 0) AS accumulated_left,
         round(a.residual * (a.quantity - COALESCE(d.units, 0)) / a.quantity, 2) AS residual_left
    FROM assets a
    JOIN asset_categories c ON c.id = a.category_id
    LEFT JOIN (SELECT asset_id, SUM(units) AS units, SUM(cost_removed) AS cost_removed, SUM(accumulated_removed) AS accumulated_removed
                 FROM asset_disposals WHERE tenant_id = $1 GROUP BY asset_id) d ON d.asset_id = a.id
    LEFT JOIN (SELECT asset_id, SUM(amount) AS amount FROM asset_depreciation_lines WHERE tenant_id = $1 GROUP BY asset_id) dl ON dl.asset_id = a.id
   WHERE a.tenant_id = $1
)`;
