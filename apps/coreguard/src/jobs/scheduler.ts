/** Schedule (guide §6.8.3, Asia/Colombo) and "Run check now" requests. Each slot is enqueued once, also across restarts. */
import type { Ctx } from '../db';
import { enqueue, enqueueSlot, type JobKind } from './queue';

type When = { everyMinutes: number } | { dailyAt: string; weekday?: number };
export type Entry = { name: string; kind: JobKind; when: When; payload?: Record<string, unknown>; priority: number };

export const SCHEDULE: readonly Entry[] = [
  { name: 'incremental', kind: 'sentinel-sweep', when: { everyMinutes: 15 }, payload: { mode: 'incremental' }, priority: 90 },
  { name: 'full', kind: 'sentinel-sweep', when: { dailyAt: '01:30' }, payload: { mode: 'full' }, priority: 80 },
  { name: 'guards', kind: 'guards-presence', when: { everyMinutes: 60 }, priority: 20 },
  { name: 'fingerprint', kind: 'period-fingerprint', when: { everyMinutes: 15 }, priority: 90 },
  { name: 'digest', kind: 'notify', when: { dailyAt: '08:00' }, priority: 30 },
  { name: 'freshness', kind: 'freshness', when: { everyMinutes: 5 }, priority: 20 },
  { name: 'retention', kind: 'retention', when: { dailyAt: '03:30', weekday: 0 }, priority: 100 },
];

const COLOMBO_MS = 330 * 60_000; // UTC+05:30, no daylight saving
const DAY_MS = 86_400_000;

/** The latest slot that has begun, as a stable Colombo time label. */
export function currentSlot(entry: Entry, now: Date): string {
  const local = now.getTime() + COLOMBO_MS;
  let start: number;
  if ('everyMinutes' in entry.when) {
    const step = entry.when.everyMinutes * 60_000;
    start = Math.floor(local / step) * step;
  } else {
    const [h, m] = entry.when.dailyAt.split(':').map(Number) as [number, number];
    start = Math.floor(local / DAY_MS) * DAY_MS + (h * 60 + m) * 60_000;
    while (start > local || (entry.when.weekday !== undefined && new Date(start).getUTCDay() !== entry.when.weekday)) start -= DAY_MS;
  }
  return `${entry.name}:${new Date(start).toISOString().slice(0, 16)}`;
}

/** `handled` holds the last slots of this process, so the job table is asked only when a new one begins. */
export async function enqueueDue(ctx: Ctx, handled: Set<string>, now = new Date()): Promise<void> {
  for (const entry of SCHEDULE) {
    const slot = currentSlot(entry, now);
    if (handled.has(slot)) continue;
    await enqueueSlot(ctx.writer, entry.kind, slot, entry.payload ?? {}, entry.priority);
    for (const old of handled) if (old.startsWith(`${entry.name}:`)) handled.delete(old);
    handled.add(slot);
  }
}

export async function enqueueBoot(ctx: Ctx, bootId: string): Promise<void> {
  const deployed = await enqueueSlot(ctx.writer, 'guards-presence', `deploy:${ctx.identity.productSha}`, { trigger: 'deploy' }, 10);
  if (!deployed) await enqueueSlot(ctx.writer, 'guards-presence', `boot:${bootId}`, { trigger: 'boot' }, 10);
  await enqueueSlot(ctx.writer, 'certificate-import', `boot:${bootId}`, {}, 10);
}

/** Requests from the Health check screen. Lab requests stay unpicked: the lab runs in CI (CHG-20261202-coreguard-step-6). */
export async function pickRequests(ctx: Ctx): Promise<void> {
  await ctx.writer.begin(async (tx) => {
    const rows = await tx`SELECT id, scope, tenant_id, requested_by FROM coreguard.run_requests
                           WHERE picked_at IS NULL AND scope IN ('all', 'tenant', 'guards') ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED`;
    for (const r of rows) {
      const payload = { trigger: 'request', requestedBy: String(r.requested_by) };
      let jobId: string;
      if (r.scope === 'tenant' && r.tenant_id) {
        jobId = await enqueue(tx, 'sentinel-sweep', { ...payload, mode: 'full', tenantId: String(r.tenant_id) }, { priority: 10 });
      } else {
        jobId = await enqueue(tx, 'guards-presence', payload, { priority: 10 });
        if (r.scope === 'all') jobId = await enqueue(tx, 'sentinel-sweep', { ...payload, mode: 'full' }, { priority: 10 });
      }
      await tx`UPDATE coreguard.run_requests SET picked_at = now(), job_id = ${jobId} WHERE id = ${r.id}`;
    }
  });
}
