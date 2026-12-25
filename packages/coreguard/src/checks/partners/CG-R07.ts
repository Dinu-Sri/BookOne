import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

const MESSAGES: Record<string, (diff: string, at: string) => string> = {
  amount: (diff, at) => `Order ${at} is charged ${diff} different from the price or quote the customer accepted.`,
  fee: (diff, at) => `BookOne's fee on order ${at} differs from its rate by ${diff}.`,
  evidence: (diff, at) => `Order ${at} counts as paid, but its payments differ by ${diff}.`,
  payee: (diff, at) => `A payment of ${diff} for order ${at} did not go to the provider's own account.`,
  invoice: (diff, at) => `The provider's invoice for order ${at} is void, or differs from the order by ${diff}.`,
  credit_note: (diff, at) => `The provider's credit note for order ${at} is void, or differs from the refund by ${diff}.`,
  statement: (diff, at) => `Fee statement ${at} differs from its lines, or from its invoice, by ${diff}.`,
  line: (diff, at) => `A line of fee statement ${at} differs from the order's fee by ${diff}.`,
  credit: (diff, at) => `The fee of ${diff} for a refund on order ${at} was never given back.`,
  settled: (diff, at) => `What is paid on fee statement ${at} differs from its payments by ${diff}.`,
  unbilled: (diff, at) => `A provider has ${diff} of fees up to ${at} that no statement has.`,
};

/**
 * The services marketplace (migration 120; docs/PARTNER_PROGRAMME_DESIGN.md 12.5 to 12.8, 12.13). Guard G28 refuses a wrong
 * order, payment or fee; this check works them out again. In the company that ordered: charges, fees, payments and payees. In the
 * provider's own company: its invoices and credit notes. In the platform billing company: BookOne's fee statements.
 */
