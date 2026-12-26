import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';

const WORDS: Record<string, string> = {
  invoice_differs: 'credits deferred revenue with another amount than its schedules',
  release_differs: 'moves another amount than the months it released',
  still_live: 'was reversed, but its months still say released',
  other_entry: 'touches deferred revenue outside an invoice, a release or a credit note',
};

/**
 * Deferred revenue agrees with its schedules (migration 125, guard G21, docs/DEFERRED_REVENUE_DESIGN.md 7): what each invoice credited,
 * what each release and credit note took off, and nothing else on the account since its first schedule. Opening balances are allowed.
 */
export const CG_A14 = defineCheck({
  id: 'CG-A14',
  revision: 1,
  title: 'Deferred revenue does not agree with its schedules',
  explain: 'Income billed up front is on the wrong side: the account Deferred revenue is not what the schedules say is still to earn.',
  remediation: 'Open Sales → Deferred revenue and compare the invoice with its entry. Correct an entry made by hand; undo a wrong release and run it again.',
  area: 'subledgers',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH sch AS (SELECT * FROM deferred_revenue_schedules WHERE tenant_id = $1),
since AS (SELECT deferral_account_id AS account_id, MIN(created_at) AS at FROM sch GROUP BY 1),
moved AS (
  SELECT t.id, t.date, t.created_at, t.reverses_transaction_id, t.reversed_by_transaction_id, je.memo,
         SUM(CASE WHEN jl.side = 'credit' THEN jl.amount ELSE -jl.amount END) AS credit
    FROM since JOIN journal_lines jl ON jl.account_id = since.account_id AND jl.tenant_id = $1 AND jl.voided_at IS NULL
    JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.voided_at IS NULL
    JOIN transactions t ON t.id = je.transaction_id AND t.voided_at IS NULL
   GROUP BY t.id, t.date, t.created_at, t.reverses_transaction_id, t.reversed_by_transaction_id, je.memo
), invoices AS (
  SELECT d.transaction_id AS id, d.document_number AS name, SUM(sch.amount) AS amount FROM sch JOIN business_documents d ON d.id = sch.document_id GROUP BY 1, 2
), releases AS (
  SELECT r.transaction_id AS id, SUM(r.amount) AS amount, bool_or(r.is_live) AS live FROM deferred_revenue_releases r WHERE r.tenant_id = $1 GROUP BY 1
)
SELECT 'invoice_differs' AS rule, i.id, i.name, COALESCE(m.credit, 0) - i.amount AS amount
  FROM invoices i LEFT JOIN moved m ON m.id = i.id WHERE COALESCE(m.credit, 0) <> i.amount
UNION ALL
SELECT 'release_differs', r.id, NULL, -COALESCE(m.credit, 0) - r.amount FROM releases r LEFT JOIN moved m ON m.id = r.id WHERE -COALESCE(m.credit, 0) <> r.amount
UNION ALL
SELECT 'still_live', r.id, NULL, NULL FROM releases r JOIN transactions t ON t.id = r.id WHERE r.live AND t.reversed_by_transaction_id IS NOT NULL
UNION ALL
SELECT 'other_entry', m.id, m.date, m.credit FROM moved m CROSS JOIN (SELECT MIN(at) AS at FROM since) f
 WHERE m.created_at >= f.at AND m.credit <> 0 AND NOT EXISTS (SELECT 1 FROM opening_balance_runs o WHERE o.tenant_id = $1 AND o.source_transaction_id = m.id)
   AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id IN (m.id, m.reverses_transaction_id))
   AND NOT EXISTS (SELECT 1 FROM releases r WHERE r.id IN (m.id, m.reverses_transaction_id))`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), transactionId: s(row.id) },
    differenceCents: row.amount === null ? undefined : (centsOf(row.amount) ?? undefined),
    message: `${row.rule === 'invoice_differs' ? `Invoice ${s(row.name)}` : 'An entry'} ${WORDS[s(row.rule)]}${row.amount === null ? '' : ` (${lkr(row.amount)})`}.`,
  }),
});
