import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

const MESSAGES: Record<string, (diff: string, at: string) => string> = {
  missing: (diff, at) => `The support partner has no support share for the month that began on ${at} (${diff} due).`,
  wrong: (diff, at) => `The support share for the month that began on ${at} differs from the link's rate and the payment by ${diff}.`,
  outside: (diff, at) => `A support share of ${diff} is for the month that began on ${at}, when that partner was not the support partner or the share had not started.`,
  clawback: (diff, at) => `The support share taken back for refunds, for the month that began on ${at}, differs from what they call for by ${diff} (taken back less due).`,
  own_company: () => 'An owner of this company is a member of its support partner, so the support share is a discount on its own bill.',
};

/**
 * The support share follows the support link (migration 108; docs/PARTNER_PROGRAMME_DESIGN.md 10.3, 9.7): each month of
 * service a cleared payment pays for earns the partner that supported the company on the month's first day its share of
 * that month's part, once, from the day the share starts; refunds take back their part. Guard G26 part 5 refuses a wrong
 * accrual; this check works the shares out again and finds one the job missed, one that is wrong or outside its link
 * (written on the maintenance path), a clawback that does not match the refunds, and an own company that became one after
 * the link started. Runs on the client company. Reseller billing joins this check with P3.
 */
export const CG_R08 = defineCheck({
  id: 'CG-R08',
  revision: 1,
  title: 'Support share missing, wrong, or without a support link',
  explain:
    "A month this company paid BookOne for has no support share for its support partner, a share of the wrong amount, a share for a partner that was not supporting it then, or a refund that did not take its part back; or the company is supported by its own owner's partnership.",
  remediation:
    'Check the commission job ran (Control Room → Partners). A missing share or clawback is written by the next run; a wrong or misplaced one is corrected with an adjustment for the support share, approved by a second operator. End the support link of an own company.',
  area: 'platform',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH inv AS (
  SELECT i.id, i.period_start, public.platform_invoice_months(i.period_start, i.period_end) AS months,
         coalesce(sum(round(public.platform_payment_commissionable(p.id) * 100)) FILTER (WHERE p.kind = 'payment' AND p.cleared_on IS NOT NULL), 0) AS paid,
         coalesce(sum(round(public.platform_payment_commissionable(p.id) * 100)) FILTER (WHERE p.kind IN ('refund', 'chargeback')), 0) AS refunded,
         max(p.received_on) FILTER (WHERE p.kind IN ('refund', 'chargeback')) AS refunded_on
    FROM platform_invoices i JOIN platform_payments p ON p.invoice_id = i.id
   WHERE i.tenant_id = $1 AND i.kind = 'subscription'
   GROUP BY i.id
),
parts AS (
  SELECT inv.id AS invoice, inv.paid, inv.refunded, p.id AS payment, p.cleared_on, (inv.period_start + make_interval(months => k))::date AS m,
         round(public.platform_payment_commissionable(p.id) * 100) AS cents, k, inv.months
    FROM inv JOIN platform_payments p ON p.invoice_id = inv.id AND p.kind = 'payment' AND p.cleared_on IS NOT NULL
    CROSS JOIN LATERAL generate_series(0, inv.months - 1) AS k
),
due AS (
  SELECT x.*, l.id AS link, l.partner_id,
         coreguard.half_up_share(coreguard.half_up_share(x.cents, x.k + 1, x.months) - coreguard.half_up_share(x.cents, x.k, x.months),
                                 public.support_share_rate(l.id, x.payment, x.m), 10000) AS share
    FROM parts x
    JOIN support_links l ON l.tenant_id = $1 AND l.status IN ('active', 'ended') AND l.terms_id IS NOT NULL
                        AND (l.started_at AT TIME ZONE 'Asia/Colombo')::date <= x.m
                        AND (l.ended_at IS NULL OR (l.ended_at AT TIME ZONE 'Asia/Colombo')::date > x.m)
   WHERE x.m <= (now() AT TIME ZONE 'Asia/Colombo')::date
     AND x.m >= (SELECT support_share_from FROM partner_programme_settings WHERE id = 1)
),
entry AS (
  SELECT e.id, e.payment_id, e.support_link_id, e.partner_id, e.service_month, e.amount * 100 AS cents, p.invoice_id,
         coalesce((SELECT sum(c.amount) FROM partner_commission_entries c WHERE c.accrue_id = e.id AND c.kind = 'clawback'), 0) * 100 AS taken
    FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
   WHERE e.kind = 'accrue' AND e.programme = 'support' AND p.tenant_id = $1
)
SELECT 'missing' AS kind, d.payment::text || ':' || d.m::text AS ref, d.m::text AS at, (d.share / 100)::numeric(14, 2)::text AS diff
  FROM due d
 WHERE d.share > 0 AND d.refunded < d.paid AND greatest(d.m, d.cleared_on) < (now() AT TIME ZONE 'Asia/Colombo')::date - 1
   AND NOT EXISTS (SELECT 1 FROM entry e WHERE e.payment_id = d.payment AND e.service_month = d.m)
UNION ALL
SELECT 'wrong', e.id::text, e.service_month::text, ((e.cents - d.share) / 100)::numeric(14, 2)::text
  FROM entry e JOIN due d ON d.payment = e.payment_id AND d.m = e.service_month AND d.link = e.support_link_id AND d.partner_id = e.partner_id
 WHERE e.cents <> d.share
UNION ALL
SELECT 'outside', e.id::text, e.service_month::text, (e.cents / 100)::numeric(14, 2)::text
  FROM entry e
 WHERE NOT EXISTS (SELECT 1 FROM due d WHERE d.payment = e.payment_id AND d.m = e.service_month AND d.link = e.support_link_id AND d.partner_id = e.partner_id)
UNION ALL
SELECT 'clawback', x.invoice_id::text || ':' || x.service_month::text, x.service_month::text, ((x.taken - x.back) / 100)::numeric(14, 2)::text
  FROM (SELECT e.invoice_id, e.service_month, sum(e.taken) AS taken,
               CASE WHEN inv.paid <= 0 THEN 0 ELSE coreguard.half_up_share(sum(e.cents), least(inv.refunded, inv.paid), inv.paid) END AS back
          FROM entry e JOIN inv ON inv.id = e.invoice_id
         WHERE inv.refunded_on IS NULL OR inv.refunded_on < (now() AT TIME ZONE 'Asia/Colombo')::date - 1
         GROUP BY e.invoice_id, e.service_month, inv.paid, inv.refunded) x
 WHERE x.taken <> x.back
UNION ALL
SELECT 'own_company', l.id::text, NULL, NULL
  FROM support_links l WHERE l.tenant_id = $1 AND l.status = 'active' AND public.partner_owns_company(l.partner_id, $1)`,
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
