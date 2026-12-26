import 'server-only';
import { randomUUID } from 'node:crypto';
import { pgClient, tenantAccessState, withTenantContext, db } from '@bookone/db';
import { nextRelease, releaseMonthFor, releaseRuns, schedules } from '@/lib/deferred-revenue';

/**
 * Releases earned revenue by itself for companies that chose it (Company → Sales settings, "Release: automatically"), in the name of the
 * person who chose it. A month somebody undid waits for a person. Several web processes may run this: the lock in releaseMonthFor and guard
 * G21 let each month through once.
 */
const EVERY_MS = 6 * 60 * 60_000;
const g = globalThis as { __bookoneDeferredAuto?: boolean };

export async function releaseDueForCompany(tenantId: string, userId: string): Promise<number> {
  return withTenantContext(tenantId, async () => {
    let done = 0;
    for (;;) {
      const next = nextRelease(await schedules(tenantId));
      if (!next.month || !next.ready || (await releaseRuns(tenantId)).some((r) => r.undone && r.month === next.month)) return done;
      const month = next.month;
      await db().transaction(() => releaseMonthFor({ tenantId, userId }, { month, operationKey: `deferred-auto-${randomUUID()}` }));
      done += 1;
    }
  });
}

export async function runDeferredAutoOnce(): Promise<number> {
  const due = await pgClient()<{ tenant_id: string; user_id: string }[]>`SELECT tenant_id, user_id FROM bookone_deferred_auto_tenants()`;
  let done = 0;
  for (const { tenant_id, user_id } of due) {
    // A read-only or suspended company waits until it is active again.
    if ((await tenantAccessState(tenant_id).catch(() => 'read_only' as const)) !== 'full') continue;
    try {
      done += await releaseDueForCompany(tenant_id, user_id);
    } catch (error) {
      // A closed month, for example: the screen and the dashboard still show what waits.
      console.warn('[deferred-revenue]', tenant_id, error instanceof Error ? error.message : error);
    }
  }
  return done;
}

export function startDeferredAuto(): void {
  if (g.__bookoneDeferredAuto || process.env.NEXT_PHASE === 'phase-production-build') return;
  g.__bookoneDeferredAuto = true;
  const run = () => void runDeferredAutoOnce().catch((error) => console.warn('[deferred-revenue]', error instanceof Error ? error.message : error));
  setTimeout(run, 60_000).unref();
  setInterval(run, EVERY_MS).unref();
}
