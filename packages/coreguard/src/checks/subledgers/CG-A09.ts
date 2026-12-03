import { defineCheck, s } from '../define';
import { LIVE_PARTY } from './shared';

const WORDS: Record<string, string> = {
  debtor_not_on_document: 'The allocation names another customer or supplier than its invoice or bill',
  flag_wrong: 'The payer and the customer or supplier do not fit the third-party mark',
  two_payers: 'One payment names more than one payer',
};

/**
 * Rows from before guard G11 have no parties and are left out. The receipt stores its payer as text only, so "payer is not the
 * party of the receipt" is checked as: one payment, one payer.
 */
export const CG_A09 = defineCheck({
  id: 'CG-A09',
  revision: 1,
  title: 'Allocation with the wrong payer or debtor',
  explain: 'A payment is matched to an invoice, but the people on it do not fit: another customer, two payers, or someone else paid without being marked as a third party.',
  remediation: 'Compare the payment, the payer and the invoice. Undo the allocation and record it again with the right people.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH rows AS (
  SELECT sa.id, sa.payment_transaction_id, sa.invoice_transaction_id, sa.third_party, sa.reverses_allocation_id,
         ${LIVE_PARTY('sa.payer_party_id')} AS payer, ${LIVE_PARTY('sa.debtor_party_id')} AS debtor,
         sa.payer_party_id = sa.debtor_party_id AS same_at_posting
    FROM settlement_allocations sa
   WHERE sa.tenant_id = $1 AND sa.voided_at IS NULL AND sa.payer_party_id IS NOT NULL AND sa.debtor_party_id IS NOT NULL
)
SELECT 'debtor_not_on_document' AS rule, r.id FROM rows r
 WHERE EXISTS (SELECT 1 FROM business_documents bd WHERE bd.tenant_id = $1 AND bd.transaction_id = r.invoice_transaction_id
                AND bd.voided_at IS NULL AND ${LIVE_PARTY('bd.party_id')} <> r.debtor)
UNION ALL
SELECT 'flag_wrong', r.id FROM rows r WHERE r.same_at_posting = (r.third_party = '1')
UNION ALL
SELECT 'two_payers', r.payment_transaction_id FROM rows r GROUP BY r.payment_transaction_id HAVING count(DISTINCT r.payer) > 1`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({ subject: { rule: s(row.rule), id: s(row.id) }, message: `${WORDS[s(row.rule)]}.` }),
});
