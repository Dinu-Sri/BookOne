/** Checks one company (guide §6.8.2). If the books cannot be read, nothing about findings is recorded. */
import { REGISTRY, loadTenantContext, recordRun, runChecks, type CheckDefinition, type CheckResult } from '@bookone/coreguard';
import type { Ctx } from '../db';
import { notifyNewCritical } from './notify';
import type { Job } from './queue';

type Selection = 'full' | 'incremental' | string[];

export function selectChecks(checks: Selection): CheckDefinition[] {
  const tenantChecks = REGISTRY.filter((c) => c.scope === 'tenant');
  if (checks === 'full') return tenantChecks;
  if (checks === 'incremental') return tenantChecks.filter((c) => c.cadence === 'incremental');
  return tenantChecks.filter((c) => checks.includes(c.id));
}

export async function sentinelTenant(ctx: Ctx, job: Job): Promise<void> {
  const { runId, tenantId, checks } = job.payload as { runId: string; tenantId: string; checks: Selection };
  // A retry after the result was saved but before the job was closed.
  const [done] = await ctx.writer`SELECT 1 FROM coreguard.tenant_runs WHERE run_id = ${runId} AND tenant_id = ${tenantId}`;
  if (done) return;

  const startedAt = new Date();
  let results: CheckResult[];
  let watermark: Date | null = null;
  try {
    if (!Array.isArray(checks)) {
      // One minute back, so a posting that commits while the checks run is picked up by the next incremental run.
      const [clock] = await ctx.monitor`SELECT now() - interval '1 minute' AS w`;
      watermark = clock!.w as Date;
    }
    results = await runChecks(ctx.monitor, tenantId, selectChecks(checks), await loadTenantContext(ctx.monitor, tenantId));
  } catch (error) {
    if (job.attempts >= job.max_attempts) {
      await ctx.writer`
        INSERT INTO coreguard.tenant_runs (run_id, tenant_id, status, started_at, finished_at)
        VALUES (${runId}, ${tenantId}, 'check_failed', ${startedAt}, clock_timestamp()) ON CONFLICT DO NOTHING`;
    }
    throw error;
  }
  await recordRun(ctx.writer, runId, tenantId, results, { startedAt, watermark });
  await notifyNewCritical(ctx, runId, tenantId);
}
