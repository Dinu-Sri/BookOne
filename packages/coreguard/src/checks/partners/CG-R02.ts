import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * A refund or chargeback of a BookOne invoice that earned commission takes that commission back (migration 103;
 * docs/PARTNER_PROGRAMME_DESIGN.md 9.4, 9.7). The clawback due for each refund is its commissionable share at the
 * accrual's rate, never more than is left of what the invoice earned after earlier refunds. This check finds a refund,
 * more than a day old, whose clawbacks differ from that.
 */
export const CG_R02 = defineCheck({
  id: 'CG-R02',
  revision: 2,
  title: 'Refund or chargeback with no matching clawback',
  explain:
    'A BookOne invoice that earned a referrer commission was refunded or charged back, and the commission taken back is not what the refund calls for.',
  remediation:
    'Check the commission job ran (Control Room → Partners). A missing clawback is written by the next run; a wrong one is corrected with an adjustment approved by a second operator.',
  area: 'platform',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH earned AS (
  SELECT p.invoice_id, max(e.rate_bp) AS rate_bp, sum(e.amount) * 100 AS cents
    FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
   WHERE e.kind = 'accrue' AND e.programme = 'referral' AND p.tenant_id = $1
   GROUP BY p.invoice_id
),
back AS (
  SELECT r.id, r.invoice_id, r.received_on, en.cents AS earned,
         coreguard.half_up_share(round(public.platform_payment_commissionable(r.id) * 100), en.rate_bp, 10000) AS raw
    FROM platform_payments r JOIN earned en ON en.invoice_id = r.invoice_id
   WHERE r.tenant_id = $1 AND r.kind IN ('refund', 'chargeback')
),
due AS (
  SELECT b.*, greatest(0, least(b.raw, b.earned - coalesce(sum(b.raw) OVER (PARTITION BY b.invoice_id ORDER BY b.received_on, b.id
                                                                            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0))) AS cents
    FROM back b
)
SELECT d.id::text AS ref, to_char(d.received_on, 'YYYY-MM-DD') AS at,
       ((coalesce((SELECT sum(c.amount) FROM partner_commission_entries c WHERE c.kind = 'clawback' AND c.programme = 'referral' AND c.payment_id = d.id), 0) * 100 - d.cents) / 100)::numeric(14, 2)::text AS diff
  FROM due d
 WHERE d.received_on < (now() AT TIME ZONE 'Asia/Colombo')::date - 1
   AND coalesce((SELECT sum(c.amount) FROM partner_commission_entries c WHERE c.kind = 'clawback' AND c.programme = 'referral' AND c.payment_id = d.id), 0) * 100 <> d.cents`,
  subjectKey: (row) => s(row.ref),
  toFinding: (row) => ({
    subject: { refund: s(row.ref) },
    differenceCents: centsOf(row.diff) ?? undefined,
    message: `The commission taken back for the refund of ${s(row.at)} differs from what it calls for by ${lkr(row.diff)} (taken back less due).`,
  }),
});
