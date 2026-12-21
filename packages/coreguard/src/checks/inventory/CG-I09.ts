import { defineCheck, s } from '../define';

/**
 * LKAS 2 Inventories (paragraphs 23 to 27) and SLFRS for SMEs (section 13, paragraph 13.18) allow specific identification,
 * FIFO or weighted average. Last cost is none of them, so a company that holds stock on last cost is told. A company with no
 * inventory settings row is on last cost (the old default). A warning: the books add up; the valuation basis is not allowed.
 */
export const CG_I09 = defineCheck({
  id: 'CG-I09',
  revision: 1,
  title: 'Stock valued at last cost, which LKAS 2 does not allow',
  explain:
    'The company holds stock and values it at the last purchase price. LKAS 2 Inventories, paragraphs 23 to 27 (SLFRS for SMEs 13.18), allows only FIFO, weighted average or, for items that are not interchangeable, specific identification.',
  remediation:
    'Choose FIFO or weighted average in Company → Inventory settings before the next stocktake or year end, and ask your accountant whether the opening stock value needs restating.',
  area: 'inventory',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH method AS (SELECT COALESCE((SELECT costing_method FROM inventory_settings WHERE tenant_id = $1 LIMIT 1), 'last') AS m)
SELECT method.m AS method,
       (SELECT count(DISTINCT sl.product_id) FROM inventory_stock_levels sl WHERE sl.tenant_id = $1 AND sl.qty_on_hand <> 0) AS products
  FROM method
 WHERE method.m = 'last'
   AND EXISTS (SELECT 1 FROM inventory_stock_levels sl WHERE sl.tenant_id = $1 AND sl.qty_on_hand <> 0)`,
  subjectKey: () => 'costing_method',
  toFinding: (row) => ({
    subject: { method: s(row.method) },
    message: `Stock of ${s(row.products)} product(s) is valued at last cost. LKAS 2 (paragraphs 23 to 27) allows FIFO or weighted average.`,
  }),
});
