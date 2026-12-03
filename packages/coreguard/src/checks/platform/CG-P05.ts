import { defineCheck, s } from '../define';

/** The worker runs this every 5 minutes (freshness) and with the other platform checks. A dead worker cannot report itself: the Health check screen also reads the heartbeat. */
export const CG_P05 = defineCheck({
  id: 'CG-P05',
  revision: 1,
  title: 'CoreGuard itself is behind',
  explain: 'A company was not fully checked in the last 26 hours, the worker stopped reporting, or a job was given up.',
  remediation: 'Check that the coreguard container runs, then start a full check.',
  area: 'platform',
  severity: 'high',
  scope: 'platform',
  cadence: 'full',
  sql: `WITH ok AS (
  SELECT tr.tenant_id, max(tr.finished_at) AS at FROM coreguard.tenant_runs tr JOIN coreguard.runs r ON r.id = tr.run_id
   WHERE r.kind IN ('sentinel_full', 'sentinel_tenant') AND tr.status <> 'check_failed' AND tr.checks_error = 0 GROUP BY tr.tenant_id
),
asked AS (SELECT payload->>'tenantId' AS tenant_id, min(created_at) AS at FROM coreguard.jobs WHERE kind = 'sentinel-tenant' GROUP BY 1)
SELECT 'stale_company' AS kind, t.id::text AS id, NULL AS job
  FROM coreguard.list_tenants() t LEFT JOIN ok ON ok.tenant_id = t.id LEFT JOIN asked ON asked.tenant_id = t.id::text
 WHERE ok.at <= now() - interval '26 hours' OR (ok.at IS NULL AND asked.at < now() - interval '26 hours')
UNION ALL
SELECT 'dead_job', d.id::text, d.kind FROM coreguard.jobs d
 WHERE d.status = 'dead' AND NOT EXISTS (SELECT 1 FROM coreguard.jobs n WHERE n.kind = d.kind AND n.status = 'done' AND n.id > d.id
          AND n.payload->>'tenantId' IS NOT DISTINCT FROM d.payload->>'tenantId')
UNION ALL
SELECT 'heartbeat', NULL, NULL FROM coreguard.heartbeats HAVING max(last_beat_at) < now() - interval '2 minutes'`,
  subjectKey: (row) => s(row.kind) === 'stale_company' ? `stale:${s(row.id)}` : s(row.kind) === 'dead_job' ? `dead:${s(row.id)}` : 'heartbeat',
  toFinding: (row) => ({
    subject:
      s(row.kind) === 'stale_company'
        ? { kind: 'stale_company', tenantId: s(row.id) }
        : s(row.kind) === 'dead_job'
          ? { kind: 'dead_job', jobId: s(row.id), job: s(row.job) }
          : { kind: 'heartbeat' },
    message:
      s(row.kind) === 'stale_company'
        ? 'A company has not had a complete check in the last 26 hours.'
        : s(row.kind) === 'dead_job'
          ? `A ${s(row.job)} job failed every time and was given up.`
          : 'The CoreGuard worker has not reported for more than 2 minutes.',
  }),
});
