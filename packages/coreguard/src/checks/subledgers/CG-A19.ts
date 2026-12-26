import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * Money that waits too long with a payment gateway or courier (docs/ECOMMERCE_SETTLEMENT_DESIGN.md 7): an amount on a channel's clearing
 * account, from the channel's first day, that no payout settles after the days the company set for that channel. A warning: nothing is
 * wrong in the books, but the money may never have been paid out. One finding for each channel.
 */
export const CG_A19 = defineCheck({
  id: 'CG-A19',
  revision: 1,
  title: 'A payment gateway or courier owes money for too long',
  explain: 'Paid orders wait in the clearing account longer than this channel usually takes to pay out. The payout may be missing in BookOne, or was never sent.',
  remediation: 'Open E-commerce → Payouts, enter the missing payout, or ask the gateway or courier about these orders.',
  area: 'subledgers',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT c.id, c.name, COUNT(*)::int AS items, SUM(x.amount) AS amount, MIN(x.date) AS oldest
  FROM settlement_channels c
  JOIN LATERAL (
    SELECT t.id, t.date, SUM(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END) AS amount
      FROM transactions t
      JOIN journal_entries je ON je.transaction_id = t.id AND je.voided_at IS NULL
      JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL AND jl.account_id = c.clearing_account_id
     WHERE t.tenant_id = $1 AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL AND t.reverses_transaction_id IS NULL AND t.date >= c.starts_on
       AND t.date::date < ((now() AT TIME ZONE 'Asia/Colombo')::date - c.overdue_days)
       AND NOT EXISTS (SELECT 1 FROM settlement_batches b WHERE b.tenant_id = $1 AND b.transaction_id = t.id)
       AND NOT EXISTS (SELECT 1 FROM settlement_batch_lines l JOIN settlement_batches b ON b.id = l.batch_id WHERE l.source_transaction_id = t.id AND l.is_live AND b.status = 'posted')
     GROUP BY t.id, t.date HAVING SUM(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END) > 0
  ) x ON true
 WHERE c.tenant_id = $1 AND c.is_active
 GROUP BY c.id, c.name`,
  subjectKey: (row) => s(row.id),
  toFinding: (row) => ({
    subject: { channelId: s(row.id) },
    differenceCents: centsOf(row.amount) ?? undefined,
    message: `${s(row.name)} has not paid out ${lkr(row.amount)} of ${s(row.items)} ${Number(row.items) === 1 ? 'order' : 'orders'}, the oldest from ${s(row.oldest)}.`,
  }),
});
