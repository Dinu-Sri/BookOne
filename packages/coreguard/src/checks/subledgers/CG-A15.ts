import { defineCheck, s } from '../define';

/** A closed month has released what it earned (the missed run, like CG-F04 for depreciation). A month before the invoice is due in the invoice's month. */
export const CG_A15 = defineCheck({
  id: 'CG-A15',
  revision: 1,
  title: 'Closed month without its deferred revenue',
  explain: 'A month was closed while revenue billed up front was still to be released for it, so that month’s income is too low.',
  remediation: 'Reopen the month, release revenue for it in Sales → Deferred revenue, and close it again.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH sch AS (
  SELECT d.document_number, left(d.issue_date, 7) AS invoice_month, x.*,
         x.amount - COALESCE((SELECT SUM(r.amount) FROM deferred_revenue_releases r WHERE r.schedule_id = x.id AND r.is_live), 0) AS left_to_earn
    FROM deferred_revenue_schedules x JOIN business_documents d ON d.id = x.document_id
   WHERE x.tenant_id = $1 AND x.reversal_transaction_id IS NULL
), due AS (
  SELECT sch.id, sch.document_number, GREATEST(m.month, sch.invoice_month) AS period
    FROM sch CROSS JOIN LATERAL (SELECT to_char(to_date(sch.first_month || '-01', 'YYYY-MM-DD') + make_interval(months => n), 'YYYY-MM') AS month FROM generate_series(0, sch.months - 1) n) m
   WHERE sch.left_to_earn > 0
     AND NOT EXISTS (SELECT 1 FROM deferred_revenue_releases r WHERE r.schedule_id = sch.id AND r.kind = 'release' AND r.is_live AND r.month = m.month)
)
SELECT DISTINCT due.id, due.document_number, due.period FROM due
  JOIN period_locks pl ON pl.tenant_id = $1 AND pl.period = due.period AND pl.status = 'locked' AND pl.voided_at IS NULL`,
  subjectKey: (row) => `${s(row.id)}:${s(row.period)}`,
  toFinding: (row) => ({
    subject: { scheduleId: s(row.id), period: s(row.period) },
    message: `${s(row.period)} is closed without the deferred revenue of invoice ${s(row.document_number)}.`,
  }),
});
