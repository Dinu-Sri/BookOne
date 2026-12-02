import type { Ctx } from './db';

export async function beat(ctx: Ctx, startedAt: Date, currentJob: string | null, info: Record<string, unknown>): Promise<void> {
  const i = ctx.identity;
  await ctx.writer`
    INSERT INTO coreguard.heartbeats (worker_id, product_version, product_sha, coreguard_version, started_at, last_beat_at, current_job, info)
    VALUES (${ctx.config.workerId}, ${i.productVersion}, ${i.productSha}, ${i.coreguardVersion}, ${startedAt}, now(), ${currentJob}, ${JSON.stringify(info)}::text::jsonb)
    ON CONFLICT (worker_id) DO UPDATE SET product_version = EXCLUDED.product_version, product_sha = EXCLUDED.product_sha,
      coreguard_version = EXCLUDED.coreguard_version, started_at = EXCLUDED.started_at, last_beat_at = EXCLUDED.last_beat_at,
      current_job = EXCLUDED.current_job, info = EXCLUDED.info`;
}
