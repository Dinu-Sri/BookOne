import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * Fraud review holds payouts, and commission adjustments have two operators (migration 105; docs/PARTNER_PROGRAMME_DESIGN.md
 * 9.8, 9.12). Guard G26 part 4 refuses a payout line while a hold is open, the release of a fraud hold with open findings,
 * and an approval that does not match its ledger entry; this check finds what got past it or happened between the draft
 * and the payment: a line paid while a fraud finding that holds payouts was open; an open finding that holds payouts with
 * no open fraud hold; an approved adjustment whose ledger entry differs. Runs on the platform billing company.
 */
export const CG_R12 = defineCheck({
  id: 'CG-R12',
  revision: 2,
  title: 'Partner paid during fraud review, or an adjustment out of step',
  explain:
    'A partner payout was paid while a fraud finding held the partner, a fraud finding that holds payouts is open with no hold in force, or an approved commission adjustment differs from its ledger entry.',
  remediation:
    'Open Control Room → Partners → Fraud review. Decide the finding; if it is fraud, recover the payout with an adjustment approved by a second operator. An adjustment out of step is corrected with another approved adjustment.',
  area: 'platform',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH billing AS (SELECT 1 WHERE $1 = (SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1))
SELECT 'paid_while_held' AS kind, l.id::text AS ref, l.gross::numeric(14, 2)::text AS diff
  FROM partner_payout_lines l JOIN partner_payout_runs r ON r.id = l.run_id
 WHERE r.billing_tenant_id = $1 AND l.status IN ('paid', 'returned')
   AND EXISTS (SELECT 1 FROM partner_fraud_findings f
                WHERE f.partner_id = l.partner_id AND public.fraud_rule_holds(f.rule)
                  AND f.created_at < l.paid_at AND (f.decided_at IS NULL OR f.decided_at > l.paid_at))
UNION ALL
SELECT 'unheld', f.id::text, NULL
  FROM partner_fraud_findings f, billing
 WHERE f.status = 'open' AND public.fraud_rule_holds(f.rule)
   AND NOT EXISTS (SELECT 1 FROM partner_payout_holds hd WHERE hd.id = f.hold_id AND hd.released_at IS NULL)
UNION ALL
SELECT 'adjustment', a.id::text, (a.amount - coalesce(e.amount, 0))::numeric(14, 2)::text
  FROM partner_commission_adjustments a CROSS JOIN billing
  LEFT JOIN partner_commission_entries e ON e.id = a.entry_id
 WHERE a.status = 'approved'
   AND (e.id IS NULL OR e.kind <> 'adjust' OR e.partner_id <> a.partner_id OR e.amount <> a.amount OR e.programme <> a.programme
        OR e.created_by <> a.proposed_by OR e.approved_by IS DISTINCT FROM a.decided_by OR a.decided_by = a.proposed_by)`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    const kind = s(row.kind);
    const message =
      kind === 'paid_while_held'
        ? `A partner payout of ${lkr(row.diff)} was paid while a fraud finding held the partner's payouts.`
        : kind === 'unheld'
          ? "A fraud finding that holds the partner's payouts is open, but no fraud hold is in force."
          : `An approved commission adjustment differs from its ledger entry by ${lkr(row.diff)}, or was approved by its proposer.`;
    return { subject: { kind, ref: s(row.ref) }, differenceCents: centsOf(row.diff) ?? undefined, message };
  },
});
