/** Helpers shared by the tax checks. */
import { NON_POSTED_STATUSES, sqlTextArray } from '../../constants';
import { LIVE_LINES_CTE } from '../../sql/live';

/**
 * One VAT control account per month against the tax on the posted documents of that month (by the date of their entry; the
 * reversal of a document's entry takes the tax back in its own month). VAT received with a customer advance counts in the month it is
 * received and is taken back in the month the advance is used (revision 2). Allowed besides: opening balances, entries between the two
 * VAT accounts, and entries that pay the tax authority or receive money from it. Input VAT that could not be claimed (an apportioned
 * purchase, migration 083) is part of the cost, so the document side of CG-T02 is its tax less the blocked VAT (CG-T02 revision 2).
 * VAT on the fee of a gateway or courier payout has its tax invoice number on the payout (migration 123, CG-T02 revision 3).
 */
export function vatSql(role: 'vat_output' | 'vat_input', plus: readonly string[], minus: readonly string[]): string {
  const advances =
    role === 'vat_output'
      ? `
  UNION ALL
  SELECT pa.source_transaction_id, left(je.entry_date, 7), pa.vat_amount
    FROM party_advances pa JOIN journal_entries je ON je.transaction_id = pa.source_transaction_id AND je.voided_at IS NULL
   WHERE pa.tenant_id = $1 AND pa.voided_at IS NULL AND pa.kind = 'customer' AND pa.vat_amount <> 0
  UNION ALL
  SELECT aa.transaction_id, left(je.entry_date, 7), -aa.vat_amount
    FROM party_advance_allocations aa JOIN party_advances pa ON pa.id = aa.advance_id AND pa.kind = 'customer'
    JOIN journal_entries je ON je.transaction_id = aa.transaction_id AND je.voided_at IS NULL
   WHERE aa.tenant_id = $1 AND aa.voided_at IS NULL AND aa.vat_amount <> 0`
      : `
  UNION ALL
  SELECT je.transaction_id, left(je.entry_date, 7), CASE WHEN je.transaction_id = sb.transaction_id THEN sb.fee_vat ELSE -sb.fee_vat END
    FROM settlement_batches sb
    JOIN transactions t ON t.tenant_id = $1 AND t.voided_at IS NULL AND (t.id = sb.transaction_id OR t.reverses_transaction_id = sb.transaction_id)
    JOIN journal_entries je ON je.transaction_id = t.id AND je.voided_at IS NULL
   WHERE sb.tenant_id = $1 AND sb.status IN ('posted', 'reversed') AND sb.fee_vat <> 0`;
  const [up, down] = role === 'vat_output' ? ['credit', 'debit'] : ['debit', 'credit'];
  const docTax = role === 'vat_input' ? '(bd.tax_total - COALESCE(iva.blocked, 0))' : 'bd.tax_total';
  const blockedJoin =
    role === 'vat_input' ? `
    LEFT JOIN input_vat_apportionments iva ON iva.tenant_id = $1 AND iva.document_id = bd.id AND iva.transaction_id = bd.transaction_id` : '';
  return `WITH ${LIVE_LINES_CTE},
tax_lines AS (
  SELECT ll.transaction_id, left(ll.entry_date, 7) AS month, CASE ll.side WHEN '${up}' THEN ll.amount WHEN '${down}' THEN -ll.amount ELSE 0 END AS v
    FROM live_lines ll JOIN accounts a ON a.id = ll.account_id WHERE a.control_role = '${role}'
),
doc_entries AS (
  SELECT je.transaction_id, left(je.entry_date, 7) AS month,
         CASE WHEN bd.document_type = ANY(${sqlTextArray(plus)}) THEN ${docTax} ELSE -${docTax} END
           * CASE WHEN je.transaction_id = bd.transaction_id THEN 1 ELSE -1 END AS v
    FROM business_documents bd
    JOIN transactions t ON t.tenant_id = $1 AND t.voided_at IS NULL AND (t.id = bd.transaction_id OR t.reverses_transaction_id = bd.transaction_id)
    JOIN journal_entries je ON je.transaction_id = t.id AND je.voided_at IS NULL${blockedJoin}
   WHERE bd.tenant_id = $1 AND bd.posted_at IS NOT NULL AND lower(bd.status) <> ALL(${sqlTextArray(NON_POSTED_STATUSES.filter((x) => x !== 'void'))})
     AND bd.document_type = ANY(${sqlTextArray([...plus, ...minus])})${advances}
),
allowed AS (
  SELECT x.month, x.v FROM tax_lines x
   WHERE NOT EXISTS (SELECT 1 FROM doc_entries d WHERE d.transaction_id = x.transaction_id)
     AND (EXISTS (SELECT 1 FROM opening_balance_runs r WHERE r.tenant_id = $1 AND r.source_transaction_id = x.transaction_id)
       OR NOT EXISTS (SELECT 1 FROM live_lines o JOIN accounts a ON a.id = o.account_id
                       WHERE o.transaction_id = x.transaction_id AND COALESCE(a.control_role, '') NOT IN ('vat_output','vat_input','cash','bank','card_clearing')))
),
both_sides AS (
  SELECT month, v AS gl, 0::numeric AS docs FROM tax_lines
  UNION ALL SELECT month, -v, 0 FROM allowed
  UNION ALL SELECT month, 0, v FROM doc_entries
)
SELECT month, SUM(gl) AS gl, SUM(docs) AS documents, SUM(gl) - SUM(docs) AS difference
  FROM both_sides GROUP BY month HAVING SUM(gl) <> SUM(docs)`;
}
