import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

const WORDS: Record<string, string> = {
  entry_differs: 'the entry of a payment does not clear the document and book the exchange difference as recorded',
  no_record: 'a payment cleared it without a foreign amount and rate',
  half_open: 'it is paid in one currency and still open in the other',
};

/** Payments of foreign currency documents agree with the books (migration 126, guard G34, docs/FOREIGN_CURRENCY_DESIGN.md 6). */
export const CG_A20 = defineCheck({
  id: 'CG-A20',
  revision: 1,
  title: 'Foreign currency payment does not agree with the books',
  explain: 'A payment of an invoice or bill in another currency cleared the wrong amount, or its exchange gain or loss is wrong.',
  remediation: 'Open the invoice or bill and compare its payment with the entry. Undo the payment and enter it again with its rate.',
  area: 'subledgers',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH fx_docs AS (
  SELECT d.* FROM business_documents d JOIN transactions t ON t.id = d.transaction_id AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL
   WHERE d.tenant_id = $1 AND d.currency <> 'LKR' AND d.fx_total IS NOT NULL AND d.voided_at IS NULL AND d.document_type IN ('sales_invoice', 'purchase', 'import_purchase')
), live AS (
  SELECT f.* FROM fx_settlements f JOIN transactions t ON t.id = f.payment_transaction_id AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL WHERE f.tenant_id = $1
), moved AS (
  SELECT l.id,
         COALESCE(SUM(CASE WHEN jl.side = 'credit' THEN jl.amount ELSE -jl.amount END) FILTER (WHERE a.control_role IN ('ar', 'ap')), 0) AS control,
         COALESCE(SUM(CASE WHEN jl.side = 'credit' THEN jl.amount ELSE -jl.amount END) FILTER (WHERE a.id = (SELECT gain_account_id FROM fx_settings WHERE tenant_id = $1)), 0) AS gain
    FROM live l LEFT JOIN journal_entries je ON je.transaction_id = l.payment_transaction_id AND je.voided_at IS NULL
    LEFT JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL LEFT JOIN accounts a ON a.id = jl.account_id
   WHERE l.kind = 'payment' GROUP BY l.id
)
SELECT 'entry_differs' AS rule, d.id, d.document_number, GREATEST(ABS(ABS(m.control) - l.carrying_amount), ABS(m.gain - l.difference)) AS amount
  FROM moved m JOIN live l ON l.id = m.id JOIN fx_docs d ON d.id = l.document_id
 WHERE m.control <> CASE WHEN d.document_type = 'sales_invoice' THEN l.carrying_amount ELSE -l.carrying_amount END OR m.gain <> l.difference
UNION ALL
SELECT 'no_record', d.id, d.document_number, SUM(sa.allocated_amount)
  FROM fx_docs d JOIN settlement_allocations sa ON sa.invoice_transaction_id = d.transaction_id AND sa.tenant_id = $1 AND sa.voided_at IS NULL AND sa.reverses_allocation_id IS NULL
 WHERE NOT EXISTS (SELECT 1 FROM settlement_allocations x WHERE x.reverses_allocation_id = sa.id AND x.voided_at IS NULL)
   AND NOT EXISTS (SELECT 1 FROM live l WHERE l.document_id = d.id AND l.payment_transaction_id = sa.payment_transaction_id AND l.carrying_amount = sa.allocated_amount)
 GROUP BY d.id, d.document_number
UNION ALL
SELECT 'half_open', d.id, d.document_number, d.balance_due
  FROM fx_docs d WHERE (d.balance_due = 0) <> (d.fx_total = COALESCE((SELECT SUM(l.fx_amount) FROM live l WHERE l.document_id = d.id), 0))`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), documentId: s(row.id) },
    differenceCents: centsOf(row.amount) ?? undefined,
    message: `${s(row.document_number)}: ${WORDS[s(row.rule)]} (${lkr(row.amount)}).`,
  }),
});
