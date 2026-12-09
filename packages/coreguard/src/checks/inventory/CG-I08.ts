import { defineCheck, s } from '../define';
import { centsOf } from '../../money';

/**
 * Inventory stocktake, Release B (docs/STOCKTAKE_DESIGN.md 11.2): a posted count writes a difference document
 * (good + damaged - expected at the counted place), a move of the damaged quantity into quarantine and, for FIFO, a
 * write-down whose cost is the cost of the lots it issued. Each must match the accepted count of its line.
 */
export const CG_I08 = defineCheck({
  id: 'CG-I08',
  revision: 1,
  title: 'A posted stocktake does not match its count',
  explain:
    'The stock documents of a posted stocktake move a different quantity than was counted, or a write-down does not use the cost of the lots it wrote down.',
  remediation:
    'Open the stocktake and its documents. Correct the stock with an adjustment or a new stocktake, and find how the posting differed from the count.',
  area: 'inventory',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH accepted AS (
  SELECT s.id AS session_id, s.reference, l.id AS line_id, l.product_id, b.expected_qty,
         coalesce(a.qty_good, 0) AS good, coalesce(a.qty_damaged, 0) AS damaged
    FROM stocktake_sessions s
    JOIN stocktake_lines l ON l.session_id = s.id AND l.tenant_id = s.tenant_id
    JOIN stocktake_baselines b ON b.line_id = l.id AND b.revision = l.current_baseline
    LEFT JOIN LATERAL (
      SELECT qty_good, qty_damaged FROM stocktake_count_attempts x
       WHERE x.line_id = l.id AND x.baseline_revision = l.current_baseline
       ORDER BY x.observed_at DESC, x.id DESC LIMIT 1) a ON true
   WHERE s.tenant_id = $1 AND s.state = 'posted' AND l.resolution = 'open' AND l.product_id IS NOT NULL
),
moved AS (
  SELECT p.session_id, p.purpose, dl.product_id, SUM(dl.quantity) AS qty
    FROM stocktake_postings p JOIN inventory_stock_doc_lines dl ON dl.stock_doc_id = p.stock_doc_id
   WHERE p.tenant_id = $1 AND p.purpose IN ('difference', 'damaged_move')
   GROUP BY p.session_id, p.purpose, dl.product_id
),
wanted AS (
  SELECT session_id, reference, product_id, 'difference' AS purpose, SUM(good + damaged - expected_qty) AS qty FROM accepted GROUP BY 1, 2, 3
  UNION ALL
  SELECT session_id, reference, product_id, 'damaged_move', SUM(damaged) FROM accepted GROUP BY 1, 2, 3
)
SELECT w.purpose AS kind, coalesce(w.reference, s.reference) AS reference, coalesce(w.product_id, m.product_id) AS product_id,
       trim_scale(coalesce(w.qty, 0)) AS expected, trim_scale(coalesce(m.qty, 0)) AS posted, NULL::numeric AS difference
  FROM wanted w
  FULL JOIN moved m ON m.session_id = w.session_id AND m.product_id = w.product_id AND m.purpose = w.purpose
  LEFT JOIN stocktake_sessions s ON s.id = m.session_id
 WHERE coalesce(w.qty, 0) <> coalesce(m.qty, 0)
UNION ALL
SELECT 'write_down', s.reference, wd.product_id, trim_scale(coalesce(c.cost, 0)), trim_scale(wd.cost_total), wd.cost_total - coalesce(c.cost, 0)
  FROM stocktake_write_downs wd
  JOIN stocktake_sessions s ON s.id = wd.session_id
  LEFT JOIN LATERAL (
    SELECT round(SUM(c.qty * c.unit_cost), 2) AS cost FROM inventory_cost_layer_consumptions c
     WHERE c.tenant_id = wd.tenant_id AND c.source_id = wd.stock_doc_id AND c.product_id = wd.product_id) c ON true
 WHERE wd.tenant_id = $1 AND wd.cost_total <> coalesce(c.cost, 0)`,
  subjectKey: (row) => `${s(row.kind)}|${s(row.reference)}|${s(row.product_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), reference: s(row.reference), productId: s(row.product_id), expected: s(row.expected), posted: s(row.posted) },
    differenceCents: row.difference == null ? undefined : (centsOf(row.difference) ?? undefined),
    message:
      s(row.kind) === 'write_down'
        ? `Stocktake ${s(row.reference)}: write-down cost ${s(row.posted)} ≠ cost of the lots issued ${s(row.expected)}.`
        : `Stocktake ${s(row.reference)}: ${s(row.kind) === 'difference' ? 'difference' : 'damaged moved to quarantine'} posted ${s(row.posted)}, counted ${s(row.expected)}.`,
  }),
});
