import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { AP_BILL_TYPES, AP_CREDIT_TYPES, AR_CREDIT_TYPES, AR_INVOICE_TYPES, sqlTextArray } from '../../constants';
import { LIVE_LINES_CTE } from '../../sql/live';
import { POSTED_DOC } from './shared';

/**
 * The receivable or payable line plus the money lines (cash sale, split tender) together are the document total.
 * Revision 2: a returned cheque is read from its receivable line only; its bank line is the cheque going back out of the bank.
 * Revision 3: loyalty points are a tender at the POS (docs/LOYALTY_POINTS_DESIGN.md): a POS sale's or return's lines on the points
 * liability and deferral accounts (2430 and 4070 unless the company set others) count with the money lines.
 * Revision 4: a customer debit note is read from its receivable line only; for a chargeback the other line is the payment gateway's clearing account.
 */
export const CG_A05 = defineCheck({
  id: 'CG-A05',
  revision: 4,
  title: 'Posted document without its journal, or with another amount',
  explain: 'A posted invoice, bill or return has no live entry in the books, or the entry is for another amount.',
  remediation: 'Open the document and its entry. Reverse the entry, correct the document and post again.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
points_accounts AS (
  SELECT COALESCE((SELECT liability_account_code FROM loyalty_settings WHERE tenant_id = $1), '2430') AS code
  UNION SELECT COALESCE((SELECT deferral_account_code FROM loyalty_settings WHERE tenant_id = $1), '4070')
),
docs AS (
  SELECT bd.id, bd.document_number, bd.total, bd.transaction_id, bd.document_type NOT IN ('returned_cheque', 'customer_debit_note') AS money_counts,
         bd.document_type IN ('pos_sale', 'sales_return') AS points_count,
         bd.document_type = ANY(${sqlTextArray([...AR_INVOICE_TYPES, ...AP_CREDIT_TYPES])}) AS debit_expected
    FROM business_documents bd
   WHERE ${POSTED_DOC} AND bd.total > 0
     AND bd.document_type = ANY(${sqlTextArray([...AR_INVOICE_TYPES, ...AR_CREDIT_TYPES, ...AP_BILL_TYPES, ...AP_CREDIT_TYPES, 'cash_purchase'])})
),
owed AS (
  SELECT d.id, count(ll.id) AS lines,
         SUM(CASE WHEN a.control_role IN ('ar','ap') THEN CASE WHEN (ll.side = 'debit') = d.debit_expected THEN ll.amount ELSE -ll.amount END END) AS control,
         SUM(CASE WHEN d.money_counts AND (a.control_role IN ('cash','bank','card_clearing')
                       OR (d.points_count AND a.code IN (SELECT code FROM points_accounts)))
                  THEN CASE WHEN (ll.side = 'debit') = d.debit_expected THEN ll.amount ELSE -ll.amount END END) AS money
    FROM docs d
    LEFT JOIN live_lines ll ON ll.transaction_id = d.transaction_id
    LEFT JOIN accounts a ON a.id = ll.account_id
   GROUP BY d.id
)
SELECT CASE WHEN o.lines = 0 THEN 'no_journal' ELSE 'amount_differs' END AS kind, d.id, d.document_number,
       CASE WHEN o.lines = 0 THEN NULL ELSE COALESCE(o.control, 0) + COALESCE(o.money, 0) - d.total END AS difference
  FROM docs d JOIN owed o ON o.id = d.id
 WHERE o.lines = 0 OR COALESCE(o.control, 0) + COALESCE(o.money, 0) <> d.total`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), documentId: s(row.id), number: s(row.document_number) },
    differenceCents: centsOf(row.difference) ?? undefined,
    message:
      s(row.kind) === 'no_journal'
        ? `Document ${s(row.document_number)} is posted but has no entry in the books.`
        : `Document ${s(row.document_number)}: its entry differs from the document total by ${lkr(row.difference)}.`,
  }),
});
