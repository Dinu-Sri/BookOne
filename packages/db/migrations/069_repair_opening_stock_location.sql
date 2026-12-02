-- 069_repair_opening_stock_location.sql (owner decision 2026-12-02; CHG-20261202-opening-stock-location-repair)
-- Before v2.37.1, opening stock raised on-hand at a location but its movement had no location (CG-I01).
-- Adds one transfer movement (no location → the location) per product. No row is changed or deleted, and
-- quantities on hand, lots and journals stay as they are.
--
-- Only acts where the books prove the answer: the product's only differences are +q at one location and -q at
-- "no location", and q is exactly its opening movements without a location.
-- Opening movements made after the fix are never repaired here, so a new defect still shows in the Sentinel.
-- A movement dated in a locked month is left alone (G05). Running it again changes nothing.
WITH mv AS (
  SELECT tenant_id, product_id, to_location_id AS loc, quantity AS q FROM inventory_movements WHERE movement_type = 'transfer'
  UNION ALL
  SELECT tenant_id, product_id, from_location_id, -quantity FROM inventory_movements WHERE movement_type = 'transfer'
  UNION ALL
  SELECT tenant_id, product_id, COALESCE(to_location_id, from_location_id), quantity FROM inventory_movements WHERE movement_type <> 'transfer'
  UNION ALL
  SELECT tenant_id, product_id, location_id, -qty_on_hand FROM inventory_stock_levels
),
diff AS (
  SELECT tenant_id, product_id, loc, SUM(q) AS q FROM mv GROUP BY tenant_id, product_id, loc HAVING SUM(q) <> 0
),
pair AS (
  SELECT tenant_id, product_id,
         SUM(q) FILTER (WHERE loc IS NULL) AS unassigned,
         (array_agg(loc) FILTER (WHERE loc IS NOT NULL))[1] AS loc
    FROM diff GROUP BY tenant_id, product_id
  HAVING COUNT(*) = 2 AND COUNT(loc) = 1 AND SUM(q) = 0
),
opening AS (
  SELECT tenant_id, product_id, SUM(quantity) AS q, MIN(movement_date) AS movement_date, MAX(created_at) AS last_at,
         (array_agg(id ORDER BY created_at, id))[1] AS movement_id, (array_agg(user_id ORDER BY created_at, id))[1] AS user_id
    FROM inventory_movements
   WHERE reference_type = 'opening' AND movement_type = 'adjustment' AND from_location_id IS NULL AND to_location_id IS NULL
   GROUP BY tenant_id, product_id
),
added AS (
  INSERT INTO inventory_movements
    (tenant_id, user_id, movement_type, product_id, quantity, from_location_id, to_location_id, reference_type, reference_id, memo, movement_date)
  SELECT o.tenant_id, o.user_id, 'transfer', o.product_id, o.q, NULL, p.loc, 'assign_location', o.movement_id,
         'Repair: opening stock given its location', o.movement_date
    FROM pair p JOIN opening o USING (tenant_id, product_id)
   WHERE o.q = p.unassigned AND o.q > 0
     AND o.last_at < timestamptz '2026-12-03 00:00:00+05:30'
     AND NOT EXISTS (SELECT 1 FROM period_locks l
                      WHERE l.tenant_id = o.tenant_id AND l.period = left(o.movement_date, 7)
                        AND l.status = 'locked' AND l.voided_at IS NULL)
  RETURNING id, tenant_id, user_id, product_id, quantity, to_location_id
)
INSERT INTO audit_log (tenant_id, user_id, action, table_name, record_id, new_values, notes)
SELECT tenant_id, user_id, 'create', 'inventory_movements', id,
       jsonb_build_object('productId', product_id, 'quantity', quantity, 'toLocationId', to_location_id),
       'System repair 069: opening stock given its location (approved by the owner 2026-12-02)'
  FROM added;
