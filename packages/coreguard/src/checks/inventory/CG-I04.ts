import { defineCheck, s } from '../define';

export const CG_I04 = defineCheck({
  id: 'CG-I04',
  revision: 1,
  title: 'Negative stock, or a sale without a cost',
  explain: 'Stock is below zero, or a physical product was sold with a cost of zero, so its profit is too high.',
  remediation: 'Record the missing receipt or count. For a sale without a cost, set the cost on the product and use a return and a new sale.',
  area: 'inventory',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT 'negative_stock' AS kind, sl.product_id, sl.location_id, NULL::uuid AS row_id, sl.qty_on_hand AS qty,
       COALESCE((SELECT negative_stock_policy FROM inventory_settings WHERE tenant_id = $1 LIMIT 1), 'allow') AS policy
  FROM inventory_stock_levels sl WHERE sl.tenant_id = $1 AND sl.qty_on_hand < 0
UNION ALL
SELECT 'sale_without_cost', im.product_id, NULL, im.id, im.quantity, NULL
  FROM inventory_movements im JOIN inventory_products p ON p.id = im.product_id
 WHERE im.tenant_id = $1 AND im.movement_type = 'sale' AND im.quantity < 0 AND COALESCE(im.unit_cost, 0) = 0
   AND p.product_type IN ('physical','stocked') AND p.sku NOT LIKE 'SAMPLE-%'`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.product_id)}:${s(row.location_id)}:${s(row.row_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), productId: s(row.product_id), locationId: s(row.location_id) },
    severity: s(row.policy) === 'block' ? 'high' : undefined,
    message:
      s(row.kind) === 'negative_stock'
        ? `Product ${s(row.product_id)} has ${s(row.qty)} in stock.`
        : `Product ${s(row.product_id)} was sold without a cost.`,
  }),
});
