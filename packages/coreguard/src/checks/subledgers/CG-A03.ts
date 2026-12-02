import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { AP_BALANCE_TYPES, AR_BALANCE_TYPES, AR_INVOICE_TYPES, sqlTextArray } from '../../constants';
import { POSTED_DOC } from './shared';

/**
 * BookOne stores `subtotal` after the header discount (supply ex-VAT) and `discount_total` = header discount,
 * so Σ line_total = subtotal + discount_total, and total = subtotal + tax + freight + duty + other charges
 * (the charges are 0 on documents that have none).
 */
export const CG_A03 = defineCheck({
  id: 'CG-A03',
  revision: 1,
  title: 'Document arithmetic does not add up',
  explain: "A posted invoice or bill's amounts don't add up: paid plus due isn't the total, the lines don't match the subtotal, the total doesn't match subtotal and tax, or an invoice is owed a negative amount.",
  remediation: 'Open the document; find the action that last changed its totals or payments.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH docs AS (
  SELECT bd.id, bd.document_number, bd.document_type, bd.total, bd.paid_amount, bd.balance_due,
         bd.subtotal, bd.discount_total, bd.tax_total,
         COALESCE(bd.freight_amount, 0) + COALESCE(bd.duty_amount, 0) + COALESCE(bd.other_charges, 0) AS charges,
         (SELECT COALESCE(SUM(l.line_total), 0) FROM business_document_lines l
           WHERE l.document_id = bd.id AND l.voided_at IS NULL) AS lines_total,
         (SELECT count(*) FROM business_document_lines l WHERE l.document_id = bd.id AND l.voided_at IS NULL) AS line_count
    FROM business_documents bd
   WHERE ${POSTED_DOC}
     AND bd.document_type = ANY(${sqlTextArray([...AR_BALANCE_TYPES, ...AP_BALANCE_TYPES])})
)
SELECT id AS document_id, document_number, 'paid_plus_due' AS rule, total AS expected, paid_amount + balance_due AS actual
  FROM docs WHERE paid_amount + balance_due <> total
UNION ALL
SELECT id, document_number, 'lines_vs_subtotal', subtotal + discount_total, lines_total
  FROM docs WHERE line_count > 0 AND lines_total <> subtotal + discount_total
UNION ALL
SELECT id, document_number, 'total', subtotal + tax_total + charges, total
  FROM docs WHERE total <> subtotal + tax_total + charges
UNION ALL
SELECT id, document_number, 'negative_due', 0, balance_due
  FROM docs WHERE document_type = ANY(${sqlTextArray(AR_INVOICE_TYPES)}) AND balance_due < 0`,
  subjectKey: (row) => `${s(row.document_id)}:${s(row.rule)}`,
  toFinding: (row) => {
    const expected = centsOf(row.expected);
    const actual = centsOf(row.actual);
    return {
      subject: { documentId: s(row.document_id), documentNumber: s(row.document_number), rule: s(row.rule) },
      differenceCents: expected !== null && actual !== null ? actual - expected : undefined,
      message: `${s(row.document_number)} (${s(row.rule)}): expected ${lkr(row.expected)}, found ${lkr(row.actual)}.`,
    };
  },
});
