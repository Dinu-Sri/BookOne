/** coreguard.runs rows: start one, and close company runs once all their jobs have ended. */
import type postgres from 'postgres';
import type { Identity } from '../config';

export type RunKind = 'sentinel_full' | 'sentinel_incremental' | 'sentinel_tenant' | 'guards' | 'period_fingerprint';
export type Trigger = 'schedule' | 'deploy' | 'request' | 'boot';

export async function startRun(
  sql: postgres.Sql | postgres.TransactionSql,
  identity: Identity,
  kind: RunKind,
  trigger: Trigger,
  requestedBy: string | null = null,
): Promise<string> {
  const [row] = await sql`
    INSERT INTO coreguard.runs (kind, trigger, requested_by, product_version, product_sha, coreguard_version, ruleset_hash)
    VALUES (${kind}, ${trigger}, ${requestedBy}, ${identity.productVersion}, ${identity.productSha}, ${identity.coreguardVersion}, ${identity.rulesetHash})
    RETURNING id`;
  return String(row!.id);
}

/** Platform runs (guards, freshness) close themselves; company runs close when no job of theirs is left. */
export async function settleRuns(writer: postgres.Sql): Promise<void> {
  await writer`
    WITH ended AS (
      SELECT r.id, count(j.id) FILTER (WHERE j.status = 'dead') AS dead, count(j.id) AS companies
        FROM coreguard.runs r LEFT JOIN coreguard.jobs j ON j.kind = 'sentinel-tenant' AND j.payload->>'runId' = r.id::text
       WHERE r.status = 'running' AND r.kind NOT IN ('guards', 'lab')
       GROUP BY r.id
      HAVING count(j.id) FILTER (WHERE j.status IN ('queued', 'running', 'failed')) = 0
    )
    UPDATE coreguard.runs r
       SET status = CASE WHEN e.dead > 0 THEN 'failed' ELSE 'finished' END, finished_at = now(),
           stats = jsonb_build_object('companies', e.companies, 'failed', e.dead),
           error = CASE WHEN e.dead > 0 THEN e.dead || ' companies could not be checked' END
      FROM ended e WHERE r.id = e.id`;
}
