import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { AP_BILL_TYPES, AP_CREDIT_TYPES, AR_CREDIT_TYPES, AR_INVOICE_TYPES, sqlTextArray } from '../../constants';
import { LIVE_LINES_CTE } from '../../sql/live';
import { POSTED_DOC, unappliedCte } from './shared';

/**
 * Lines from before guard G10 have no party: theirs is read from the document or advance the entry belongs to. Where there is
 * none (an old Simple Entry), the amount is left to the control totals (CG-A01, CG-A02). A merged duplicate counts as the
 * party it was merged into.
 */
const openSum = (invoice: readonly string[], credit: readonly string[]) =>
  `SUM(CASE WHEN bd.document_type = ANY(${sqlTextArray(invoice)}) THEN bd.balance_due
            WHEN bd.document_type = ANY(${sqlTextArray(credit)}) THEN -bd.balance_due ELSE 0 END)`;

export const CG_A08 = defineCheck({
  id: 'CG-A08',
  revision: 2, // a receipt or payment may have a part that is not allocated yet
  title: 'One customer, supplier or staff member: ledger ≠ open documents and advances',
  explain: 'The balance of one party in the ledger is not what their open invoices, bills or advances say. The company total can still look right when an amount sits on the wrong party.',
  remediation: 'Open the party statement and compare it with the open documents; look for a payment or entry booked on another party.',
  area: 'subledgers',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
control AS (
  SELECT a.control_role AS role, t.id AS tx, t.reverses_transaction_id AS rev, ll.party_id,
         CASE WHEN (ll.side = 'debit') = (a.control_role IN ('ar','supplier_advance','staff_advance')) THEN ll.amount ELSE -ll.amount END AS v
    FROM live_lines ll
    JOIN accounts a ON a.id = ll.account_id
    JOIN transactions t ON t.id = ll.transaction_id
   WHERE a.control_role IN ('ar','ap','customer_advance','supplier_advance','staff_advance')
),
named AS (
  SELECT c.role, c.v, COALESCE(c.party_id,
         (SELECT bd.party_id FROM business_documents bd WHERE bd.tenant_id = $1 AND bd.transaction_id IN (c.tx, c.rev) LIMIT 1),
         (SELECT bd.party_id FROM settlement_allocations sa JOIN business_documents bd ON bd.tenant_id = $1 AND bd.transaction_id = sa.invoice_transaction_id
           WHERE sa.tenant_id = $1 AND sa.payment_transaction_id IN (c.tx, c.rev) LIMIT 1),
         (SELECT pa.party_id FROM party_advances pa WHERE pa.tenant_id = $1 AND pa.source_transaction_id IN (c.tx, c.rev) LIMIT 1),
         (SELECT pa.party_id FROM party_advance_allocations aa JOIN party_advances pa ON pa.id = aa.advance_id
           WHERE aa.tenant_id = $1 AND aa.transaction_id IN (c.tx, c.rev) LIMIT 1)) AS party_id
    FROM control c
),
${unappliedCte('ar')},
${unappliedCte('ap').replace('unapplied AS', 'unapplied_ap AS')},
open_items AS (
  SELECT 'ar' AS role, bd.party_id, ${openSum(AR_INVOICE_TYPES, AR_CREDIT_TYPES)} AS v FROM business_documents bd WHERE ${POSTED_DOC} GROUP BY bd.party_id
  UNION ALL
  SELECT 'ap', bd.party_id, ${openSum(AP_BILL_TYPES, AP_CREDIT_TYPES)} FROM business_documents bd WHERE ${POSTED_DOC} GROUP BY bd.party_id
  UNION ALL
  SELECT 'ar', u.party_id, -u.v FROM unapplied u
  UNION ALL
  SELECT 'ap', u.party_id, -u.v FROM unapplied_ap u
  UNION ALL
  SELECT pa.kind || '_advance', pa.party_id,
         pa.issued_amount - pa.applied_amount - pa.refunded_amount - pa.expense_settled_amount - pa.returned_cash_amount
    FROM party_advances pa WHERE pa.tenant_id = $1 AND pa.voided_at IS NULL
),
both_sides AS (
  SELECT role, party_id, v AS gl, 0::numeric AS items FROM named
  UNION ALL
  SELECT role, party_id, 0, v FROM open_items
)
SELECT b.role, p2.id AS party_id, p2.name AS party, SUM(b.gl) AS gl, SUM(b.items) AS items, SUM(b.gl) - SUM(b.items) AS difference
  FROM both_sides b
  JOIN parties p1 ON p1.id = b.party_id
  JOIN parties p2 ON p2.id = COALESCE(p1.merged_into_id, p1.id)
 GROUP BY b.role, p2.id, p2.name
HAVING SUM(b.gl) <> SUM(b.items)`,
  subjectKey: (row) => `${s(row.role)}:${s(row.party_id)}`,
  toFinding: (row) => ({
    subject: { role: s(row.role), partyId: s(row.party_id), party: s(row.party) },
    differenceCents: centsOf(row.difference) ?? undefined,
    message: `${s(row.party)}: ledger ${lkr(row.gl)} ≠ open ${s(row.role).endsWith('_advance') ? 'advances' : 'documents'} ${lkr(row.items)}.`,
  }),
});
