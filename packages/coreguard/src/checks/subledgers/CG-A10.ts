import { defineCheck, s } from '../define';

export const CG_A10 = defineCheck({
  id: 'CG-A10',
  revision: 1,
  title: 'One operation allocated twice',
  explain: 'The same click matched the same payment to the same invoice more than once.',
  remediation: 'Open the payment. Undo the extra allocation.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT sa.operation_key, sa.payment_transaction_id AS payment, sa.invoice_transaction_id AS invoice, count(*) AS rows
  FROM settlement_allocations sa
 WHERE sa.tenant_id = $1 AND sa.voided_at IS NULL AND sa.operation_key IS NOT NULL
 GROUP BY 1, 2, 3
HAVING count(*) > 1`,
  subjectKey: (row) => `${s(row.operation_key)}:${s(row.payment)}:${s(row.invoice)}`,
  toFinding: (row) => ({
    subject: { operationKey: s(row.operation_key), payment: s(row.payment), invoice: s(row.invoice), rows: s(row.rows) },
    message: `One operation allocated payment ${s(row.payment)} to the same document ${s(row.rows)} times.`,
  }),
});
