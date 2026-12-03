import { defineCheck, s } from '../define';

export const CG_L11 = defineCheck({
  id: 'CG-L11',
  revision: 1,
  title: 'Entry dated far in the future',
  explain: 'An entry is dated more than 31 days ahead. This is often a typing mistake in the date.',
  remediation: 'Check the date. If it is wrong, reverse the entry and post it again.',
  area: 'ledger',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `SELECT je.id, je.entry_date FROM journal_entries je
 WHERE je.tenant_id = $1 AND je.voided_at IS NULL AND je.entry_date > to_char((now() AT TIME ZONE 'Asia/Colombo')::date + 31, 'YYYY-MM-DD')`,
  subjectKey: (row) => s(row.id),
  toFinding: (row) => ({
    subject: { entryId: s(row.id), entryDate: s(row.entry_date) },
    message: `Entry ${s(row.id)} is dated ${s(row.entry_date)}.`,
  }),
});
