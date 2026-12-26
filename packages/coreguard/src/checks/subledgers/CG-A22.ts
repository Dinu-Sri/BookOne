import { defineCheck, s } from '../define';

/** A closed month (or financial year, when the company chose that) valued every open foreign document (migration 126). */
export const CG_A22 = defineCheck({
  id: 'CG-A22',
  revision: 1,
  title: 'Closed month without its exchange revaluation',
  explain: 'A month was closed while invoices or bills in another currency were open and not valued at the closing rate.',
  remediation: 'Reopen the month, run its revaluation in Accounting → Foreign currency → Month end, and close it again.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT pl.period, o.document_id AS id, o.document_number, o.currency
  FROM fx_settings f
  JOIN period_locks pl ON pl.tenant_id = f.tenant_id AND pl.status = 'locked' AND pl.voided_at IS NULL
  CROSS JOIN LATERAL (SELECT to_char(to_date(pl.period || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day', 'YYYY-MM-DD') AS day) e
  CROSS JOIN LATERAL public.bookone_fx_open(f.tenant_id, e.day) o
 WHERE f.tenant_id = $1 AND f.is_on
   AND (f.revalue = 'monthly' OR EXISTS (SELECT 1 FROM financial_years y WHERE y.tenant_id = $1 AND y.voided_at IS NULL AND y.end_date = e.day))
   AND NOT EXISTS (SELECT 1 FROM (
         SELECT l.fx_open, l.carrying FROM fx_revaluation_lines l JOIN fx_revaluations r ON r.id = l.revaluation_id
          WHERE l.document_id = o.document_id AND r.month = pl.period ORDER BY r.created_at DESC LIMIT 1) last
        WHERE last.fx_open = o.fx_open AND last.carrying = o.carrying)`,
  subjectKey: (row) => `${s(row.period)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { period: s(row.period), documentId: s(row.id) },
    message: `${s(row.period)} is closed without a value for ${s(row.document_number)}, open in ${s(row.currency)}.`,
  }),
});
