import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { AP_BILL_TYPES, AP_CREDIT_TYPES, NON_POSTED_STATUSES, sqlTextArray } from '../../constants';

const PURCHASE_TYPES = [...AP_BILL_TYPES, 'cash_purchase', ...AP_CREDIT_TYPES];

/**
 * Input VAT apportionment (migration 083; docs/INPUT_VAT_APPORTIONMENT_DESIGN.md section 7). A posted purchase whose VAT is for
 * exempt or shared use carries one apportionment row, and its entry claims on the input VAT account exactly what the row says:
 * a bill or cash purchase debits the claimable VAT, a return credits it back. Found: such a document without a row, a row whose
 * document is not posted that way, and an entry whose input VAT is not the row's claimable amount.
 */
export const CG_T04 = defineCheck({
  id: 'CG-T04',
  revision: 1,
  title: 'Input VAT on an apportioned purchase is not what was claimed',
  explain:
    'A purchase whose VAT is for exempt or shared use claims only part of its VAT, recorded with the ratio it was posted at. Here the record is missing, or the entry claims a different amount on the input VAT account.',
  remediation: 'Open the purchase. Undo it and enter it again so BookOne records the claim and the entry together.',
  area: 'tax',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH docs AS (
  SELECT bd.id, bd.transaction_id, bd.document_type, bd.input_vat_use
    FROM business_documents bd
    JOIN transactions t ON t.id = bd.transaction_id AND t.voided_at IS NULL
   WHERE bd.tenant_id = $1 AND bd.posted_at IS NOT NULL AND bd.voided_at IS NULL
     AND lower(bd.status) <> ALL(${sqlTextArray(NON_POSTED_STATUSES)})
     AND bd.document_type = ANY(${sqlTextArray(PURCHASE_TYPES)})
     AND NOT EXISTS (SELECT 1 FROM transactions r WHERE r.reverses_transaction_id = bd.transaction_id AND r.voided_at IS NULL)
),
rows AS (
  SELECT r.* FROM input_vat_apportionments r
   WHERE r.tenant_id = $1 AND r.reversed_transaction_id IS NULL
     AND EXISTS (SELECT 1 FROM transactions t WHERE t.id = r.transaction_id AND t.voided_at IS NULL)
),
vat AS (
  SELECT je.transaction_id, SUM(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END) AS net
    FROM journal_lines jl
    JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.voided_at IS NULL
    JOIN accounts a ON a.id = jl.account_id AND a.control_role = 'vat_input'
   WHERE jl.tenant_id = $1 AND jl.voided_at IS NULL AND je.transaction_id IN (SELECT transaction_id FROM rows)
   GROUP BY je.transaction_id
)
SELECT d.id AS document_id, 'no_row' AS problem, NULL::numeric AS expected, NULL::numeric AS posted
  FROM docs d
 WHERE d.input_vat_use IN ('exempt', 'common') AND NOT EXISTS (SELECT 1 FROM rows r WHERE r.transaction_id = d.transaction_id)
UNION ALL
SELECT r.document_id, 'document', NULL, NULL
  FROM rows r
 WHERE NOT EXISTS (SELECT 1 FROM docs d WHERE d.id = r.document_id AND d.transaction_id = r.transaction_id AND d.input_vat_use = r.use)
UNION ALL
SELECT r.document_id, 'amount',
       CASE WHEN d.document_type = ANY(${sqlTextArray(AP_CREDIT_TYPES)}) THEN -r.claimable ELSE r.claimable END,
       COALESCE(v.net, 0)
  FROM rows r
  JOIN docs d ON d.id = r.document_id AND d.transaction_id = r.transaction_id
  LEFT JOIN vat v ON v.transaction_id = r.transaction_id
 WHERE COALESCE(v.net, 0) <> CASE WHEN d.document_type = ANY(${sqlTextArray(AP_CREDIT_TYPES)}) THEN -r.claimable ELSE r.claimable END`,
  subjectKey: (row) => `${s(row.document_id)}:${s(row.problem)}`,
  toFinding: (row) => {
    const problem = s(row.problem);
    const subject = { document: s(row.document_id) };
    if (problem === 'no_row') return { subject, message: `Purchase ${s(row.document_id)} is for exempt or shared use but has no record of the VAT it claimed.` };
    if (problem === 'document') return { subject, message: `The VAT claim recorded for ${s(row.document_id)} does not match a posted purchase of that use.` };
    const difference = Number(row.posted) - Number(row.expected);
    return {
      subject,
      differenceCents: centsOf(difference.toFixed(2)) ?? undefined,
      message: `Purchase ${s(row.document_id)}: the entry claims ${lkr(row.posted)} of input VAT, the record says ${lkr(row.expected)}.`,
    };
  },
});
