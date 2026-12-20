import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * Every cleared payment of an attributed company earns its commission once, at the attribution's locked rate (migration
 * 103; docs/PARTNER_PROGRAMME_DESIGN.md 9.4, 6.2). Guard G26 part 2 refuses a wrong accrual; this check finds a payment
 * the commission job missed (more than a day after it cleared), an accrual of the wrong amount (written on the
 * maintenance path), and an accrual for a payment that cleared while the attribution was not in force.
 */
export const CG_R01 = defineCheck({
  id: 'CG-R01',
  revision: 1,
  title: 'Commission missing, wrong, or outside the attribution',
  explain:
    'A cleared payment of a company that joined through a referrer has no commission, a commission of the wrong amount, or a commission for a payment made before the attribution started or after it ended.',
  remediation:
    'Check the commission job ran (Control Room → Partners). A missing commission is written by the next run; a wrong or misplaced one is corrected with an adjustment approved by a second operator.',
  area: 'platform',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH att AS (
  SELECT a.id, a.rate_bp, (a.started_at AT TIME ZONE 'Asia/Colombo')::date AS from_d,
         CASE WHEN a.ended_at IS NULL THEN 'infinity'::date ELSE (a.ended_at AT TIME ZONE 'Asia/Colombo')::date END AS to_d
    FROM referral_attributions a
   WHERE a.tenant_id = $1 AND a.status IN ('active', 'ended')
),
due AS (
  SELECT a.id AS att, p.id AS payment, p.cleared_on,
         coreguard.half_up_share(round(public.platform_payment_commissionable(p.id) * 100), a.rate_bp, 10000) AS cents
    FROM att a JOIN platform_payments p ON p.tenant_id = $1 AND p.kind = 'payment' AND p.cleared_on IS NOT NULL
                                       AND p.cleared_on >= a.from_d AND p.cleared_on < a.to_d
)
SELECT 'missing' AS kind, d.payment::text AS ref, to_char(d.cleared_on, 'YYYY-MM-DD') AS at, (d.cents / 100)::numeric(14, 2)::text AS diff
  FROM due d
 WHERE d.cents > 0 AND d.cleared_on < (now() AT TIME ZONE 'Asia/Colombo')::date - 1
   AND NOT EXISTS (SELECT 1 FROM partner_commission_entries e WHERE e.kind = 'accrue' AND e.attribution_id = d.att AND e.payment_id = d.payment)
UNION ALL
SELECT 'wrong', e.id::text, to_char(d.cleared_on, 'YYYY-MM-DD'), ((e.amount * 100 - d.cents) / 100)::numeric(14, 2)::text
  FROM partner_commission_entries e JOIN due d ON d.att = e.attribution_id AND d.payment = e.payment_id
 WHERE e.kind = 'accrue' AND e.amount * 100 <> d.cents
UNION ALL
SELECT 'outside', e.id::text, to_char(p.cleared_on, 'YYYY-MM-DD'), e.amount::text
  FROM partner_commission_entries e
  JOIN referral_attributions a ON a.id = e.attribution_id
  LEFT JOIN platform_payments p ON p.id = e.payment_id
 WHERE a.tenant_id = $1 AND e.kind = 'accrue'
   AND NOT EXISTS (SELECT 1 FROM due d WHERE d.att = e.attribution_id AND d.payment = e.payment_id)`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    const kind = s(row.kind);
    const message =
      kind === 'missing'
        ? `A payment that cleared on ${s(row.at)} has no commission (${lkr(row.diff)} due).`
        : kind === 'wrong'
          ? `The commission on the payment that cleared on ${s(row.at)} differs from the rate by ${lkr(row.diff)}.`
          : `A commission of ${lkr(row.diff)} is for a payment that cleared on ${s(row.at) || 'an unknown day'}, when the attribution was not in force.`;
    return { subject: { kind, ref: s(row.ref) }, differenceCents: centsOf(row.diff) ?? undefined, message };
  },
});
