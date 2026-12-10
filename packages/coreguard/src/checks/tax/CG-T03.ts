import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';

const WORDS: Record<string, string> = {
  deduction_not_posted: 'The payment entry does not credit withholding tax payable with the tax kept',
  payment_does_not_add_up: 'The payment entry does not settle the full bill amount (money paid + tax kept)',
  remittance_does_not_match: 'The payment to the IRD does not take the tax it paid off withholding tax payable',
  tax_without_deduction: 'A supplier payment credits withholding tax payable but has no deduction in the register',
};

/**
 * The withholding tax register (migration 077, guard G16) agrees with the books (docs/WITHHOLDING_TAX_DESIGN.md, rule IT-06).
 * A reversed payment's deduction no longer counts; G16 stops changes to the register itself.
 */
export const CG_T03 = defineCheck({
  id: 'CG-T03',
  revision: 1,
  title: 'Withholding tax register does not agree with the books',
  explain:
    'Tax kept from a supplier payment is not in its entry, the entry does not settle the full bill, a payment to the IRD does not match the tax it paid, or a payment credits withholding tax without a deduction.',
  remediation: 'Open Purchase → Withholding tax and the payment. Undo the wrong payment and pay again; a wrong IRD payment is reversed and entered again.',
  area: 'tax',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
d AS (
  SELECT wd.* FROM withholding_deductions wd JOIN transactions t ON t.id = wd.payment_transaction_id
   WHERE wd.tenant_id = $1 AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL
),
wht_accounts AS (SELECT DISTINCT account_id FROM withholding_deductions WHERE tenant_id = $1)
SELECT 'deduction_not_posted' AS rule, d.id, d.amount - COALESCE((
    SELECT SUM(l.amount) FROM live_lines l WHERE l.transaction_id = d.payment_transaction_id AND l.account_id = d.account_id AND l.side = 'credit'), 0) AS amount
  FROM d
 WHERE d.amount <> COALESCE((
    SELECT SUM(l.amount) FROM live_lines l WHERE l.transaction_id = d.payment_transaction_id AND l.account_id = d.account_id AND l.side = 'credit'), 0)
UNION ALL
SELECT 'payment_does_not_add_up', d.id, d.gross_amount - COALESCE((
    SELECT SUM(l.amount) FROM live_lines l WHERE l.transaction_id = d.payment_transaction_id AND l.side = 'debit'), 0)
  FROM d
 WHERE d.gross_amount <> COALESCE((
    SELECT SUM(l.amount) FROM live_lines l WHERE l.transaction_id = d.payment_transaction_id AND l.side = 'debit'), 0)
UNION ALL
SELECT 'remittance_does_not_match', r.tx, r.paid - COALESCE((
    SELECT SUM(l.amount) FROM live_lines l WHERE l.transaction_id = r.tx AND l.account_id = r.account_id AND l.side = 'debit'), 0)
  FROM (SELECT remittance_transaction_id AS tx, account_id, SUM(amount) AS paid FROM withholding_deductions
         WHERE tenant_id = $1 AND remittance_transaction_id IS NOT NULL GROUP BY 1, 2) r
 WHERE r.paid <> COALESCE((
    SELECT SUM(l.amount) FROM live_lines l WHERE l.transaction_id = r.tx AND l.account_id = r.account_id AND l.side = 'debit'), 0)
UNION ALL
SELECT 'tax_without_deduction', t.id, NULL
  FROM transactions t
 WHERE t.tenant_id = $1 AND t.voided_at IS NULL AND t.reverses_transaction_id IS NULL
   AND EXISTS (SELECT 1 FROM live_lines l WHERE l.transaction_id = t.id AND l.side = 'credit' AND l.account_id IN (SELECT account_id FROM wht_accounts))
   AND EXISTS (SELECT 1 FROM live_lines l JOIN accounts a ON a.id = l.account_id
                WHERE l.transaction_id = t.id AND l.side = 'debit' AND a.control_role = 'ap')
   AND NOT EXISTS (SELECT 1 FROM withholding_deductions wd WHERE wd.tenant_id = $1 AND wd.payment_transaction_id = t.id)`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), id: s(row.id) },
    differenceCents: row.amount === null ? undefined : (centsOf(row.amount) ?? undefined),
    message: `${WORDS[s(row.rule)]}${row.amount === null ? '' : `: ${lkr(row.amount)}`}.`,
  }),
});
