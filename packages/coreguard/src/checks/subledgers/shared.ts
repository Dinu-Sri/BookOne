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
${unappliedCte(role)},
docs AS (
  SELECT COALESCE(SUM(CASE WHEN bd.document_type = ANY(${sqlTextArray(owed)}) THEN bd.balance_due
                           WHEN bd.document_type = ANY(${sqlTextArray(credit)}) THEN -bd.balance_due
                           ELSE 0 END), 0) - (SELECT COALESCE(SUM(u.v), 0) FROM unapplied u) AS v
    FROM business_documents bd
   WHERE ${POSTED_DOC}
)${unlinkedCte}
SELECT 'control_vs_documents' AS kind, gl.v AS gl, docs.v AS documents, gl.v - docs.v AS difference
  FROM gl, docs
 WHERE gl.v <> docs.v${unlinked}`;
}

/** An allocation row in the sums: a reversing row takes its amount back. */
export const ALLOCATED = `CASE WHEN sa.reverses_allocation_id IS NULL THEN sa.allocated_amount ELSE -sa.allocated_amount END`;

/** What an entry put on the AR and AP control accounts, per transaction; a receipt and a supplier payment are both positive, and so is a refund. */
export const CONTROL_PER_TX_CTE = `control_per_tx AS (
  SELECT ll.transaction_id, abs(SUM(CASE ll.side WHEN 'debit' THEN ll.amount ELSE -ll.amount END)) AS v
    FROM live_lines ll
    JOIN accounts a ON a.id = ll.account_id
   WHERE a.control_role IN ('ar','ap')
   GROUP BY ll.transaction_id
)`;

/**
 * The part of a receipt or payment that is not allocated yet (BR-1: the rest can be allocated later, without a journal).
 * It is already on the control account, and on no document. Only payments with allocations written since guard G11.
 */
export const unappliedCte = (role: 'ar' | 'ap') => `unapplied AS (
  SELECT c.party_id,
         -- A fully allocated payment has no open part, even when it sits on the wrong party (CG-A08 must see that).
         GREATEST(LEAST(c.v - COALESCE(d.v, 0), SUM(c.v) OVER (PARTITION BY c.transaction_id) - COALESCE(
           (SELECT SUM(${ALLOCATED}) FROM settlement_allocations sa
             WHERE sa.tenant_id = $1 AND sa.voided_at IS NULL AND sa.payment_transaction_id = c.transaction_id), 0)), 0) AS v
    FROM (SELECT ll.transaction_id, COALESCE(p.merged_into_id, p.id) AS party_id,
                 SUM(CASE WHEN ll.side = '${role === 'ar' ? 'credit' : 'debit'}' THEN ll.amount ELSE -ll.amount END) AS v
            FROM live_lines ll
            JOIN accounts a ON a.id = ll.account_id
            JOIN parties p ON p.id = ll.party_id
            JOIN transactions t ON t.id = ll.transaction_id
           WHERE a.control_role = '${role}' AND t.reversed_by_transaction_id IS NULL AND t.reverses_transaction_id IS NULL
             AND EXISTS (SELECT 1 FROM settlement_allocations k WHERE k.tenant_id = $1 AND k.payment_transaction_id = t.id AND k.operation_key IS NOT NULL)
             AND NOT EXISTS (SELECT 1 FROM business_documents bd WHERE bd.tenant_id = $1 AND bd.transaction_id = t.id)
           GROUP BY ll.transaction_id, COALESCE(p.merged_into_id, p.id)) c
    LEFT JOIN (SELECT sa.payment_transaction_id, COALESCE(p.merged_into_id, p.id) AS party_id, SUM(${ALLOCATED}) AS v
            FROM settlement_allocations sa
            JOIN parties p ON p.id = sa.debtor_party_id
           WHERE sa.tenant_id = $1 AND sa.voided_at IS NULL
           GROUP BY sa.payment_transaction_id, COALESCE(p.merged_into_id, p.id)) d
      ON d.payment_transaction_id = c.transaction_id AND d.party_id = c.party_id
   WHERE c.v > 0
)`;

/** A merged duplicate counts as the party it was merged into. */
export const LIVE_PARTY = (column: string) => `(SELECT COALESCE(lp.merged_into_id, lp.id) FROM parties lp WHERE lp.id = ${column})`;
