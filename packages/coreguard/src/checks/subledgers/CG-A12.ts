import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { AP_BALANCE_TYPES, AR_BALANCE_TYPES, AR_CREDIT_TYPES, sqlTextArray } from '../../constants';
import { LIVE_LINES_CTE } from '../../sql/live';
import { ALLOCATED, CONTROL_PER_TX_CTE, LIVE_PARTY, POSTED_DOC } from './shared';

const WORDS: Record<string, string> = {
  refund_not_to_payer: 'Someone else paid the invoice, but the refund went to another party without an approval',
  attachment_missing: 'This third-party payment has no attachment, and the company requires one',
  settled_without_money: 'This document is marked as paid for more than was paid, allocated or credited',
};

/**
 * Paid amounts come from the document's own entry (a cash sale), allocations, or an entry that names the document number
 * (a hire deposit, and payments from before allocations were recorded).
 */
export const CG_A12 = defineCheck({
  id: 'CG-A12',
  revision: 1,
  title: 'Refund to the wrong person, missing attachment, or paid without money',
  explain: 'A refund did not go back to who paid, a third-party payment has no proof attached, or an invoice or bill is marked as paid with no money behind it.',
  remediation: 'Open the document and its payments. For a refund, check who paid the invoice and who approved the exception.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
${CONTROL_PER_TX_CTE},
rows AS (
  SELECT sa.*, ${ALLOCATED} AS v, ${LIVE_PARTY('sa.payer_party_id')} AS payer
    FROM settlement_allocations sa
   WHERE sa.tenant_id = $1 AND sa.voided_at IS NULL
),
live_rows AS (
  SELECT r.* FROM rows r WHERE r.reverses_allocation_id IS NULL AND NOT EXISTS (SELECT 1 FROM rows x WHERE x.reverses_allocation_id = r.id)
),
refunds AS (
  SELECT r.id, r.payer, r.allocated_amount, src.transaction_id AS invoice_tx
    FROM live_rows r
    JOIN business_documents cn ON cn.tenant_id = $1 AND cn.transaction_id = r.invoice_transaction_id AND cn.document_type = ANY(${sqlTextArray(AR_CREDIT_TYPES)})
    JOIN business_documents src ON src.tenant_id = $1 AND src.id = cn.source_document_id
   WHERE r.payer IS NOT NULL
),
company AS (
  SELECT COALESCE((SELECT ss.require_third_party_attachment FROM sales_settings ss WHERE ss.tenant_id = $1),
                  (SELECT CASE WHEN cp.business_sector IN ('gems_jewellery','real_estate') THEN '1' ELSE '0' END FROM company_profiles cp WHERE cp.tenant_id = $1 LIMIT 1), '0') = '1' AS required,
         COALESCE((SELECT ss.third_party_attachment_since FROM sales_settings ss WHERE ss.tenant_id = $1), '-infinity'::timestamptz) AS since
),
paid AS (
  SELECT bd.id, bd.paid_amount,
         CASE WHEN bd.transaction_id IS NULL THEN 0 ELSE GREATEST(bd.total - COALESCE(c.v, 0), 0) END
         + COALESCE((SELECT SUM(r.v) FROM rows r WHERE r.invoice_transaction_id = bd.transaction_id), 0)
         + COALESCE((SELECT SUM(r.v) FROM rows r WHERE r.payment_transaction_id = bd.transaction_id), 0)
         + COALESCE((SELECT SUM(c2.v) FROM transactions t JOIN control_per_tx c2 ON c2.transaction_id = t.id
                      WHERE t.tenant_id = $1 AND t.voided_at IS NULL AND t.invoice_ref = bd.document_number AND t.id <> bd.transaction_id
                        AND t.reversed_by_transaction_id IS NULL AND t.reverses_transaction_id IS NULL
                        AND NOT EXISTS (SELECT 1 FROM rows r WHERE r.payment_transaction_id = t.id)
                        AND NOT EXISTS (SELECT 1 FROM business_documents o WHERE o.tenant_id = $1 AND o.transaction_id = t.id)), 0) AS covered
    FROM business_documents bd
    LEFT JOIN control_per_tx c ON c.transaction_id = bd.transaction_id
   WHERE ${POSTED_DOC} AND bd.document_type = ANY(${sqlTextArray([...AR_BALANCE_TYPES, ...AP_BALANCE_TYPES])})
)
SELECT 'refund_not_to_payer' AS rule, f.id, f.allocated_amount AS amount
  FROM refunds f
 WHERE EXISTS (SELECT 1 FROM live_rows r WHERE r.invoice_transaction_id = f.invoice_tx AND r.third_party = '1')
   AND NOT EXISTS (SELECT 1 FROM live_rows r WHERE r.invoice_transaction_id = f.invoice_tx AND r.payer = f.payer
                    AND NOT EXISTS (SELECT 1 FROM business_documents o WHERE o.tenant_id = $1 AND o.transaction_id = r.payment_transaction_id))
   AND NOT (EXISTS (SELECT 1 FROM audit_log al WHERE al.tenant_id = $1 AND al.action = 'APPROVE_THIRD_PARTY_REFUND' AND al.record_id = f.id)
            AND EXISTS (SELECT 1 FROM rows r WHERE r.id = f.id AND r.third_party_attachment_id IS NOT NULL))
UNION ALL
SELECT 'attachment_missing', r.id, NULL
  FROM live_rows r, company k
 WHERE k.required AND r.third_party = '1' AND r.third_party_attachment_id IS NULL AND r.created_at >= k.since
   AND NOT EXISTS (SELECT 1 FROM refunds f WHERE f.id = r.id)
UNION ALL
SELECT 'settled_without_money', p.id, p.paid_amount - p.covered FROM paid p WHERE p.paid_amount > p.covered`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), id: s(row.id) },
    differenceCents: row.amount === null ? undefined : (centsOf(row.amount) ?? undefined),
    severity: s(row.rule) === 'attachment_missing' ? 'warning' : undefined,
    message: `${WORDS[s(row.rule)]}${row.amount === null ? '' : `: ${lkr(row.amount)}`}.`,
  }),
});
