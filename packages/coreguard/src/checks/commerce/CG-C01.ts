import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * A website order is invoiced at the price quote BookOne made for it (migration 089; docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.5,
 * 10). For every posted order of a BookOne website channel: the quote is there and adds up (line = quantity × price − discount;
 * total = lines − discount + delivery + VAT), the invoice's lines, delivery fee, VAT and total are the quote's, and the price
 * list it names is the company's and carries each product said to come from it. Guard G25 keeps the quote as it was written.
 *
 * Revision 2 (v2.70.0, VAT on delivery): the invoice's delivery fee is its freight plus its lines without a product (a company
 * that charges VAT on delivery invoices the fee as a taxable "Delivery" line), and the line comparison is over product lines.
 * A fee posted the other way still differs in VAT from the quote.
 */
const lines = (q: string) => `jsonb_array_elements(CASE WHEN jsonb_typeof(${q}->'lines') = 'array' THEN ${q}->'lines' ELSE '[]'::jsonb END)`;

export const CG_C01 = defineCheck({
  id: 'CG-C01',
  revision: 2,
  title: 'Website order invoice does not match its price quote',
  explain:
    "A website order should be invoiced at the prices, delivery fee and VAT BookOne quoted when the customer placed it, and that quote should add up.",
  remediation: 'Open E-commerce → Online orders and the order. Credit the invoice and post the order again from its quote; tell support if the quote itself does not add up.',
  area: 'commerce',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH o AS (
  SELECT o.id, o.external_id, o.quote_json AS q, d.id AS doc_id, COALESCE(d.freight_amount, 0) AS freight, COALESCE(d.tax_total, 0) AS tax, d.total
    FROM commerce_orders o
    JOIN commerce_connections c ON c.id = o.connection_id AND c.tenant_id = o.tenant_id AND c.kind = 'bookone_site'
    JOIN business_documents d ON d.id = o.document_id AND d.tenant_id = o.tenant_id AND d.voided_at IS NULL
   WHERE o.tenant_id = $1
),
q AS (
  SELECT o.*,
         (SELECT COALESCE(string_agg(x, '|' ORDER BY x), '') FROM (
            SELECT concat_ws(':', l->>'productId', (l->>'quantity')::numeric(18,4)::text, (l->>'unitPrice')::numeric(18,2)::text,
                             COALESCE(l->>'discount', '0')::numeric(18,2)::text, (l->>'lineTotal')::numeric(18,2)::text) AS x
              FROM ${lines('o.q')} l) a) AS quote_sig,
         (SELECT COALESCE(string_agg(x, '|' ORDER BY x), '') FROM (
            SELECT concat_ws(':', bl.product_id::text, bl.quantity::numeric(18,4)::text, COALESCE(bl.unit_price, 0)::numeric(18,2)::text,
                             COALESCE(bl.discount_amount, 0)::numeric(18,2)::text, bl.line_total::numeric(18,2)::text) AS x
              FROM business_document_lines bl
             WHERE bl.document_id = o.doc_id AND bl.tenant_id = $1 AND bl.voided_at IS NULL AND bl.product_id IS NOT NULL) b) AS doc_sig,
         o.freight + (SELECT COALESCE(SUM(bl.line_total), 0) FROM business_document_lines bl
                       WHERE bl.document_id = o.doc_id AND bl.tenant_id = $1 AND bl.voided_at IS NULL AND bl.product_id IS NULL) AS doc_delivery,
         (SELECT COALESCE(bool_and((((l->>'quantity')::numeric * (l->>'unitPrice')::numeric) - COALESCE(l->>'discount', '0')::numeric)::numeric(18,2)
                                   = (l->>'lineTotal')::numeric(18,2)), true)
            FROM ${lines('o.q')} l) AS lines_add_up,
         (SELECT COALESCE(SUM((l->>'lineTotal')::numeric), 0) FROM ${lines('o.q')} l) AS lines_sum,
         (SELECT COUNT(*) FROM ${lines('o.q')} l
           WHERE l->>'source' = 'price_list'
             AND NOT EXISTS (SELECT 1 FROM price_list_items i
                              WHERE i.tenant_id = $1 AND i.price_list_id::text = o.q->>'priceListId' AND i.product_id::text = l->>'productId')) AS off_list,
         COALESCE(o.q->>'subtotal', '0')::numeric AS q_subtotal,
         COALESCE(o.q->>'discount', '0')::numeric AS q_discount,
         COALESCE(o.q->>'deliveryFee', '0')::numeric AS q_delivery,
         COALESCE(o.q->>'vat', '0')::numeric AS q_vat,
         COALESCE(o.q->>'total', '0')::numeric AS q_total
    FROM o WHERE o.q IS NOT NULL
)
SELECT o.external_id, 'no_quote' AS problem, NULL::numeric AS difference, NULL::numeric AS recorded, NULL::numeric AS expected FROM o WHERE o.q IS NULL
UNION ALL
SELECT external_id, 'quote', NULL, q_total, q_subtotal - q_discount + q_delivery + q_vat FROM q
 WHERE NOT lines_add_up OR lines_sum <> q_subtotal OR q_subtotal - q_discount + q_delivery + q_vat <> q_total
UNION ALL
SELECT external_id, 'lines', NULL, NULL, NULL FROM q WHERE quote_sig <> doc_sig
UNION ALL
SELECT external_id, 'delivery', NULL, doc_delivery, q_delivery FROM q WHERE doc_delivery <> q_delivery
UNION ALL
SELECT external_id, 'vat', NULL, tax, q_vat FROM q WHERE tax <> q_vat
UNION ALL
SELECT external_id, 'total', total - q_total, total, q_total FROM q WHERE total <> q_total
UNION ALL
SELECT external_id, 'price_list', NULL, NULL, NULL FROM q
 WHERE q->>'priceListId' IS NOT NULL
   AND (off_list > 0 OR NOT EXISTS (SELECT 1 FROM price_lists pl WHERE pl.tenant_id = $1 AND pl.id::text = q->>'priceListId'))`,
  subjectKey: (row) => `${s(row.external_id)}:${s(row.problem)}`,
  toFinding: (row) => {
    const order = s(row.external_id);
    const problem = s(row.problem);
    const words: Record<string, string> = {
      no_quote: `Website order ${order} was invoiced but has no price quote.`,
      quote: `Website order ${order}: its quote does not add up (total ${lkr(row.recorded)}; its lines, discount, delivery and VAT give ${lkr(row.expected)}).`,
      lines: `Website order ${order}: the invoice lines are not the quote's products, quantities and prices.`,
      delivery: `Website order ${order}: the invoice's delivery fee is ${lkr(row.recorded)}; the quote's is ${lkr(row.expected)}.`,
      vat: `Website order ${order}: the invoice's VAT is ${lkr(row.recorded)}; the quote's is ${lkr(row.expected)}.`,
      total: `Website order ${order}: the invoice total is ${lkr(row.recorded)}; the quote's is ${lkr(row.expected)}.`,
      price_list: `Website order ${order}: its quote names a price list this company does not have, or a product that list does not carry.`,
    };
    return {
      subject: { order, problem },
      differenceCents: row.difference === null ? undefined : (centsOf(row.difference) ?? undefined),
      message: words[problem] ?? `Website order ${order}: ${problem}.`,
    };
  },
});
