/**
 * CoreGuard watching itself: CG-P05 (company not fully checked in 26 h, stale heartbeat, dead jobs) and
 * CG-RUNTIME-ERROR (a check that could not run five times in a row for one company). Both are recorded through
 * coreguard.record_check_result(), so they resolve by themselves. A dead worker cannot report itself: the Health
 * check screen also reads the heartbeat age.
 */
import { fingerprint, recordRun, type CheckResult, type FindingRow } from '@bookone/coreguard';
import type { Ctx } from '../db';
import { enqueue } from './queue';
import { startRun } from './runs';
import { listTenants } from './sentinel-sweep';

const finding = (check: string, key: string, subject: Record<string, unknown>, message: string): FindingRow => ({
  fp: fingerprint(check, null, key),
  severity: 'high',
  difference_cents: null,
  subject,
  message,
  revision: 1,
});

export async function freshnessFindings(ctx: Ctx): Promise<{ p05: FindingRow[]; runtime: FindingRow[]; unchecked: string[] }> {
  const p05: FindingRow[] = [];
  const unchecked: string[] = [];
  const history = await ctx.writer`
    SELECT COALESCE(t.tenant_id, j.tenant_id) AS tenant_id, t.ok_at > now() - interval '26 hours' AS fresh,
           t.ok_at IS NOT NULL AS ever, j.first_job < now() - interval '26 hours' AS overdue, j.tenant_id IS NOT NULL AS has_job
      FROM (SELECT tr.tenant_id, max(tr.finished_at) AS ok_at FROM coreguard.tenant_runs tr JOIN coreguard.runs r ON r.id = tr.run_id
             WHERE r.kind IN ('sentinel_full', 'sentinel_tenant') AND tr.status <> 'check_failed' AND tr.checks_error = 0
             GROUP BY tr.tenant_id) t
      FULL JOIN (SELECT (payload->>'tenantId')::uuid AS tenant_id, min(created_at) AS first_job FROM coreguard.jobs
                  WHERE kind = 'sentinel-tenant' GROUP BY 1) j ON j.tenant_id = t.tenant_id`;
  const byTenant = new Map(history.map((r) => [String(r.tenant_id), r]));
  for (const id of await listTenants(ctx)) {
    const h = byTenant.get(id);
    if (h?.fresh) continue;
    if (h?.ever || h?.overdue) {
      p05.push(finding('CG-P05', `stale:${id}`, { kind: 'stale_company', tenantId: id }, 'A company has not had a complete check in the last 26 hours.'));
    } else if (!h?.has_job) {
      unchecked.push(id);
    }
  }
  const dead = await ctx.writer`
    SELECT d.id, d.kind FROM coreguard.jobs d
     WHERE d.status = 'dead' AND NOT EXISTS (
       SELECT 1 FROM coreguard.jobs n WHERE n.kind = d.kind AND n.status = 'done' AND n.id > d.id
          AND n.payload->>'tenantId' IS NOT DISTINCT FROM d.payload->>'tenantId')`;
  for (const d of dead) {
    p05.push(finding('CG-P05', `dead:${d.id}`, { kind: 'dead_job', jobId: String(d.id), job: String(d.kind) }, `A ${d.kind} job failed every time and was given up.`));
  }
  const [beat] = await ctx.writer`SELECT max(last_beat_at) < now() - interval '2 minutes' AS stale FROM coreguard.heartbeats`;
  if (beat?.stale) p05.push(finding('CG-P05', 'heartbeat', { kind: 'heartbeat' }, 'The CoreGuard worker has not reported for more than 2 minutes.'));

  const stuck = await ctx.writer`
    SELECT tenant_id, check_id FROM (
      SELECT tenant_id, check_id, outcome,
             row_number() OVER (PARTITION BY tenant_id, check_id ORDER BY recorded_at DESC) AS n
        FROM coreguard.check_results WHERE outcome <> 'not_applicable' AND recorded_at > now() - interval '30 days'
    ) x WHERE n <= 5 GROUP BY tenant_id, check_id HAVING count(*) = 5 AND bool_and(outcome = 'error')`;
  const runtime = stuck.map((r) =>
    finding(
      'CG-RUNTIME-ERROR',
      `${r.check_id}:${r.tenant_id ?? 'platform'}`,
      { kind: 'check_error', checkId: String(r.check_id), tenantId: r.tenant_id ? String(r.tenant_id) : null },
      `Check ${r.check_id} could not run five times in a row.`,
    ),
  );
  return { p05, runtime, unchecked };
}

export async function freshness(ctx: Ctx): Promise<void> {
  const { p05, runtime, unchecked } = await freshnessFindings(ctx);
  // A company created since the last sweep gets its first check now, unless a sweep is about to cover it.
  if (unchecked.length) {
    const [sweep] = await ctx.writer`SELECT 1 FROM coreguard.jobs WHERE kind = 'sentinel-sweep' AND status IN ('queued', 'running', 'failed') LIMIT 1`;
    if (!sweep) {
      for (const tenantId of unchecked) await enqueue(ctx.writer, 'sentinel-sweep', { mode: 'full', tenantId }, { priority: 50 });
    }
  }
  const [open] = await ctx.writer`SELECT 1 FROM coreguard.findings WHERE check_id IN ('CG-P05', 'CG-RUNTIME-ERROR') AND status <> 'resolved' LIMIT 1`;
  if (!open && !p05.length && !runtime.length) return;
  const runId = await startRun(ctx.writer, ctx.identity, 'guards', 'schedule');
  const result = (checkId: string, findings: FindingRow[]): CheckResult => ({
    checkId,
    outcome: findings.length ? 'violations' : 'passed',
    error: null,
    findings,
    durationMs: 0,
  });
  await recordRun(ctx.writer, runId, null, [result('CG-P05', p05), result('CG-RUNTIME-ERROR', runtime)], { startedAt: new Date() });
  await ctx.writer`UPDATE coreguard.runs SET status = 'finished', finished_at = now() WHERE id = ${runId}`;
}
