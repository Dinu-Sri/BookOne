import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * Card payments of BookOne websites agree with the books (migration 124, guard G25; docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.6).
 *
 * - `no_payment`: a posted card order without a signed, real payment of its amount (the invoice says paid, but no money came).
 * - `not_posted`: a real payment more than an hour old whose order is neither posted nor cancelled.
 * - `give_back`: money that fits no order (wrong amount, paid twice, paid after cancelling, or its order was cancelled later), or a
 *   chargeback, that nobody has marked done within a day.
 *
 * Payments on the gateway's practice service are left out: they never reach the books.
 */
export const CG_C04 = defineCheck({
  id: 'CG-C04',
  revision: 1,
  title: 'Website card payment does not match the books',
  explain: 'Every card payment on your website belongs to one posted order of the same amount. Other money must go back to the customer.',
  remediation: 'Open E-commerce → Websites, the website, then Delivery and payment → Card payments to look at. Post the order, or give the money back in PayHere and mark it done.',
  area: 'commerce',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT o.external_id, '' AS ref, 'no_payment' AS problem, o.total::numeric::text AS amount
  FROM commerce_orders o
  JOIN storefront_sites st ON st.connection_id = o.connection_id AND st.tenant_id = o.tenant_id
  JOIN business_documents d ON d.id = o.document_id AND d.tenant_id = o.tenant_id AND d.voided_at IS NULL
 WHERE o.tenant_id = $1 AND o.snapshot_json->'payment'->>'method' = 'payhere'
   AND NOT EXISTS (SELECT 1 FROM storefront_payments p WHERE p.order_id = o.id AND p.tenant_id = o.tenant_id AND p.kind = 'payment' AND NOT p.sandbox
                      AND p.currency = o.currency AND p.amount = o.total::numeric)
UNION ALL
SELECT o.external_id, p.payment_ref, CASE WHEN p.kind = 'payment' AND coalesce(p.outcome, 'held') IN ('held', 'booked') AND o.status <> 'cancelled' THEN 'not_posted' ELSE 'give_back' END, p.amount::text
  FROM storefront_payments p JOIN commerce_orders o ON o.id = p.order_id AND o.tenant_id = p.tenant_id
 WHERE p.tenant_id = $1 AND NOT p.sandbox AND p.resolved_at IS NULL
   AND CASE WHEN p.kind = 'payment' AND coalesce(p.outcome, 'held') IN ('held', 'booked')
            THEN o.document_id IS NULL AND p.received_at < now() - CASE WHEN o.status = 'cancelled' THEN interval '1 day' ELSE interval '1 hour' END
            ELSE p.outcome IS DISTINCT FROM 'test' AND p.received_at < now() - interval '1 day' END`,
  subjectKey: (row) => `${s(row.external_id)}:${s(row.ref)}:${s(row.problem)}`,
  toFinding: (row) => {
    const amount = s(row.amount);
    const order = s(row.external_id);
    return {
      subject: { order, payment: s(row.ref), problem: s(row.problem) },
      differenceCents: centsOf(amount) ?? undefined,
      message:
        s(row.problem) === 'no_payment'
          ? `Order ${order} is posted as paid by card, but PayHere confirmed no payment of ${lkr(amount)}.`
          : s(row.problem) === 'not_posted'
            ? `PayHere confirmed ${lkr(amount)} (${s(row.ref)}) for order ${order}, but the order is not posted.`
            : `PayHere payment ${s(row.ref)} of ${lkr(amount)} for order ${order} is not in the books and still waits for someone to deal with it.`,
    };
  },
});
