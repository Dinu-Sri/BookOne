import { defineCheck, s } from '../define';
import { centsOf } from '../../money';

/**
 * Inventory stocktake, Release B (docs/STOCKTAKE_DESIGN.md 11.2): a posted count writes a difference document
 * (good + damaged - expected at the counted place), a move of the damaged quantity into quarantine and, for FIFO, a
 * write-down whose cost is the cost of the lots it issued. Each must match the accepted count of its line.
 * Revision 2 (Release C, design section 12): an undone stocktake's documents move every posted quantity back (the damaged
 * stock out of quarantine, the write-down's lots back at cost) and its entry is reversed.
 */
export const CG_I08 = defineCheck({
  id: 'CG-I08',
  revision: 2,
  title: 'A posted stocktake does not match its count, or its undo does not cancel it',
  explain:
    'The stock documents of a posted stocktake move a different quantity than was counted, a write-down does not use the cost of the lots it wrote down, or an undone stocktake did not move everything back or reverse its entry.',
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
   WHERE s.tenant_id = $1 AND s.state IN ('posted', 'reversed') AND l.resolution = 'open' AND l.product_id IS NOT NULL
),
moved AS (
  SELECT p.session_id, p.purpose, dl.product_id, SUM(dl.quantity) AS qty
    FROM stocktake_postings p JOIN inventory_stock_doc_lines dl ON dl.stock_doc_id = p.stock_doc_id
   WHERE p.tenant_id = $1 AND p.purpose IN ('difference', 'damaged_move')
   GROUP BY p.session_id, p.purpose, dl.product_id
),
all_moved AS (
  SELECT p.session_id, p.purpose, dl.product_id, SUM(dl.quantity) AS qty
    FROM stocktake_postings p JOIN inventory_stock_doc_lines dl ON dl.stock_doc_id = p.stock_doc_id
   WHERE p.tenant_id = $1
   GROUP BY p.session_id, p.purpose, dl.product_id
),
undo_wanted AS (
  SELECT s.id AS session_id, s.reference, m.product_id, 'undo_' || m.purpose AS kind,
         CASE WHEN m.purpose = 'damaged_move' THEN m.qty ELSE -m.qty END AS qty
    FROM stocktake_sessions s JOIN all_moved m ON m.session_id = s.id AND m.purpose IN ('difference', 'damaged_move', 'write_down')
   WHERE s.tenant_id = $1 AND s.state = 'reversed'
),
undo_moved AS (
  SELECT session_id, product_id, purpose AS kind, qty FROM all_moved WHERE purpose LIKE 'undo\_%'
),
wanted AS (
  SELECT session_id, reference, product_id, 'difference' AS purpose, SUM(good + damaged - expected_qty) AS qty FROM accepted GROUP BY 1, 2, 3
  UNION ALL
  SELECT session_id, reference, product_id, 'damaged_move', SUM(damaged) FROM accepted GROUP BY 1, 2, 3
)
SELECT w.purpose AS kind, coalesce(w.reference, s.reference) AS reference, coalesce(w.product_id, m.product_id) AS product_id,
       trim_scale(coalesce(w.qty, 0))::text AS expected, trim_scale(coalesce(m.qty, 0))::text AS posted, NULL::numeric AS difference
  FROM wanted w
  FULL JOIN moved m ON m.session_id = w.session_id AND m.product_id = w.product_id AND m.purpose = w.purpose
  LEFT JOIN stocktake_sessions s ON s.id = m.session_id
 WHERE coalesce(w.qty, 0) <> coalesce(m.qty, 0)
UNION ALL
SELECT 'write_down', s.reference, wd.product_id, trim_scale(coalesce(c.cost, 0))::text, trim_scale(wd.cost_total)::text, wd.cost_total - coalesce(c.cost, 0)
  FROM stocktake_write_downs wd
  JOIN stocktake_sessions s ON s.id = wd.session_id
  LEFT JOIN LATERAL (
    SELECT round(SUM(c.qty * c.unit_cost), 2) AS cost FROM inventory_cost_layer_consumptions c
     WHERE c.tenant_id = wd.tenant_id AND c.source_id = wd.stock_doc_id AND c.product_id = wd.product_id) c ON true
 WHERE wd.tenant_id = $1 AND wd.cost_total <> coalesce(c.cost, 0)
UNION ALL
SELECT coalesce(u.kind, d.kind), coalesce(u.reference, s.reference), coalesce(u.product_id, d.product_id),
       trim_scale(coalesce(u.qty, 0))::text, trim_scale(coalesce(d.qty, 0))::text, NULL::numeric
  FROM undo_wanted u
  FULL JOIN undo_moved d ON d.session_id = u.session_id AND d.product_id = u.product_id AND d.kind = u.kind
  LEFT JOIN stocktake_sessions s ON s.id = d.session_id
 WHERE coalesce(u.qty, 0) <> coalesce(d.qty, 0)
UNION ALL
SELECT 'undo_entry', s.reference, NULL::uuid, 'reversed', 'not reversed', NULL::numeric
  FROM stocktake_sessions s
 WHERE s.tenant_id = $1 AND s.state = 'reversed'
   AND EXISTS (
     SELECT 1 FROM stocktake_postings p
       JOIN inventory_stock_docs d ON d.id = p.stock_doc_id
       JOIN transactions t ON t.id = d.transaction_id
      WHERE p.session_id = s.id AND p.purpose IN ('difference', 'write_down') AND t.reversed_by_transaction_id IS NULL)`,
  subjectKey: (row) => `${s(row.kind)}|${s(row.reference)}|${s(row.product_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), reference: s(row.reference), productId: s(row.product_id), expected: s(row.expected), posted: s(row.posted) },
    differenceCents: row.difference == null ? undefined : (centsOf(row.difference) ?? undefined),
    message: message(s(row.kind), s(row.reference), s(row.expected), s(row.posted)),
  }),
});

function message(kind: string, reference: string, expected: string, posted: string): string {
  if (kind === 'write_down') return `Stocktake ${reference}: write-down cost ${posted} ≠ cost of the lots issued ${expected}.`;
  if (kind === 'undo_entry') return `Stocktake ${reference} was undone but its entry was not reversed.`;
  if (kind.startsWith('undo_')) {
    const what = { undo_difference: 'difference', undo_damaged_move: 'damaged stock moved out of quarantine', undo_write_down: 'write-down' }[kind] ?? kind;
    return `Stocktake ${reference} was undone: ${what} moved back ${posted}, should be ${expected}.`;
  }
  return `Stocktake ${reference}: ${kind === 'difference' ? 'difference' : 'damaged moved to quarantine'} posted ${posted}, counted ${expected}.`;
}
