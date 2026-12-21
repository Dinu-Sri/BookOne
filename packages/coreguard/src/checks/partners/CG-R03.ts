import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * A partner is never paid more than it has earned and had released (migration 104; docs/PARTNER_PROGRAMME_DESIGN.md
 * 9.4, 9.7). Guard G26 part 4 refuses a payout line above the payable balance when it is added and when the run is
 * approved; this check judges every payout against the balance just before it was written, so one that got past the
 * guard (the maintenance path) is found. It also finds a partner whose balance has been below zero for more than 180 days
 * (a clawback after the money was paid that later commission never made good): the design asks for a warning there, but
 * a check has one severity, so it is reported here at high with its own kind. Runs on the platform billing company.
 */
export const CG_R03 = defineCheck({
  id: 'CG-R03',
  revision: 1,
  title: 'Partner paid beyond its balance, or below zero for 180 days',
  explain:
    "A payout to a partner was more than the partner's payable balance at the time (commission released, less clawbacks and earlier payouts), or a partner's balance has been below zero for more than 180 days.",
  remediation:
    "Open the partner in Control Room → Partners → Payouts. For an overpayment, find how the run was approved and recover it with an adjustment approved by a second operator. For a balance long below zero, ask the partner to repay it or write it off with an approved adjustment.",
  area: 'platform',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH partners AS (SELECT partner_id FROM partner_billing_parties WHERE billing_tenant_id = $1),
pay AS (
  SELECT e.id, e.amount, public.partner_payable_balance_at(e.partner_id, e.created_at) AS before
    FROM partner_commission_entries e JOIN partners p ON p.partner_id = e.partner_id
   WHERE e.kind = 'payout'
)
SELECT 'beyond_balance' AS kind, pay.id::text AS ref, (pay.amount - pay.before)::numeric(14, 2)::text AS diff
  FROM pay WHERE pay.amount > pay.before
UNION ALL
SELECT 'negative_aged', p.partner_id::text, public.partner_payable_balance(p.partner_id)::text
  FROM partners p
 WHERE public.partner_payable_balance(p.partner_id) < 0
   AND public.partner_payable_balance_at(p.partner_id, now() - interval '180 days') < 0`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    const kind = s(row.kind);
    const message =
      kind === 'beyond_balance'
        ? `A payout was ${lkr(row.diff)} more than the partner's payable balance at the time.`
        : `The partner's balance has been below zero for more than 180 days (${lkr(row.diff)} now).`;
    return { subject: { kind, ref: s(row.ref) }, differenceCents: centsOf(row.diff) ?? undefined, message };
  },
});
