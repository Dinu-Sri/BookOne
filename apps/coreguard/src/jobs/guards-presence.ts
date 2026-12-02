/** Platform checks (CG-P01 guards present, CG-P02 migrations): boot, new SHA, hourly and on request. */
import { REGISTRY, recordRun, runChecks } from '@bookone/coreguard';
import type { Ctx } from '../db';
import { notifyNewCritical } from './notify';
import type { Job } from './queue';
import { startRun, type Trigger } from './runs';

export async function guardsPresence(ctx: Ctx, job: Job): Promise<void> {
  const p = job.payload as { trigger?: Trigger; requestedBy?: string };
  const startedAt = new Date();
  const results = await runChecks(ctx.monitor, null, REGISTRY.filter((c) => c.scope === 'platform'));
  const errors = results.filter((r) => r.outcome === 'error').length;
  const runId = await startRun(ctx.writer, ctx.identity, 'guards', p.trigger ?? 'schedule', p.requestedBy ?? null);
  await recordRun(ctx.writer, runId, null, results, { startedAt });
  await ctx.writer`
    UPDATE coreguard.runs SET status = ${errors ? 'failed' : 'finished'}, finished_at = now(),
           error = ${errors ? `${errors} platform checks could not run` : null} WHERE id = ${runId}`;
  await notifyNewCritical(ctx, runId, null);
}
