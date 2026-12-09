import { defineCheck, s } from '../define';

/**
 * Inventory stocktake (docs/STOCKTAKE_DESIGN.md): while a count holds a location, guard G14 refuses every stock write
 * there. A movement written inside a hold interval means the hold was bypassed (maintenance) or a writer escaped G14,
 * and the count compared the shelf with the wrong book quantity.
 */
export const CG_I07 = defineCheck({
  id: 'CG-I07',
  revision: 2,
  title: 'Stock moved at a location while a count held it',
  explain:
    'A stock movement at this location was written while a stocktake was counting there. The count compared the shelf with a book quantity that changed underneath it.',
  remediation:
    'Open the stocktake and the movement. Recount the product, or cancel the stocktake and count again; find how the movement got past the count hold.',
  area: 'inventory',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT s.reference, h.location_id, m.product_id, m.movement_type, count(*) AS movements, min(m.created_at) AS first_at
  FROM stocktake_holds h
  JOIN stocktake_sessions s ON s.id = h.session_id AND s.tenant_id = h.tenant_id
  JOIN inventory_movements m ON m.tenant_id = h.tenant_id
   AND (m.from_location_id = h.location_id OR m.to_location_id = h.location_id
        -- Revision 2 (Release B): the stock with no location; there only a movement with both ends empty is its own.
        OR (h.location_id IS NULL AND m.from_location_id IS NULL AND m.to_location_id IS NULL))
   AND m.created_at > h.acquired_at AND m.created_at < coalesce(h.released_at, now())
 WHERE h.tenant_id = $1
 GROUP BY s.reference, h.location_id, m.product_id, m.movement_type`,
  subjectKey: (row) => `${s(row.reference)}|${s(row.product_id)}|${s(row.movement_type)}`,
  toFinding: (row) => ({
    subject: {
      reference: s(row.reference),
      locationId: s(row.location_id) || null,
      productId: s(row.product_id),
      movementType: s(row.movement_type),
      movements: s(row.movements),
    },
    message: `${s(row.movements)} ${s(row.movement_type)} movement(s) of a product were written while stocktake ${s(row.reference)} held the location.`,
  }),
});
