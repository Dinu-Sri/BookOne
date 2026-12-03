import { defineCheck, s } from '../define';

export const CG_P04 = defineCheck({
  id: 'CG-P04',
  revision: 1,
  title: 'Ledger maintenance was used',
  explain: 'Someone changed ledger rows through the maintenance login in the last 24 hours, for example to restore a backup.',
  remediation: 'If nobody restored a backup, change the maintenance password and check coreguard.bypass_log.',
  area: 'platform',
  severity: 'warning',
  scope: 'platform',
  cadence: 'full',
  sql: `SELECT reason, count(*) AS n FROM coreguard.bypass_log WHERE created_at > now() - interval '24 hours' GROUP BY reason`,
  subjectKey: (row) => s(row.reason),
  toFinding: (row) => ({
    subject: { reason: s(row.reason) },
    message: `Maintenance (${s(row.reason)}) was used: ${s(row.n)} statements in 24 hours.`,
  }),
});
