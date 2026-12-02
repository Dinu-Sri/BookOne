import { defineCheck, s } from '../define';
import { MOVEMENT_NET } from './shared';

export const CG_I01 = defineCheck({
  id: 'CG-I01',
  revision: 1,
  title: 'Stock on hand ≠ sum of stock movements',
  explain: 'The quantity on hand for a product at a location does not equal what its stock movements add up to.',
  remediation: 'Open the stock ledger for the product and location; find the change to on-hand that has no movement.',
  area: 'inventory',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${MOVEMENT_NET},
st AS (SELECT product_id, location_id AS loc, SUM(qty_on_hand) AS qty FROM inventory_stock_levels
        WHERE tenant_id = $1 GROUP BY product_id, location_id)
SELECT COALESCE(st.product_id, m.product_id) AS product_id, COALESCE(st.loc, m.loc) AS location_id,
       COALESCE(st.qty, 0) AS on_hand, COALESCE(m.qty, 0) AS movements
  FROM st FULL JOIN m ON m.product_id = st.product_id AND m.loc IS NOT DISTINCT FROM st.loc
 WHERE COALESCE(st.qty, 0) <> COALESCE(m.qty, 0)`,
  subjectKey: (row) => `${s(row.product_id)}|${s(row.location_id)}`,
  toFinding: (row) => ({
    subject: { productId: s(row.product_id), locationId: s(row.location_id) || null },
    message: `Product ${s(row.product_id)} at ${s(row.location_id) || 'no location'}: on hand ${s(row.on_hand)}, movements add up to ${s(row.movements)}.`,
  }),
});
