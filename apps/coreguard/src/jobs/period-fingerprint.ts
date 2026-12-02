/** Verifies months closed since the last such run (CG-S03). The nightly full sweep verifies every closed month. */
import type { Ctx } from '../db';
import { inTenant, listTenants, startCompanyRun } from './sentinel-sweep';

export async function periodFingerprint(ctx: Ctx): Promise<void> {
  const [last] = await ctx.writer`
    SELECT COALESCE(max(started_at) - interval '1 minute', now() - interval '1 day')::text AS since
      FROM coreguard.runs WHERE kind = 'period_fingerprint'`;
  const closed = `SELECT 1 FROM period_locks WHERE tenant_id = $1 AND status = 'locked' AND locked_at > $2::text::timestamptz LIMIT 1`;
  const due: string[] = [];
  for (const id of await listTenants(ctx)) {
    if ((await inTenant(ctx, id, closed, [String(last!.since)])).length) due.push(id);
  }
  if (due.length) await startCompanyRun(ctx, 'period_fingerprint', 'schedule', due, ['CG-S03']);
}
