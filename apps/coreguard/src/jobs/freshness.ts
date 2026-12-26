/**
 * CoreGuard watching itself: CG-P05 (company not fully checked in 26 h, stale heartbeat, dead jobs), CG-P06 (the web app is silent) and
 * CG-RUNTIME-ERROR (a check that could not run five times in a row for one company). Both are recorded through
 * coreguard.record_check_result(), so they resolve by themselves. A dead worker cannot report itself: the Health
 * check screen also reads the heartbeat age.
 */
import { checkById, fingerprint, recordRun, runChecks, type CheckResult, type FindingRow } from '@bookone/coreguard';
import type { Ctx } from '../db';
import { notifyNewCritical } from './notify';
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

export async function freshnessFindings(ctx: Ctx): Promise<{ p05: CheckResult; p06: CheckResult; runtime: FindingRow[]; unchecked: string[] }> {
  // The same check as guards-presence runs, so both agree and a finding does not open and close between them.
  const [p05, p06] = await runChecks(ctx.monitor, null, [checkById('CG-P05')!, checkById('CG-P06')!]);
  // Companies that never had a check and have none waiting.
  const asked = new Set((await ctx.writer`SELECT DISTINCT payload->>'tenantId' AS id FROM coreguard.jobs WHERE kind = 'sentinel-tenant'`).map((r) => String(r.id)));
  const checked = new Set((await ctx.writer`SELECT DISTINCT tenant_id AS id FROM coreguard.tenant_runs`).map((r) => String(r.id)));
  const unchecked = (await listTenants(ctx)).filter((id) => !asked.has(id) && !checked.has(id));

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
  return { p05: p05!, p06: p06!, runtime, unchecked };
}

export async function freshness(ctx: Ctx): Promise<void> {
  const { p05, p06, runtime, unchecked } = await freshnessFindings(ctx);
  // A company created since the last sweep gets its first check now, unless a sweep is about to cover it.
  if (unchecked.length) {
    const [sweep] = await ctx.writer`SELECT 1 FROM coreguard.jobs WHERE kind = 'sentinel-sweep' AND status IN ('queued', 'running', 'failed') LIMIT 1`;
    if (!sweep) {
      for (const tenantId of unchecked) await enqueue(ctx.writer, 'sentinel-sweep', { mode: 'full', tenantId }, { priority: 50 });
    }
  }
  const [open] = await ctx.writer`SELECT 1 FROM coreguard.findings WHERE check_id IN ('CG-P05', 'CG-P06', 'CG-RUNTIME-ERROR') AND status <> 'resolved' LIMIT 1`;
  if (!open && p05.outcome === 'passed' && p06.outcome === 'passed' && !runtime.length) return;
  const runId = await startRun(ctx.writer, ctx.identity, 'guards', 'schedule');
  const result = (checkId: string, findings: FindingRow[]): CheckResult => ({
    checkId,
    outcome: findings.length ? 'violations' : 'passed',
    error: null,
    findings,
    durationMs: 0,
  });
  await recordRun(ctx.writer, runId, null, [p05, p06, result('CG-RUNTIME-ERROR', runtime)], { startedAt: new Date() });
  await ctx.writer`UPDATE coreguard.runs SET status = 'finished', finished_at = now() WHERE id = ${runId}`;
  await notifyNewCritical(ctx, runId, null);
}
