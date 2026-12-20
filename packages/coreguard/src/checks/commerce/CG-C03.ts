import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * A refund the website sent for an order BookOne has posted is booked as a credit note (docs/changes/CHG-20261220-commerce-api-intake.md).
 * Two ways it can go missing, both reported once they are more than an hour old (a refund is booked in the same request):
 *
 * - `not_booked`: a `commerce_refunds` row of a posted order with no credit note (BookOne refused the return, or a refund recorded
 *   before v2.80.5 while the order was held, whose order was posted later).
 * - `waiting`: a refund event still waiting (v2.80.5: a refund that arrives before its order is posted waits, and is applied once
 *   when the order posts) although its order is posted.
 *
 * Orders that never post (held, cancelled) have no invoice, so a refund for them books nothing and is not reported.
 */
export const CG_C03 = defineCheck({
  id: 'CG-C03',
  revision: 1,
  title: 'Website refund for a posted order not booked',
  explain: 'When the website refunds an order that BookOne has invoiced, BookOne should book a credit note for that refund.',
  remediation: 'Open E-commerce → Online orders and the order, read its events, then use Retry posting; if BookOne refuses the return, credit the invoice by hand.',
  area: 'commerce',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH posted AS (
  SELECT o.id, o.external_id
    FROM commerce_orders o
    JOIN business_documents d ON d.id = o.document_id AND d.tenant_id = o.tenant_id AND d.voided_at IS NULL
   WHERE o.tenant_id = $1
)
SELECT p.external_id, r.external_refund_id AS ref, 'not_booked' AS problem, r.amount
  FROM commerce_refunds r JOIN posted p ON p.id = r.order_id
 WHERE r.tenant_id = $1 AND r.document_id IS NULL AND r.created_at < now() - interval '1 hour'
UNION ALL
SELECT p.external_id, e.external_event_id, 'waiting', e.amount
  FROM commerce_order_events e JOIN posted p ON p.id = e.order_id
 WHERE e.tenant_id = $1 AND e.kind = 'refunded' AND e.status = 'waiting' AND e.created_at < now() - interval '1 hour'`,
  subjectKey: (row) => `${s(row.external_id)}:${s(row.ref)}:${s(row.problem)}`,
  toFinding: (row) => {
    const amount = s(row.amount);
    return {
      subject: { order: s(row.external_id), refund: s(row.ref), problem: s(row.problem) },
      differenceCents: centsOf(amount) ?? undefined,
      message:
        s(row.problem) === 'waiting'
          ? `Order ${s(row.external_id)} is posted, but the website's refund ${s(row.ref)} (${lkr(amount)}) is still waiting and was never booked.`
          : `Order ${s(row.external_id)} is posted, but the website's refund ${s(row.ref)} (${lkr(amount)}) has no credit note.`,
    };
  },
});
