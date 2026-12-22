import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

const MESSAGES: Record<string, (diff: string, at: string) => string> = {
  owner: () => 'Who is billed for this company does not match its reseller link.',
  held: () => 'This company is billed through a reseller, but is held for not paying BookOne.',
  twice: (diff, at) => `BookOne invoiced this company ${diff} for a period from ${at} that its reseller is billed for.`,
  uninvoiced: (diff) => `A reseller has ${diff} of wholesale charges that no invoice has.`,
  line: (diff, at) => `A wholesale line that starts on ${at} differs from its price and days by ${diff}.`,
  sum: (diff) => `A wholesale invoice differs from its lines, or from its sales invoice, by ${diff}.`,
  settled: (diff) => `What is settled on a wholesale invoice differs from its payments and credits by ${diff}.`,
  credit: (diff) => `A reseller is owed ${diff} for the unused days of a client that was moved.`,
};

/**
 * Resellers (migration 109; docs/PARTNER_PROGRAMME_DESIGN.md 11.4, 11.6, 11.9). Guard G26 part 6 refuses a wrong link, billing
 * owner, wholesale line, payment or credit; this check works them out again. In a client company: billing that does not follow
 * its reseller link, a client held for billing, and a period billed twice. In the platform billing company: charges no
 * invoice has, lines, totals and settlements that are wrong, and credits not given.
 */
export const CG_R13 = defineCheck({
  id: 'CG-R13',
  revision: 1,
  title: 'Reseller billing out of step',
  explain:
    "A company's billing does not follow its reseller link, a reseller's client is held for an unpaid bill or billed twice, or a reseller's wholesale invoices miss a charge or credit, or hold a wrong amount.",
  remediation:
    'Check the billing job ran and the billing company can post (Control Room → Billing → Resellers). A missing invoice or credit is written by the next run; void an unpaid wrong wholesale invoice and the next run issues it again; void a direct invoice for a period the reseller is billed for.',
  area: 'platform',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH today AS (SELECT public.colombo_today() AS d, date_trunc('month', public.colombo_today()::timestamp)::date AS m),
billing AS (SELECT 1 WHERE $1 = (SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1))
SELECT 'owner' AS kind, x.id::text AS ref, NULL::text AS at, NULL::text AS diff
  FROM platform_subscriptions x LEFT JOIN reseller_links l ON l.tenant_id = x.tenant_id AND l.status = 'active'
 WHERE x.tenant_id = $1 AND (l.partner_id IS DISTINCT FROM x.reseller_partner_id OR (x.billing_owner = 'reseller') <> (l.id IS NOT NULL))
UNION ALL
SELECT 'held', x.id::text, NULL, NULL
  FROM platform_subscriptions x WHERE x.tenant_id = $1 AND x.billing_owner = 'reseller' AND x.status_reason IN ('billing', 'trial_ended')
UNION ALL
SELECT 'twice', i.id::text, i.period_start::text, i.total::numeric(14, 2)::text
  FROM platform_invoices i
 WHERE i.tenant_id = $1 AND i.kind = 'subscription' AND i.status <> 'void'
   AND EXISTS (SELECT 1 FROM reseller_links l WHERE l.tenant_id = $1 AND l.status IN ('active', 'ended')
                  AND i.period_start < coalesce(l.ended_on, 'infinity'::date) AND i.period_end > l.started_on)
UNION ALL
SELECT 'uninvoiced', p.partner_id::text, NULL, sum(c.amount)::numeric(14, 2)::text
  FROM billing CROSS JOIN today t
  CROSS JOIN (SELECT DISTINCT partner_id FROM reseller_links WHERE started_on IS NOT NULL) p
  CROSS JOIN LATERAL public.reseller_charges(p.partner_id, t.m) c
 WHERE c.covers_from < (t.m - interval '1 month')::date
    OR (t.d >= t.m + 2 AND (c.covers_from < t.m OR (c.covers_from = t.m AND NOT EXISTS (
         SELECT 1 FROM reseller_invoices i WHERE i.partner_id = p.partner_id AND i.month = t.m AND i.status <> 'void'))))
 GROUP BY p.partner_id
UNION ALL
SELECT 'line', l.id::text, l.covers_from::text, (l.amount - w.amount)::numeric(14, 2)::text
  FROM reseller_invoices i JOIN reseller_invoice_lines l ON l.invoice_id = i.id
  JOIN platform_prices pr ON pr.id = l.price_id
  CROSS JOIN LATERAL (SELECT coreguard.half_up_share(round(pr.amount * 100), l.covers_to - l.covers_from + 1,
         (date_trunc('month', l.covers_from::timestamp) + interval '1 month')::date - date_trunc('month', l.covers_from::timestamp)::date) / 100 AS amount) w
 WHERE i.billing_tenant_id = $1 AND i.status <> 'void'
   AND (l.amount <> w.amount OR pr.audience <> 'wholesale' OR pr.product_code <> l.product_code)
UNION ALL
SELECT 'sum', i.id::text, NULL, (i.subtotal - coalesce(x.lines, 0))::numeric(14, 2)::text
  FROM reseller_invoices i JOIN business_documents d ON d.id = i.document_id
  LEFT JOIN LATERAL (SELECT sum(amount) AS lines FROM reseller_invoice_lines WHERE invoice_id = i.id) x ON true
 WHERE i.billing_tenant_id = $1 AND i.status <> 'void' AND (i.subtotal IS DISTINCT FROM x.lines OR d.total <> i.total)
UNION ALL
SELECT 'settled', i.id::text, NULL, (i.settled - public.reseller_invoice_settled(i.id))::numeric(14, 2)::text
  FROM reseller_invoices i WHERE i.billing_tenant_id = $1 AND i.settled <> public.reseller_invoice_settled(i.id)
UNION ALL
SELECT 'credit', c.invoice_id::text || ':' || c.link_id::text, NULL, c.amount::numeric(14, 2)::text
  FROM billing CROSS JOIN today t CROSS JOIN LATERAL public.reseller_credits_due() c JOIN reseller_links l ON l.id = c.link_id
 WHERE l.ended_on < t.d - 1`,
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
