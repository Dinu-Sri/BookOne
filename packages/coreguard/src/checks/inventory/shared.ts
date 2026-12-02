/** Helpers shared by the inventory checks. */
import { s } from '../define';

/**
 * BookOne's movement convention: a transfer has a positive quantity and both locations (out of `from`, into `to`);
 * every other movement has a signed quantity at its one location (`to` when positive, `from` when negative,
 * or neither when the company has no locations).
 */
export const MOVEMENT_NET = `mv AS (
  SELECT product_id, to_location_id AS loc, quantity AS q FROM inventory_movements
   WHERE tenant_id = $1 AND movement_type = 'transfer'
  UNION ALL
  SELECT product_id, from_location_id, -quantity FROM inventory_movements
   WHERE tenant_id = $1 AND movement_type = 'transfer'
  UNION ALL
  SELECT product_id, COALESCE(to_location_id, from_location_id), quantity FROM inventory_movements
   WHERE tenant_id = $1 AND movement_type <> 'transfer'
),
m AS (SELECT product_id, loc, SUM(q) AS qty FROM mv GROUP BY product_id, loc)`;

