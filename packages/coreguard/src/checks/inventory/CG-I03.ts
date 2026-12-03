import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';
import { UNBILLED_CTE } from './shared';

/**
 * FIFO: high. Average and last cost: a warning, because those methods value the stock at today's product cost and BookOne posts no
 * revaluation when that cost changes, so a difference is normal there and says nothing about a wrong entry.
 */
export const CG_I03 = defineCheck({
  id: 'CG-I03',
  revision: 1,
  title: 'Stock value differs from the inventory account',
  explain: 'The inventory account in the ledger is not the value of the stock.',
  remediation: 'Look for stock entries without a journal, or journals on the inventory account without stock.',
  area: 'inventory',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
${UNBILLED_CTE},
method AS (SELECT COALESCE((SELECT costing_method FROM inventory_settings WHERE tenant_id = $1 LIMIT 1), 'last') AS m),
gl AS (
  SELECT COALESCE(SUM(CASE ll.side WHEN 'debit' THEN ll.amount WHEN 'credit' THEN -ll.amount ELSE 0 END), 0) AS v FROM live_lines ll JOIN accounts a ON a.id = ll.account_id
   WHERE a.control_role = 'inventory' OR a.code IN (SELECT p.inventory_account_code FROM inventory_products p WHERE p.tenant_id = $1)
),
stock AS (
  SELECT CASE WHEN method.m = 'fifo'
         THEN (SELECT COALESCE(SUM(cl.qty_remaining * cl.unit_cost), 0) FROM inventory_cost_layers cl WHERE cl.tenant_id = $1 AND cl.voided_at IS NULL)
         ELSE (SELECT COALESCE(SUM(sl.qty_on_hand * p.unit_cost), 0) FROM inventory_stock_levels sl JOIN inventory_products p ON p.id = sl.product_id WHERE sl.tenant_id = $1)
         END - (SELECT COALESCE(SUM(u.v), 0) FROM unbilled u WHERE NOT u.has_entry) AS v
    FROM method
),
-- A lot cost has two decimals: half a cent per piece received, and half a cent per movement of a part of a piece.
rounding AS (
  SELECT (SELECT COALESCE(SUM(cl.qty_received), 0) FROM inventory_cost_layers cl WHERE cl.tenant_id = $1 AND cl.voided_at IS NULL) * 0.005
       + (SELECT count(*) FROM inventory_movements im WHERE im.tenant_id = $1 AND im.quantity <> trunc(im.quantity)) * 0.005 AS v
)
SELECT method.m AS method, gl.v AS gl, round(stock.v, 2) AS stock, gl.v - round(stock.v, 2) AS difference
  FROM method, gl, stock, rounding
 WHERE abs(gl.v - stock.v) > rounding.v`,
  subjectKey: (row) => 'inventory',
  toFinding: (row) => ({
    subject: { method: s(row.method) },
    severity: s(row.method) === 'fifo' ? undefined : 'warning',
    differenceCents: centsOf(row.difference) ?? undefined,
    message: `Inventory account ${lkr(row.gl)} ≠ stock value ${lkr(row.stock)} (${s(row.method)} cost).`,
  }),
});
