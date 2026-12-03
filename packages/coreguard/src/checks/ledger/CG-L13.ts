import { defineCheck, s } from '../define';

export const CG_L13 = defineCheck({
  id: 'CG-L13',
  revision: 1,
  title: 'Ledger chain broken',
  explain: 'A posted entry was changed or deleted after it was saved, or saved with the database guards switched off.',
  remediation: 'Treat it as tampering. Compare with a backup, check the database logins and coreguard.bypass_log.',
  area: 'ledger',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT v.journal_entry_id, v.problem FROM coreguard.verify_chain($1) v`,
  subjectKey: (row) => `${s(row.problem)}:${s(row.journal_entry_id)}`,
  toFinding: (row) => ({
    subject: { entryId: s(row.journal_entry_id), problem: s(row.problem) },
    message: `Entry ${s(row.journal_entry_id)}: ${s(row.problem)}.`,
  }),
});
