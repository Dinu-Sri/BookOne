import { defineCheck, s } from '../define';

/**
 * An invoice from a channel of a brand carries that brand and a location of that brand (migration 089;
 * docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.5 step 5, 10). Guard G25 keeps the channel's location on its brand and sets its brand
 * before its first posted order.
 */
export const CG_C02 = defineCheck({
  id: 'CG-C02',
  revision: 1,
  title: "Online order invoice without its channel's brand",
  explain: 'An invoice for an order from a brand’s website or channel should carry that brand and be sold from one of its locations.',
  remediation: 'Open E-commerce → Online orders and the order. Credit the invoice and post the order again from its channel.',
  area: 'commerce',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH d AS (
  SELECT d.document_number, d.brand_id, d.location_id, c.brand_id AS channel_brand
    FROM commerce_orders o
    JOIN commerce_connections c ON c.id = o.connection_id AND c.tenant_id = o.tenant_id AND c.brand_id IS NOT NULL
    JOIN business_documents d ON d.id = o.document_id AND d.tenant_id = o.tenant_id AND d.voided_at IS NULL
   WHERE o.tenant_id = $1
)
SELECT document_number, 'brand' AS problem FROM d WHERE brand_id IS DISTINCT FROM channel_brand
UNION ALL
SELECT d.document_number, 'location' FROM d LEFT JOIN locations l ON l.id = d.location_id AND l.tenant_id = $1
 WHERE l.id IS NULL OR l.brand_id IS DISTINCT FROM d.channel_brand`,
  subjectKey: (row) => `${s(row.document_number)}:${s(row.problem)}`,
  toFinding: (row) => ({
    subject: { document: s(row.document_number), problem: s(row.problem) },
    message:
      s(row.problem) === 'brand'
        ? `Invoice ${s(row.document_number)} is from a channel of a brand but does not carry that brand.`
        : `Invoice ${s(row.document_number)} is from a channel of a brand but is not sold from one of that brand's locations.`,
  }),
});
