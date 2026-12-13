import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

/**
 * A confirmed reconciliation case says "these bank lines are these BookOne entries". The bank lines must then add up to what
 * those entries moved on the session's bank account in the ledger (debits in, credits out). The workbench signed BookOne
 * entries from transactions.direction, which is not a bank movement for every kind of entry: a dishonoured cheque is an
 * invoice_bill row marked money_in against the bank, while its ledger credits the bank. Read from the ledger, a deposit can
 * never be confirmed against the cheque's return.
 */
export const CG_L15 = defineCheck({
  id: 'CG-L15',
  revision: 1,
  title: 'Confirmed bank match the ledger does not support',
  explain:
    'A reconciliation match is confirmed, but the bank lines in it do not add up to what its BookOne entries moved on that bank account in the ledger.',
  remediation: 'Open the reconciliation, undo the match, and match each bank line to the entry that moved the bank by the same amount.',
  area: 'ledger',
  severity: 'high',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `WITH cases AS (
  SELECT c.id, c.case_type, c.created_transaction_id, s.bank_account_id
    FROM bank_reconciliation_cases c
    JOIN bank_reconciliation_sessions s ON s.id = c.session_id AND s.voided_at IS NULL
   WHERE c.tenant_id = $1 AND c.state = 'confirmed' AND c.voided_at IS NULL
     AND c.case_type IN ('match_1_1', 'group_match', 'transfer', 'create_entry')
), bank AS (
  SELECT cb.case_id, SUM(l.amount) AS amount
    FROM bank_reconciliation_case_bank_lines cb
    JOIN bank_statement_lines l ON l.id = cb.bank_line_id
   WHERE cb.voided_at IS NULL AND cb.case_id IN (SELECT id FROM cases)
   GROUP BY cb.case_id
), txs AS (
  SELECT bt.case_id, bt.transaction_id
    FROM bank_reconciliation_case_book_transactions bt
   WHERE bt.voided_at IS NULL AND bt.case_id IN (SELECT id FROM cases)
  UNION
  SELECT id, created_transaction_id FROM cases WHERE created_transaction_id IS NOT NULL
), book AS (
  SELECT t.case_id,
         COALESCE(SUM(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END), 0) AS amount
    FROM txs t
    JOIN cases c ON c.id = t.case_id
    LEFT JOIN journal_entries je ON je.transaction_id = t.transaction_id AND je.voided_at IS NULL
    LEFT JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.account_id = c.bank_account_id AND jl.voided_at IS NULL
   GROUP BY t.case_id
)
SELECT c.id AS case_id, c.case_type, b.amount AS bank_amount, k.amount AS book_amount
  FROM cases c
  JOIN bank b ON b.case_id = c.id
  JOIN book k ON k.case_id = c.id
 WHERE abs(b.amount - k.amount) > 0.02`,
  subjectKey: (row) => s(row.case_id),
  toFinding: (row) => {
    const bank = centsOf(row.bank_amount);
    const book = centsOf(row.book_amount);
    return {
      subject: { caseId: s(row.case_id), caseType: s(row.case_type) },
      differenceCents: bank !== null && book !== null ? bank - book : undefined,
      message: `Reconciliation case ${s(row.case_id)} (${s(row.case_type)}): bank lines ${lkr(row.bank_amount)}, ledger movement on the bank ${lkr(row.book_amount)}.`,
    };
  },
});
