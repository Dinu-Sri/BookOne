import { defineCheck, s } from '../define';

export const CG_I02 = defineCheck({
  id: 'CG-I02',
  revision: 1,
  title: 'FIFO: stock on hand ≠ remaining lots; a lot with impossible remaining quantity',
  explain: 'For a company that costs stock by FIFO lots, the quantity on hand does not match the lots left, or a lot has less than zero or more than it received.',
  remediation: 'Open the product lots; find the sale or adjustment that consumed lots without changing on-hand, or the reverse.',
  area: 'inventory',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  appliesWhen: { costingMethods: ['fifo'] },
  sql: `WITH fifo AS (SELECT 1 FROM inventory_settings WHERE tenant_id = $1 AND costing_method = 'fifo' LIMIT 1),
st AS (SELECT product_id, location_id AS loc, SUM(qty_on_hand) AS qty FROM inventory_stock_levels
        WHERE tenant_id = $1 GROUP BY product_id, location_id),
ly AS (SELECT product_id, location_id AS loc, SUM(qty_remaining) AS qty FROM inventory_cost_layers
        WHERE tenant_id = $1 AND voided_at IS NULL GROUP BY product_id, location_id)
SELECT 'on_hand_vs_lots' AS kind, COALESCE(st.product_id, ly.product_id) AS product_id,
       COALESCE(st.loc, ly.loc) AS location_id, NULL::uuid AS layer_id,
       COALESCE(st.qty, 0) AS on_hand, COALESCE(ly.qty, 0) AS remaining, NULL::numeric AS received
  FROM st FULL JOIN ly ON ly.product_id = st.product_id AND ly.loc IS NOT DISTINCT FROM st.loc
 WHERE EXISTS (SELECT 1 FROM fifo)
   AND COALESCE(st.qty, 0) <> COALESCE(ly.qty, 0)
UNION ALL
SELECT 'impossible_lot', c.product_id, c.location_id, c.id, NULL, c.qty_remaining, c.qty_received
  FROM inventory_cost_layers c
 WHERE EXISTS (SELECT 1 FROM fifo) AND c.tenant_id = $1 AND c.voided_at IS NULL
   AND (c.qty_remaining < 0 OR c.qty_remaining > c.qty_received)`,
  subjectKey: (row) => (s(row.kind) === 'impossible_lot' ? `lot:${s(row.layer_id)}` : `${s(row.product_id)}|${s(row.location_id)}`),
  toFinding: (row) => ({
    subject: { kind: s(row.kind), productId: s(row.product_id), locationId: s(row.location_id) || null, layerId: s(row.layer_id) || undefined },
    message:
      s(row.kind) === 'impossible_lot'
        ? `Lot ${s(row.layer_id)} has ${s(row.remaining)} remaining of ${s(row.received)} received.`
        : `Product ${s(row.product_id)} at ${s(row.location_id) || 'no location'}: on hand ${s(row.on_hand)}, lots remaining ${s(row.remaining)}.`,
  }),
});
