/** Helpers shared by the subledgers checks. */
import { LIVE_LINES_CTE } from '../../sql/live';
import { AP_BILL_TYPES, AP_CREDIT_TYPES, AR_CREDIT_TYPES, AR_INVOICE_TYPES, NON_POSTED_STATUSES, sqlTextArray } from '../../constants';

export const POSTED_DOC = `bd.tenant_id = $1 AND bd.voided_at IS NULL AND bd.posted_at IS NOT NULL
   AND lower(bd.status) <> ALL(${sqlTextArray(NON_POSTED_STATUSES)})`;

/**
 * Control account (by control_role, never by code) against the open balances of posted documents.
 * `balance_due` of a credit note is credit not yet applied, so it reduces the control balance.
 */
export function controlSql(role: 'ar' | 'ap'): string {
  const debitPositive = role === 'ar';
  const sign = debitPositive
    ? `CASE ll.side WHEN 'debit' THEN ll.amount WHEN 'credit' THEN -ll.amount ELSE 0 END`
    : `CASE ll.side WHEN 'credit' THEN ll.amount WHEN 'debit' THEN -ll.amount ELSE 0 END`;
  const owed = role === 'ar' ? AR_INVOICE_TYPES : AP_BILL_TYPES;
  const credit = role === 'ar' ? AR_CREDIT_TYPES : AP_CREDIT_TYPES;
  const unlinked =
    role === 'ar'
      ? `
UNION ALL
SELECT 'ar_without_document', u.v, NULL, u.v FROM unlinked u WHERE u.v <> 0`
      : '';
  const unlinkedCte =
    role === 'ar'
      ? `,
unlinked AS (
  SELECT COALESCE(SUM(${sign}), 0) AS v
    FROM live_lines ll
    JOIN accounts a ON a.id = ll.account_id
    JOIN transactions t ON t.id = ll.transaction_id
   WHERE a.control_role = 'ar'
     -- A reversal belongs to the document of the transaction it reverses.
     AND NOT EXISTS (SELECT 1 FROM business_documents bd
                      WHERE bd.tenant_id = $1 AND bd.transaction_id IN (t.id, t.reverses_transaction_id))
     AND NOT EXISTS (SELECT 1 FROM settlement_allocations sa
                      WHERE sa.tenant_id = $1 AND sa.voided_at IS NULL
                        AND (sa.payment_transaction_id IN (t.id, t.reverses_transaction_id)
                          OR sa.invoice_transaction_id IN (t.id, t.reverses_transaction_id)))
)`
      : '';
  return `WITH ${LIVE_LINES_CTE},
gl AS (
  SELECT COALESCE(SUM(${sign}), 0) AS v
    FROM live_lines ll
    JOIN accounts a ON a.id = ll.account_id
   WHERE a.control_role = '${role}'
),
docs AS (
  SELECT COALESCE(SUM(CASE WHEN bd.document_type = ANY(${sqlTextArray(owed)}) THEN bd.balance_due
                           WHEN bd.document_type = ANY(${sqlTextArray(credit)}) THEN -bd.balance_due
                           ELSE 0 END), 0) AS v
    FROM business_documents bd
   WHERE ${POSTED_DOC}
)${unlinkedCte}
SELECT 'control_vs_documents' AS kind, gl.v AS gl, docs.v AS documents, gl.v - docs.v AS difference
  FROM gl, docs
 WHERE gl.v <> docs.v${unlinked}`;
}

