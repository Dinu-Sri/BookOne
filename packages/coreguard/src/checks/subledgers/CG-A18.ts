import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

const WORDS: Record<string, string> = {
  entry_differs: 'The entry of this payout does not move the clearing account, the bank and the fee as the payout says',
  no_entry: 'This payout is posted, but its entry is missing or was removed',
  not_undone: 'This payout was undone, but its entry has no reversal',
  still_reversed: 'The entry of this payout was reversed, but the payout still says posted',
  line_differs: 'A line of this payout is not the amount its entry put in the clearing account',
};

/**
 * The payout register (migration 123, guard G23) agrees with the books (docs/ECOMMERCE_SETTLEMENT_DESIGN.md 7). The entry of a posted
 * payout credits the clearing account with payments less refunds and chargebacks, debits the bank with what it received and the fee
 * account with the fee; each line is what its own entry put in the clearing account. G23 stops wrong moves; this sees later changes.
 */
export const CG_A18 = defineCheck({
  id: 'CG-A18',
  revision: 1,
  title: 'Payout register does not agree with the books',
  explain: 'A payout of a payment gateway or courier does not match its entry, so the clearing account, the bank or the fee is wrong.',
  remediation: 'Open the payout in E-commerce → Payouts and compare it with its entry. Undo it and enter it again.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH b AS (
  SELECT b.*, c.clearing_account_id, b.charges_amount + b.cod_amount - b.refunds_amount - b.chargebacks_amount AS clearing
    FROM settlement_batches b JOIN settlement_channels c ON c.id = b.channel_id WHERE b.tenant_id = $1
), moved AS (
  SELECT b.id, b.reference, jl.account_id, SUM(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END) AS amount
    FROM b JOIN transactions t ON t.id = b.transaction_id AND t.tenant_id = $1 AND t.voided_at IS NULL
    JOIN journal_entries je ON je.transaction_id = t.id AND je.voided_at IS NULL
    JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL
   WHERE b.status = 'posted' GROUP BY b.id, b.reference, jl.account_id
), wanted AS (
  SELECT id, reference, clearing_account_id AS account_id, -clearing AS amount FROM b WHERE status = 'posted'
  UNION ALL SELECT id, reference, bank_account_id, net_amount FROM b WHERE status = 'posted'
), per_account AS (
  SELECT w.id, w.reference, w.amount - COALESCE((SELECT m.amount FROM moved m WHERE m.id = w.id AND m.account_id = w.account_id), 0) AS difference FROM wanted w
), charges AS (
  -- Everything else in the entry is the fee and its VAT.
  SELECT b.id, b.reference, b.fee_net + b.fee_vat - COALESCE((SELECT SUM(m.amount) FROM moved m WHERE m.id = b.id AND m.account_id NOT IN (b.clearing_account_id, b.bank_account_id)), 0) AS difference
    FROM b WHERE b.status = 'posted'
)
SELECT 'no_entry' AS rule, b.id, b.reference, NULL::numeric AS amount FROM b WHERE b.status = 'posted' AND NOT EXISTS (SELECT 1 FROM moved m WHERE m.id = b.id)
UNION ALL
SELECT 'entry_differs', x.id, x.reference, MAX(ABS(x.difference)) FROM (SELECT * FROM per_account UNION ALL SELECT * FROM charges) x
 WHERE x.difference <> 0 AND EXISTS (SELECT 1 FROM moved m WHERE m.id = x.id) GROUP BY x.id, x.reference
UNION ALL
SELECT 'not_undone', b.id, b.reference, NULL FROM b WHERE b.status = 'reversed'
   AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id = b.transaction_id AND t.reversed_by_transaction_id = b.reversal_transaction_id AND b.reversal_transaction_id IS NOT NULL)
UNION ALL
SELECT 'still_reversed', b.id, b.reference, NULL FROM b JOIN transactions t ON t.id = b.transaction_id WHERE b.status = 'posted' AND t.reversed_by_transaction_id IS NOT NULL
UNION ALL
SELECT 'line_differs', b.id, b.reference, l.amount - x.amount
  FROM b JOIN settlement_batch_lines l ON l.batch_id = b.id AND l.is_live
  CROSS JOIN LATERAL (SELECT COALESCE(SUM(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END), 0) * CASE WHEN l.kind IN ('charge', 'cod') THEN 1 ELSE -1 END AS amount
     FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL AND jl.account_id = b.clearing_account_id
     JOIN transactions t ON t.id = je.transaction_id AND t.voided_at IS NULL
    WHERE je.transaction_id = l.source_transaction_id AND je.voided_at IS NULL) x
 WHERE b.status = 'posted' AND l.amount <> x.amount`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), payoutId: s(row.id) },
    differenceCents: row.amount === null ? undefined : (centsOf(row.amount) ?? undefined),
    message: `Payout ${s(row.reference)}: ${WORDS[s(row.rule)]}${row.amount === null ? '' : ` (${lkr(row.amount)})`}.`,
  }),
});
