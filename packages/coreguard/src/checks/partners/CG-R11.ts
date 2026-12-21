import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * A referred company's welcome discount follows its terms (migration 105; docs/PARTNER_PROGRAMME_DESIGN.md 9.2). Guard
 * G26 part 4 refuses a wrong discount when the invoice is issued; this check finds one that got past it (the maintenance
 * path), more months of discount than the terms give, and a subscription invoice issued after this release, while the
 * company had a live attribution and months of discount left, without the discount: the customer was overcharged and the
 * partner's commission was worked out on too much. Runs on the referred company.
 */
export const CG_R11 = defineCheck({
  id: 'CG-R11',
  revision: 1,
  title: 'Welcome discount wrong, beyond its months, or missing',
  explain:
    "A BookOne invoice of a referred company has a welcome discount that differs from its terms (rate, months, the company's own attribution), the company has had more months of discount than its terms give, or an invoice issued while it still had months of discount left has none.",
  remediation:
    'Open the invoice in Control Room → Billing → Invoices. A wrong or missing discount is corrected by crediting the sales invoice in the platform billing company (a sales return) and issuing the invoice again; refund the difference if it was paid. The commission follows the corrected payment.',
  area: 'platform',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH inv AS (
  SELECT i.* FROM platform_invoices i WHERE i.tenant_id = $1 AND i.status <> 'void'
),
welcome AS (
  SELECT l.*, i.billing_period, i.tenant_id AS inv_tenant, a.tenant_id AS att_tenant,
         (t.rates->>'welcome_discount_bp')::integer AS rate, (t.rates->>'welcome_discount_months')::integer AS months
    FROM platform_invoice_lines l
    JOIN inv i ON i.id = l.invoice_id
    LEFT JOIN referral_attributions a ON a.id = l.discount_attribution_id
    LEFT JOIN programme_terms t ON t.id = a.terms_id
   WHERE l.discount_kind = 'referral_welcome'
),
missing AS (
  SELECT i.id, i.billing_period, lic.gross, (t.rates->>'welcome_discount_bp')::integer AS rate,
         least(CASE WHEN i.billing_period = 'year' THEN 12 ELSE 1 END,
               (t.rates->>'welcome_discount_months')::integer
               - coalesce((SELECT sum(x.discount_months) FROM platform_invoice_lines x JOIN inv e ON e.id = x.invoice_id
                            WHERE x.discount_kind = 'referral_welcome' AND e.created_at < i.created_at), 0))::integer AS left_months
    FROM inv i
    JOIN LATERAL (SELECT round(l.quantity * l.unit_price, 2) AS gross FROM platform_invoice_lines l
                   WHERE l.invoice_id = i.id AND l.product_code = 'licence' ORDER BY l.sort_order LIMIT 1) lic ON true
    JOIN referral_attributions a ON a.tenant_id = i.tenant_id AND a.status NOT IN ('proposed', 'void')
                                AND a.started_at <= i.created_at AND (a.ended_at IS NULL OR a.ended_at > i.created_at)
    JOIN programme_terms t ON t.id = a.terms_id
   WHERE i.kind = 'subscription'
     AND i.created_at >= (SELECT welcome_discount_from FROM partner_programme_settings WHERE id = 1)
     AND NOT EXISTS (SELECT 1 FROM platform_invoice_lines l WHERE l.invoice_id = i.id AND l.discount_kind IS NOT NULL)
)
SELECT 'wrong' AS kind, w.id::text AS ref,
       (w.discount - coalesce(public.welcome_discount_amount(round(w.quantity * w.unit_price, 2), w.rate, w.discount_months,
                                                             CASE WHEN w.billing_period = 'year' THEN 12 ELSE 1 END), 0))::numeric(14, 2)::text AS diff
  FROM welcome w
 WHERE w.product_code <> 'licence' OR w.att_tenant IS DISTINCT FROM w.inv_tenant OR coalesce(w.rate, 0) <= 0
    OR w.discount_months > CASE WHEN w.billing_period = 'year' THEN 12 ELSE 1 END
    OR w.discount <> public.welcome_discount_amount(round(w.quantity * w.unit_price, 2), w.rate, w.discount_months,
                                                    CASE WHEN w.billing_period = 'year' THEN 12 ELSE 1 END)
UNION ALL
SELECT 'too_many', $1::text, NULL FROM welcome HAVING sum(discount_months) > max(months)
UNION ALL
SELECT 'missing', m.id::text, public.welcome_discount_amount(m.gross, m.rate, m.left_months, CASE WHEN m.billing_period = 'year' THEN 12 ELSE 1 END)::numeric(14, 2)::text
  FROM missing m WHERE m.left_months > 0 AND m.rate > 0 AND m.gross > 0`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    const kind = s(row.kind);
    const message =
      kind === 'wrong'
        ? `A welcome discount on a BookOne invoice line differs from its terms by ${lkr(row.diff)} (or is on the wrong line or company).`
        : kind === 'too_many'
          ? 'This company has had more months of welcome discount than its referral terms give.'
          : `A BookOne invoice was issued without the welcome discount of ${lkr(row.diff)} the company was due.`;
    return { subject: { kind, ref: s(row.ref) }, differenceCents: centsOf(row.diff) ?? undefined, message };
  },
});
