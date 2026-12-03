import { defineCheck, s } from '../define';
import { AR_INVOICE_TYPES, sqlTextArray } from '../../constants';
import { POSTED_DOC } from './shared';

export const CG_A07 = defineCheck({
  id: 'CG-A07',
  revision: 1,
  title: 'Money in that may be recorded twice',
  explain: 'Money in was recorded by hand with the same amount and customer as an invoice of almost the same day. It may be the same sale.',
  remediation: 'If it is the same sale, reverse the entry and record the payment on the invoice.',
  area: 'subledgers',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT t.id, bd.id AS document_id, bd.document_number
  FROM transactions t
  JOIN business_documents bd ON bd.total = t.amount
  JOIN parties p ON p.id = bd.party_id AND lower(trim(p.name)) = lower(trim(t.party))
  JOIN transactions dt ON dt.id = bd.transaction_id AND dt.voided_at IS NULL AND dt.reversed_by_transaction_id IS NULL
 WHERE ${POSTED_DOC} AND bd.document_type = ANY(${sqlTextArray(AR_INVOICE_TYPES)})
   AND t.tenant_id = $1 AND t.voided_at IS NULL AND t.direction = 'money_in' AND t.source_id IS NULL
   AND t.reverses_transaction_id IS NULL AND t.reversed_by_transaction_id IS NULL
   AND coreguard.is_iso_date(t.date) AND coreguard.is_iso_date(dt.date) AND abs(t.date::date - dt.date::date) <= 1
   AND EXISTS (SELECT 1 FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id JOIN accounts a ON a.id = jl.account_id
                WHERE je.transaction_id = t.id AND jl.side = 'credit' AND a.type = 'revenue')
   AND NOT EXISTS (SELECT 1 FROM business_documents x WHERE x.tenant_id = $1 AND x.transaction_id = t.id)
   AND NOT EXISTS (SELECT 1 FROM settlement_allocations sa WHERE sa.tenant_id = $1 AND sa.payment_transaction_id = t.id)`,
  subjectKey: (row) => `${s(row.id)}:${s(row.document_id)}`,
  toFinding: (row) => ({
    subject: { transactionId: s(row.id), documentId: s(row.document_id) },
    message: `Money in ${s(row.id)} has the amount and customer of ${s(row.document_number)}.`,
  }),
});
