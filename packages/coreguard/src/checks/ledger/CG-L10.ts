import { defineCheck, s } from '../define';

export const CG_L10 = defineCheck({
  id: 'CG-L10',
  revision: 1,
  title: 'Entry dated in a locked month but created after the lock',
  explain: 'Something was posted into a closed month after it was closed.',
  remediation: 'The bypass log shows maintenance writes; otherwise the period guard was off. Reverse it in an open month.',
  area: 'ledger',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `SELECT je.id AS journal_entry_id, je.entry_date, pl.period, pl.locked_at, je.created_at
  FROM journal_entries je
  JOIN period_locks pl ON pl.tenant_id = je.tenant_id AND pl.period = left(je.entry_date, 7)
                      AND pl.status = 'locked' AND pl.voided_at IS NULL
 WHERE je.tenant_id = $1 AND je.voided_at IS NULL AND je.created_at > pl.locked_at`,
  subjectKey: (row) => s(row.journal_entry_id),
  toFinding: (row) => ({
    subject: { journalEntryId: s(row.journal_entry_id), period: s(row.period) },
    message: `Entry ${s(row.journal_entry_id)} dated ${s(row.entry_date)} was created ${s(row.created_at)}, after ${s(row.period)} was closed (${s(row.locked_at)}).`,
  }),
});
