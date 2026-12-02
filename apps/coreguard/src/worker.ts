/** The running worker: heartbeat every 30 s, schedule and requests every 5 s, and `concurrency` job loops. */
import { randomUUID } from 'node:crypto';
import type { Ctx } from './db';
import { beat } from './heartbeat';
import { certificateImport } from './jobs/certificate-import';
import { freshness } from './jobs/freshness';
import { guardsPresence } from './jobs/guards-presence';
import { notify } from './jobs/notify';
import { periodFingerprint } from './jobs/period-fingerprint';
import { claim, complete, fail, reclaimLost, type Job, type JobKind } from './jobs/queue';
import { retention } from './jobs/retention';
import { settleRuns } from './jobs/runs';
import { enqueueBoot, enqueueDue, pickRequests } from './jobs/scheduler';
import { sentinelSweep } from './jobs/sentinel-sweep';
import { sentinelTenant } from './jobs/sentinel-tenant';

const HANDLERS: Record<JobKind, (ctx: Ctx, job: Job) => Promise<void>> = {
  'sentinel-sweep': sentinelSweep,
  'sentinel-tenant': sentinelTenant,
  'guards-presence': guardsPresence,
  'period-fingerprint': periodFingerprint,
  freshness,
  retention,
  notify,
  'certificate-import': (ctx) => certificateImport(ctx),
};

const text = (error: unknown) => (error instanceof Error ? error.message || (error as { code?: string }).code || error.name : String(error));

/** Runs one waiting job. Returns its kind, or null when none was waiting. */
export async function runNextJob(ctx: Ctx, lockedBy: string, active: Set<string> = new Set()): Promise<JobKind | null> {
  const job = await claim(ctx.writer, lockedBy);
  if (!job) return null;
  active.add(job.id);
  try {
    const handler = HANDLERS[job.kind];
    if (!handler) throw new Error(`Unknown job kind ${job.kind}`);
    await handler(ctx, job);
    await complete(ctx.writer, job, lockedBy);
  } catch (error) {
    ctx.log(`job ${job.id} ${job.kind}, attempt ${job.attempts}: ${text(error)}`);
    await fail(ctx.writer, job, lockedBy, text(error));
  } finally {
    active.delete(job.id);
  }
  if (job.kind === 'sentinel-tenant') await settleRuns(ctx.writer);
  return job.kind;
}

export function startWorker(ctx: Ctx, info: Record<string, unknown> = {}) {
  const bootId = randomUUID();
  const lockedBy = `${ctx.config.workerId}:${bootId}`;
  const startedAt = new Date();
  const active = new Set<string>();
  const handled = new Set<string>();
  const stop = new AbortController();
  let booted = false;

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      if (stop.signal.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        stop.signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      stop.signal.addEventListener('abort', done);
    });
  /** Repeats until stopped; the body returns its pause. A database restart is logged and retried, never fatal. */
  const loop = async (name: string, body: () => Promise<number>) => {
    while (!stop.signal.aborted) {
      let wait = 5000;
      try {
        wait = await body();
      } catch (error) {
        ctx.log(`${name}: ${text(error)}`);
      }
      await pause(wait);
    }
  };

  const loops = [
    loop('heartbeat', async () => {
      await beat(ctx, startedAt, [...active][0] ?? null, info);
      return 30_000;
    }),
    loop('schedule', async () => {
      await reclaimLost(ctx.writer, ctx.config.workerId, lockedBy, [...active]);
      if (!booted) {
        await enqueueBoot(ctx, bootId);
        booted = true;
      }
      await enqueueDue(ctx, handled);
      await pickRequests(ctx);
      await settleRuns(ctx.writer);
      return 5000;
    }),
    ...Array.from({ length: ctx.config.concurrency }, (_, i) =>
      loop(`jobs ${i + 1}`, async () => {
        const kind = await runNextJob(ctx, lockedBy, active);
        return kind === 'sentinel-tenant' ? 200 : kind ? 0 : 1000;
      }),
    ),
  ];
  return {
    /** Lets running jobs finish, then returns. */
    stop: async () => {
      stop.abort();
      await Promise.all(loops);
    },
  };
}
