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

/**
 * Goods received and not billed yet, per goods receipt line and by quantity. Receipts and bills of one purchase order count
 * together (a bill names the order or the receipt it came from). `has_entry`: the receipt itself posted to the ledger (GRNI).
 */
export const UNBILLED_CTE = `receipts AS (
  SELECT g.id, COALESCE(g.source_document_id, g.id) AS root, l.product_id, l.quantity AS qty, round(l.quantity * l.unit_cost, 2) AS v,
         EXISTS (SELECT 1 FROM transactions t WHERE t.id = g.transaction_id AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL) AS has_entry
    FROM business_documents g JOIN business_document_lines l ON l.document_id = g.id AND l.voided_at IS NULL
   WHERE g.tenant_id = $1 AND g.document_type = 'goods_receipt' AND g.voided_at IS NULL AND lower(g.status) NOT IN ('draft','void','rejected')
     AND l.product_id IS NOT NULL AND l.quantity > 0
     AND EXISTS (SELECT 1 FROM inventory_products p WHERE p.id = l.product_id AND p.product_type IN ('physical','stocked'))
),
billed AS (
  SELECT r.root, l.product_id, SUM(l.quantity) AS qty
    FROM (SELECT root, root AS source FROM receipts UNION SELECT root, id FROM receipts) r
    JOIN business_documents b ON b.tenant_id = $1 AND b.source_document_id = r.source AND b.posted_at IS NOT NULL AND b.voided_at IS NULL
     AND b.document_type IN ('purchase','import_purchase','vendor_bill','cash_purchase')
    JOIN transactions t ON t.id = b.transaction_id AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL
    JOIN business_document_lines l ON l.document_id = b.id AND l.voided_at IS NULL
   GROUP BY r.root, l.product_id
),
unbilled AS (
  SELECT r.root, r.product_id, r.has_entry,
         round(SUM(r.v) * GREATEST(SUM(r.qty) - COALESCE(max(b.qty), 0), 0) / SUM(r.qty), 2) AS v
    FROM receipts r LEFT JOIN billed b ON b.root = r.root AND b.product_id = r.product_id
   GROUP BY r.root, r.product_id, r.has_entry
)`;
