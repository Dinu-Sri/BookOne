import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';
import { ALLOCATED, CONTROL_PER_TX_CTE, POSTED_DOC } from './shared';

const WORDS: Record<string, string> = {
  payment_exceeded: 'More is allocated from this payment than it paid to customers or suppliers',
  document_exceeded: 'More is allocated to this document than its total',
  paid_amount_below: 'More is allocated to this document than its paid amount',
  bad_reversal: 'This reversing allocation does not undo one allocation of the same payment, document and amount',
};

/** A paid amount above the allocations is CG-A12 (money can also come from the sale itself or a hire deposit). */
export const CG_A04 = defineCheck({
  id: 'CG-A04',
  revision: 1,
  title: 'Allocations exceed the payment or the document',
  explain: 'Payments are matched to invoices or bills for more than was paid, more than was owed, or more than the document says is paid.',
  remediation: 'Open the payment and its documents. Undo the allocation that should not be there.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
${CONTROL_PER_TX_CTE},
from_payment AS (
  SELECT sa.payment_transaction_id AS id, SUM(${ALLOCATED}) AS v FROM settlement_allocations sa
   WHERE sa.tenant_id = $1 AND sa.voided_at IS NULL GROUP BY 1
),
to_document AS (
  SELECT bd.id, bd.total, bd.paid_amount, SUM(${ALLOCATED}) AS v
    FROM settlement_allocations sa JOIN business_documents bd ON bd.transaction_id = sa.invoice_transaction_id
   WHERE sa.tenant_id = $1 AND sa.voided_at IS NULL AND ${POSTED_DOC}
   GROUP BY bd.id, bd.total, bd.paid_amount
)
SELECT 'payment_exceeded' AS rule, p.id, p.v AS allocated, COALESCE(NULLIF(c.v, 0), t.amount) AS allowed
  FROM from_payment p JOIN transactions t ON t.id = p.id LEFT JOIN control_per_tx c ON c.transaction_id = p.id
 WHERE t.reversed_by_transaction_id IS NULL AND p.v > COALESCE(NULLIF(c.v, 0), t.amount)
UNION ALL
SELECT 'document_exceeded', id, v, total FROM to_document WHERE v > total
UNION ALL
SELECT 'paid_amount_below', id, v, paid_amount FROM to_document WHERE v > paid_amount
UNION ALL
SELECT 'bad_reversal', sa.id, sa.allocated_amount, 0
  FROM settlement_allocations sa
  LEFT JOIN settlement_allocations o ON o.id = sa.reverses_allocation_id
 WHERE sa.tenant_id = $1 AND sa.voided_at IS NULL AND sa.reverses_allocation_id IS NOT NULL
   AND (o.id IS NULL OR o.reverses_allocation_id IS NOT NULL OR o.tenant_id <> sa.tenant_id
     OR o.payment_transaction_id <> sa.payment_transaction_id OR o.invoice_transaction_id <> sa.invoice_transaction_id
     OR o.allocated_amount <> sa.allocated_amount
     OR EXISTS (SELECT 1 FROM settlement_allocations x WHERE x.reverses_allocation_id = o.id AND x.voided_at IS NULL AND x.id < sa.id))`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => {
    const allocated = centsOf(row.allocated);
    const allowed = centsOf(row.allowed);
    return {
      subject: { rule: s(row.rule), id: s(row.id) },
      differenceCents: allocated !== null && allowed !== null ? allocated - allowed : undefined,
      message: `${WORDS[s(row.rule)]}: ${lkr(row.allocated)} against ${lkr(row.allowed)}.`,
    };
  },
});
