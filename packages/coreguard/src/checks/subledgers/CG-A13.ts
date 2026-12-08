import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

const WORDS: Record<string, string> = {
  receipts_do_not_match: 'The receipts of this deposited cheque do not add up to the cheque',
  dishonour_does_not_match: 'The entry for this returned cheque is not for the cheque amount',
  returned_item_does_not_match: 'The returned-cheque item is missing or is not for this customer and amount',
  entries_on_open_cheque: 'This cheque is still pending or was cancelled, but entries are linked to it',
};

/** Total of an entry: its debit lines (live, not voided). */
const ENTRY_TOTAL = (tx: string) => `COALESCE((SELECT SUM(jl.amount) FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id
   JOIN transactions t ON t.id = je.transaction_id
  WHERE je.transaction_id = ${tx} AND je.voided_at IS NULL AND jl.voided_at IS NULL AND jl.side = 'debit' AND t.voided_at IS NULL), 0)`;

/**
 * The cheque register (migration 074, guard G13) agrees with the books (docs/CHEQUE_MANAGEMENT_DESIGN.md, rule HW-03).
 * G13 stops a wrong status move; this check sees entries voided or changed afterwards and rows written past the guard.
 */
export const CG_A13 = defineCheck({
  id: 'CG-A13',
  revision: 1,
  title: 'Cheque register does not agree with the books',
  explain: 'A deposited or returned cheque does not match its receipts, its return entry or its returned-cheque item, or a pending cheque has entries.',
  remediation: 'Open the cheque in Sales → Cheques and compare it with its receipt and return entry. Reverse a wrong entry and record it again.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH q AS (SELECT * FROM cheques WHERE tenant_id = $1),
received AS (
  SELECT q.id, q.amount, COALESCE((SELECT SUM(${ENTRY_TOTAL('r')}) FROM unnest(q.receipt_transaction_ids) AS r), 0) AS got
    FROM q WHERE q.status IN ('deposited', 'dishonoured')
)
SELECT 'receipts_do_not_match' AS rule, id, amount - got AS amount FROM received WHERE got <> amount
UNION ALL
SELECT 'dishonour_does_not_match', q.id, q.amount - ${ENTRY_TOTAL('q.dishonour_transaction_id')}
  FROM q WHERE q.status = 'dishonoured' AND ${ENTRY_TOTAL('q.dishonour_transaction_id')} <> q.amount
UNION ALL
SELECT 'returned_item_does_not_match', q.id, NULL
  FROM q WHERE q.status = 'dishonoured' AND NOT EXISTS (
    SELECT 1 FROM business_documents bd
     WHERE bd.tenant_id = $1 AND bd.id = q.returned_document_id AND bd.voided_at IS NULL AND bd.document_type = 'returned_cheque'
       AND bd.party_id = q.party_id AND bd.total = q.amount AND bd.transaction_id = q.dishonour_transaction_id)
UNION ALL
SELECT 'entries_on_open_cheque', q.id, NULL
  FROM q WHERE q.status IN ('pending', 'cancelled')
   AND (COALESCE(cardinality(q.receipt_transaction_ids), 0) > 0 OR q.dishonour_transaction_id IS NOT NULL OR q.returned_document_id IS NOT NULL)`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), chequeId: s(row.id) },
    differenceCents: row.amount === null ? undefined : (centsOf(row.amount) ?? undefined),
    message: `${WORDS[s(row.rule)]}${row.amount === null ? '' : `: ${lkr(row.amount)}`}.`,
  }),
});