export const CG_R07 = defineCheck({
  id: 'CG-R07',
  revision: 1,
  title: 'Marketplace order or fee out of step',
  explain:
    "A marketplace order counts as paid without a payment to the provider, or its charge, invoice, refund or BookOne's fee does not match what was ordered; or a fee statement misses a fee or credit, or holds a wrong amount.",
  remediation:
    "Open the order (Control Room → Marketplace → Orders) and compare it with the provider's invoice. A voided invoice is issued again from the order. Fees and credits no statement has are on the next one: check the billing job ran. A payment to another account is a serious fault: pause the provider and ask the customer.",
  area: 'platform',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH today AS (SELECT public.colombo_today() AS d, date_trunc('month', public.colombo_today()::timestamp)::date AS m),
billing AS (SELECT 1 WHERE $1 = (SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1)),
c AS (
  SELECT c.*, 'S-' || o.number AS at, o.partner_id, o.tenant_id, o.provider_tenant_id, o.fee_model, o.rate_bp, v.price, v.vat_rate_bp,
         coalesce((SELECT sum(p.amount) FROM service_payments p WHERE p.charge_id = c.id), 0) AS got
    FROM service_orders o JOIN service_charges c ON c.order_id = o.id JOIN service_listing_versions v ON v.id = o.version_id
   WHERE $1 IN (o.tenant_id, o.provider_tenant_id))
SELECT 'amount' AS kind, c.id::text AS ref, c.at, (c.total - w.total)::numeric(14, 2)::text AS diff
  FROM c LEFT JOIN service_quotes q ON q.id = c.quote_id
  CROSS JOIN LATERAL (SELECT CASE WHEN c.quote_id IS NULL THEN c.price + public.service_share(c.price, c.vat_rate_bp, 10000)
                                  WHEN q.status = 'accepted' THEN q.total ELSE 0 END AS total) w
 WHERE c.tenant_id = $1 AND c.total IS DISTINCT FROM w.total
UNION ALL
SELECT 'fee', c.id::text, c.at, (c.fee - w.fee)::numeric(14, 2)::text
  FROM c CROSS JOIN LATERAL (SELECT CASE WHEN c.fee_waived_by IS NOT NULL OR c.fee_model <> 'percent' THEN 0
                                         ELSE public.service_share(c.subtotal, c.rate_bp, 10000) END AS fee) w
 WHERE c.tenant_id = $1 AND c.fee <> w.fee
UNION ALL
SELECT 'evidence', c.id::text, c.at, (CASE WHEN c.paid <> c.got THEN c.paid - c.got ELSE c.total - c.got END)::numeric(14, 2)::text
  FROM c WHERE c.tenant_id = $1 AND (c.paid <> c.got OR (c.status IN ('paid', 'refunded') AND c.got < c.total))
UNION ALL
SELECT 'payee', p.id::text, c.at, p.amount::text
  FROM c JOIN service_payments p ON p.charge_id = c.id
  LEFT JOIN partner_gateway_accounts g ON g.id = p.gateway_account_id LEFT JOIN partner_payout_accounts a ON a.id = p.payout_account_id
 WHERE c.tenant_id = $1 AND coalesce(g.partner_id, a.partner_id) IS DISTINCT FROM c.partner_id
UNION ALL
SELECT 'invoice', c.id::text, c.at, (d.total - c.total)::numeric(14, 2)::text
  FROM c JOIN business_documents d ON d.id = c.invoice_document_id
 WHERE c.provider_tenant_id = $1 AND (d.tenant_id <> $1 OR d.voided_at IS NOT NULL OR (d.subtotal, d.total) IS DISTINCT FROM (c.subtotal, c.total))
UNION ALL
SELECT 'credit_note', r.id::text, c.at, (d.total - r.amount)::numeric(14, 2)::text
  FROM c JOIN service_refunds r ON r.charge_id = c.id JOIN business_documents d ON d.id = r.credit_document_id
 WHERE c.provider_tenant_id = $1 AND (d.tenant_id <> $1 OR d.voided_at IS NOT NULL OR d.subtotal <> r.subtotal OR abs(d.total - r.amount) > 0.02)
UNION ALL
SELECT 'statement', f.id::text, f.document_number, (CASE WHEN f.subtotal <> coalesce(x.lines, 0) THEN f.subtotal - coalesce(x.lines, 0) ELSE d.total - f.total END)::numeric(14, 2)::text
  FROM platform_fee_statements f JOIN business_documents d ON d.id = f.document_id
  LEFT JOIN LATERAL (SELECT sum(l.amount) AS lines FROM platform_fee_lines l WHERE l.statement_id = f.id) x ON true
 WHERE f.billing_tenant_id = $1 AND (f.subtotal IS DISTINCT FROM x.lines OR d.total <> f.total OR d.voided_at IS NOT NULL)
UNION ALL
SELECT 'line', l.id::text, f.document_number, (l.amount - w.amount)::numeric(14, 2)::text
  FROM platform_fee_statements f JOIN platform_fee_lines l ON l.statement_id = f.id
  LEFT JOIN service_charges c ON c.id = l.charge_id LEFT JOIN service_refunds r ON r.id = l.refund_id
  CROSS JOIN LATERAL (SELECT CASE l.kind WHEN 'fee' THEN c.fee WHEN 'credit' THEN -r.fee_credit ELSE l.amount END AS amount) w
 WHERE f.billing_tenant_id = $1 AND l.amount <> w.amount
UNION ALL
-- A refund up to a month whose statement was issued, with no credit on it or a later one.
SELECT 'credit', r.id::text, 'S-' || o.number, r.fee_credit::text
  FROM billing CROSS JOIN service_refunds r JOIN service_charges c ON c.id = r.charge_id JOIN service_orders o ON o.id = c.order_id
 WHERE r.fee_credit > 0 AND NOT EXISTS (SELECT 1 FROM platform_fee_lines l WHERE l.refund_id = r.id)
   AND EXISTS (SELECT 1 FROM platform_fee_statements f WHERE f.partner_id = o.partner_id AND f.month >= date_trunc('month', r.refunded_on::timestamp)::date AND f.created_at > r.created_at)
UNION ALL
SELECT 'settled', f.id::text, f.document_number, (f.paid - public.service_statement_paid(f.id))::numeric(14, 2)::text
  FROM platform_fee_statements f WHERE f.billing_tenant_id = $1 AND f.paid <> public.service_statement_paid(f.id)
UNION ALL
SELECT 'unbilled', u.partner_id::text, to_char(u.month, 'YYYY-MM'), u.amount::numeric(14, 2)::text
  FROM billing CROSS JOIN today t CROSS JOIN LATERAL public.service_statements_due(t.d) u WHERE t.d >= t.m + 2`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    const kind = s(row.kind);
    return {
      subject: { kind, ref: s(row.ref) },
      differenceCents: centsOf(row.diff) ?? undefined,
      message: MESSAGES[kind]!(row.diff == null ? '' : lkr(row.diff), s(row.at)),
    };
  },
});
