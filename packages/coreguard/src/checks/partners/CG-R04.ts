import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * What the partner programme pays and books in the platform billing company agrees with the commission ledger
 * (migration 104; docs/PARTNER_PROGRAMME_DESIGN.md 9.5-9.7, 13.1). Guard G26 part 4 refuses a paid line without its
 * supplier payments and a booking that is not the month's net commission; this check finds what got past it or changed
 * later: a paid line whose supplier payments do not add up, are missing or voided, or were reversed without the line
 * being recorded as returned; withholding that differs from the withholding register or the partner's supplier
 * settings (rate, monthly threshold); a booking that differs from the month's ledger rows or whose bill was voided; and,
 * in the platform billing company, an ended month with commission that was never booked (five days' grace).
 */
export const CG_R04 = defineCheck({
  id: 'CG-R04',
  revision: 2,
  title: 'Partner payout or commission booking out of step with the books',
  explain:
    "A paid partner payout has no matching supplier payments in the platform billing company, keeps withholding tax that differs from the register or the partner's supplier settings, or a month's commission booking differs from the commission ledger (or was never made).",
  remediation:
    "Open Control Room → Partners → Payouts and the platform billing company's supplier payments. A payment reversed outside the payout screen is recorded there as a returned transfer; wrong withholding is corrected in Tax → Withholding tax; a booking that differs is corrected by the next month's booking, approved as an adjustment. Run the monthly booking if a month is missing.",
  area: 'platform',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH lines AS (
  SELECT l.* FROM partner_payout_lines l JOIN partner_payout_runs r ON r.id = l.run_id
   WHERE r.billing_tenant_id = $1 AND l.status IN ('paid', 'returned')
),
lp AS (
  SELECT p.*, l.party_id, l.status AS line_status, t.id AS tx, t.voided_at, t.tenant_id AS tx_tenant,
         EXISTS (SELECT 1 FROM transactions x WHERE x.reverses_transaction_id = p.payment_transaction_id AND x.voided_at IS NULL) AS reversed
    FROM partner_payout_line_payments p JOIN lines l ON l.id = p.line_id
    LEFT JOIN transactions t ON t.id = p.payment_transaction_id
),
month_gross AS (
  SELECT lp.party_id, date_trunc('month', lp.created_at AT TIME ZONE 'Asia/Colombo') AS m, sum(lp.gross) AS g
    FROM lp GROUP BY 1, 2
),
months AS (
  SELECT DISTINCT e.partner_id, e.programme, date_trunc('month', e.created_at AT TIME ZONE 'Asia/Colombo')::date AS m
    FROM partner_commission_entries e
   WHERE e.kind IN ('accrue', 'clawback', 'adjust')
     AND $1 = (SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1)
)
SELECT 'unpaid' AS kind, l.id::text AS ref, (l.gross - coalesce(sum(lp.gross) FILTER (WHERE lp.tx IS NOT NULL AND lp.voided_at IS NULL AND lp.tx_tenant = $1), 0))::numeric(14, 2)::text AS diff
  FROM lines l LEFT JOIN lp ON lp.line_id = l.id
 GROUP BY l.id, l.gross, l.withholding
HAVING l.gross <> coalesce(sum(lp.gross) FILTER (WHERE lp.tx IS NOT NULL AND lp.voided_at IS NULL AND lp.tx_tenant = $1), 0)
    OR l.withholding <> coalesce(sum(lp.withholding) FILTER (WHERE lp.tx IS NOT NULL AND lp.voided_at IS NULL AND lp.tx_tenant = $1), 0)
UNION ALL
SELECT 'reversed', lp.line_id::text, lp.gross::text FROM lp WHERE lp.line_status = 'paid' AND lp.reversed
UNION ALL
SELECT 'withholding', lp.id::text, nullif(lp.withholding - coalesce(wd.amount, 0), 0)::numeric(14, 2)::text
  FROM lp
  JOIN parties pt ON pt.id = lp.party_id
  LEFT JOIN withholding_deductions wd ON wd.payment_transaction_id = lp.payment_transaction_id
  LEFT JOIN month_gross mg ON mg.party_id = lp.party_id AND mg.m = date_trunc('month', lp.created_at AT TIME ZONE 'Asia/Colombo')
 WHERE lp.withholding <> coalesce(wd.amount, 0)
    OR (wd.id IS NOT NULL AND wd.rate_bp IS DISTINCT FROM pt.wht_rate_bp)
    OR (pt.wht_rate_bp IS NULL AND lp.withholding > 0)
    OR (pt.wht_rate_bp IS NOT NULL AND lp.withholding = 0 AND mg.g > pt.wht_threshold)
UNION ALL
SELECT 'booking', bk.id::text, (bk.amount - abs(public.partner_month_commission(bk.partner_id, bk.month, bk.programme)))::numeric(14, 2)::text
  FROM partner_commission_bookings bk
  LEFT JOIN business_documents d ON d.id = bk.document_id
 WHERE bk.billing_tenant_id = $1
   AND (bk.amount <> abs(public.partner_month_commission(bk.partner_id, bk.month, bk.programme))
        OR bk.kind <> CASE WHEN public.partner_month_commission(bk.partner_id, bk.month, bk.programme) > 0 THEN 'bill' ELSE 'debit_note' END
        OR d.id IS NULL OR d.voided_at IS NOT NULL OR d.posted_at IS NULL OR d.total <> bk.amount)
UNION ALL
SELECT 'unbooked', m.partner_id::text || ':' || to_char(m.m, 'YYYY-MM') || CASE WHEN m.programme = 'support' THEN ':support' ELSE '' END, public.partner_month_commission(m.partner_id, m.m, m.programme)::numeric(14, 2)::text
  FROM months m
 WHERE (m.m + interval '1 month' + interval '5 days')::date <= (now() AT TIME ZONE 'Asia/Colombo')::date
   AND public.partner_month_commission(m.partner_id, m.m, m.programme) <> 0
   AND NOT EXISTS (SELECT 1 FROM partner_commission_bookings bk WHERE bk.partner_id = m.partner_id AND bk.month = m.m AND bk.programme = m.programme)`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    const kind = s(row.kind);
    const message =
      kind === 'unpaid'
        ? `A paid partner payout line is ${lkr(row.diff)} short of matching supplier payments in the billing company (or its withholding differs).`
        : kind === 'reversed'
          ? `The supplier payment of a paid partner payout (${lkr(row.diff)}) was reversed, but the payout is not recorded as returned.`
          : kind === 'withholding'
            ? row.diff == null
              ? "Withholding tax on a partner payout differs from the partner's supplier settings (rate or monthly threshold)."
              : `Withholding tax on a partner payout differs from the withholding register by ${lkr(row.diff)}.`
            : kind === 'booking'
              ? `A month's partner commission booking differs from the commission ledger by ${lkr(row.diff)}, or its bill was voided.`
              : `A partner's commission for ${s(row.ref).split(':')[1] ?? 'a month'} (${lkr(row.diff)}) was never booked.`;
    return { subject: { kind, ref: s(row.ref) }, differenceCents: centsOf(row.diff) ?? undefined, message };
  },
});
