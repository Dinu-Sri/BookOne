/** Postgres job table (D16): enqueue, claim (SKIP LOCKED), complete, fail with backoff, dead after max_attempts. */
import type postgres from 'postgres';

export type JobKind =
  | 'sentinel-sweep'
  | 'sentinel-tenant'
  | 'guards-presence'
  | 'period-fingerprint'
  | 'freshness'
  | 'retention'
  | 'notify'
  | 'certificate-import';

export type Job = { id: string; kind: JobKind; payload: Record<string, unknown>; attempts: number; max_attempts: number };

type Db = postgres.Sql | postgres.TransactionSql;

export async function enqueue(
  sql: Db,
  kind: JobKind,
  payload: Record<string, unknown> = {},
  opts: { priority?: number; runAfter?: Date } = {},
): Promise<string> {
  const [row] = await sql`
    INSERT INTO coreguard.jobs (kind, payload, priority, run_after)
    VALUES (${kind}, ${JSON.stringify(payload)}::text::jsonb, ${opts.priority ?? 100}, COALESCE(${opts.runAfter ?? null}::timestamptz, now()))
    RETURNING id`;
  return String(row!.id);
}

/** Enqueue once per slot (e.g. "full:2026-12-02T01:30"), also across restarts. */
export async function enqueueSlot(writer: postgres.Sql, kind: JobKind, slot: string, payload: Record<string, unknown>, priority: number): Promise<boolean> {
  return (await writer.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('coreguard.schedule'))`;
    const [seen] = await tx`SELECT 1 FROM coreguard.jobs WHERE kind = ${kind} AND payload->>'slot' = ${slot} LIMIT 1`;
    if (seen) return false;
    await enqueue(tx, kind, { ...payload, slot }, { priority });
    return true;
  })) as boolean;
}

export async function claim(writer: postgres.Sql, lockedBy: string): Promise<Job | null> {
  const [row] = await writer`
    UPDATE coreguard.jobs SET status = 'running', attempts = attempts + 1, locked_by = ${lockedBy}, locked_at = now()
     WHERE id = (SELECT id FROM coreguard.jobs WHERE status IN ('queued', 'failed') AND run_after <= now()
                  ORDER BY priority, id FOR UPDATE SKIP LOCKED LIMIT 1)
    RETURNING id, kind, payload, attempts, max_attempts`;
  return row ? ({ ...row, id: String(row.id) } as Job) : null;
}

export async function complete(writer: postgres.Sql, job: Job, lockedBy: string): Promise<void> {
  await writer`UPDATE coreguard.jobs SET status = 'done', finished_at = now(), last_error = NULL
                WHERE id = ${job.id} AND status = 'running' AND locked_by = ${lockedBy}`;
}

/** 30 s, then 2 min, until the attempts are used up. */
export async function fail(writer: postgres.Sql, job: Job, lockedBy: string, error: string): Promise<void> {
  await writer`
    UPDATE coreguard.jobs
       SET status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'failed' END,
           finished_at = CASE WHEN attempts >= max_attempts THEN now() END,
           run_after = now() + interval '30 seconds' * power(4, attempts - 1), last_error = ${error.slice(0, 2000)}
     WHERE id = ${job.id} AND status = 'running' AND locked_by = ${lockedBy}`;
}

/** Jobs left 'running' by an earlier boot, or by this one when its result could not be saved (database restart). */
export async function reclaimLost(writer: postgres.Sql, workerId: string, lockedBy: string, active: readonly string[]): Promise<number> {
  const rows = await writer`
    UPDATE coreguard.jobs
       SET status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'failed' END,
           finished_at = CASE WHEN attempts >= max_attempts THEN now() END,
           run_after = now(), last_error = 'The worker stopped while this job was running.'
     WHERE status = 'running'
       AND ((starts_with(locked_by, ${`${workerId}:`}) AND locked_by <> ${lockedBy})
         OR (locked_by = ${lockedBy} AND locked_at < now() - interval '1 minute' AND NOT (id = ANY(string_to_array(${active.join(',')}, ',')::bigint[])))
         OR (locked_by <> ${lockedBy} AND locked_at < now() - interval '2 hours'))
    RETURNING id`;
  return rows.length;
}
