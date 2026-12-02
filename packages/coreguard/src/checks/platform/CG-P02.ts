import { defineCheck, s } from '../define';

export const CG_P02 = defineCheck({
  id: 'CG-P02',
  revision: 1,
  title: 'The latest start had a failed migration',
  explain: 'When the app last started, one of its database updates failed, so some protections may be missing.',
  remediation: 'Read the message, fix the cause and restart; see docs/KNOWN_ERRORS.md.',
  area: 'platform',
  severity: 'critical',
  scope: 'platform',
  cadence: 'full',
  sql: `WITH last AS (SELECT boot_id FROM coreguard.migration_runs ORDER BY id DESC LIMIT 1)
SELECT mr.boot_id, mr.file, mr.message, mr.created_at
  FROM coreguard.migration_runs mr JOIN last ON last.boot_id = mr.boot_id
 WHERE mr.outcome = 'failed'`,
  subjectKey: (row) => s(row.file),
  toFinding: (row) => ({
    subject: { bootId: s(row.boot_id), file: s(row.file) },
    message: `Migration ${s(row.file)} failed on the latest start: ${s(row.message).slice(0, 300)}`,
  }),
});
