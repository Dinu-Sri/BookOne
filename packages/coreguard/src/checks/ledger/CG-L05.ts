import { defineCheck, s } from '../define';
import { WITH_LIVE_LINES } from '../../sql/live';
import { ACCOUNT_TYPES, sqlTextArray } from '../../constants';

export const CG_L05 = defineCheck({
  id: 'CG-L05',
  revision: 1,
  title: 'Line on a group, inactive or voided account, or an account with an unknown type',
  explain: 'A journal line is booked to a heading, an archived account, or an account whose type is not asset, liability, equity, revenue or expense.',
  remediation: 'Reactivate the account or fix its type, or reverse the entry and post it to a usable account.',
  area: 'ledger',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `${WITH_LIVE_LINES}
SELECT ll.id AS journal_line_id, ll.journal_entry_id, a.id AS account_id, a.code, a.type,
       a.is_group, a.is_active, (a.voided_at IS NOT NULL) AS account_voided
  FROM live_lines ll
  JOIN accounts a ON a.id = ll.account_id
 WHERE a.is_group = '1' OR a.is_active IS DISTINCT FROM '1' OR a.voided_at IS NOT NULL
    OR a.type IS NULL OR a.type <> ALL(${sqlTextArray(ACCOUNT_TYPES)})`,
  subjectKey: (row) => s(row.journal_line_id),
  toFinding: (row) => ({
    subject: { journalLineId: s(row.journal_line_id), journalEntryId: s(row.journal_entry_id), accountCode: s(row.code) },
    message: `Line ${s(row.journal_line_id)} is on account ${s(row.code)} (type ${s(row.type)}, group ${s(row.is_group)}, active ${s(row.is_active)}, voided ${s(row.account_voided)}).`,
  }),
});
