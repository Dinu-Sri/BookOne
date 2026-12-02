/**
 * Per-company Sentinel run (guide §6.8.2).
 *
 * Monitor connection: one REPEATABLE READ READ ONLY snapshot for all checks, tenant context set, each check in a
 * SAVEPOINT with a statement timeout (an error becomes outcome 'error', never a finding change).
 * Writer connection (optional): one transaction that records every result ONLY through
 * coreguard.record_check_result(), reads coreguard.tenant_status() and inserts coreguard.tenant_runs.
 * If the monitor connection dies, the company is 'check_failed' and nothing is recorded.
 */
import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import { formatCents } from '../money';
import type { CheckDefinition, CheckSeverity } from '../types';

export type CheckOutcome = 'passed' | 'violations' | 'error' | 'not_applicable';

export type FindingRow = {
  fp: string;
  severity: CheckSeverity;
  difference_cents: string | null;
  subject: Record<string, unknown>;
  message: string;
  revision: number;
};

export type CheckResult = {
  checkId: string;
  outcome: CheckOutcome;
  error: string | null;
  findings: FindingRow[];
  durationMs: number;
};

export type TenantRunResult = {
  tenantId: string | null;
  status: 'green' | 'amber' | 'known_gaps' | 'red' | 'check_failed' | 'not_recorded';
  results: CheckResult[];
  startedAt: string;
  finishedAt: string;
};

export type TenantContext = { modules?: Record<string, unknown> | null; costingMethod?: string | null };

export function fingerprint(checkId: string, tenantId: string | null, subjectKey: string): string {
  return createHash('sha256').update(`${checkId}|${tenantId ?? 'platform'}|${subjectKey}`).digest('hex');
}

/** Whether a check applies to a company (modules and costing method). */
export function applies(check: CheckDefinition, ctx: TenantContext): boolean {
  const when = check.appliesWhen;
  if (!when) return true;
  if (when.modules?.length) {
    const mods = ctx.modules ?? {};
    if (!when.modules.some((m) => Boolean((mods as Record<string, unknown>)[m]))) return false;
  }
  if (when.costingMethods?.length) {
    const method = (ctx.costingMethod ?? 'last') as 'last' | 'average' | 'fifo';
    if (!when.costingMethods.includes(method)) return false;
  }
  return true;
}

function toFindingRows(check: CheckDefinition, tenantId: string | null, rows: Array<Record<string, unknown>>): FindingRow[] {
  return rows.map((row) => {
    const f = check.toFinding(row);
    return {
      fp: fingerprint(check.id, tenantId, check.subjectKey(row)),
      severity: f.severity ?? check.severity,
      difference_cents: f.differenceCents === undefined ? null : f.differenceCents.toString(),
      subject: f.subject,
      message: f.message,
      revision: check.revision,
    };
  });
}

/** Run the given checks for one company (or, with tenantId null, the platform checks) on the monitor connection. */
export async function runChecks(
  monitor: postgres.Sql,
  tenantId: string | null,
  checks: readonly CheckDefinition[],
  ctx: TenantContext = {},
  opts: { statementTimeout?: string } = {},
): Promise<CheckResult[]> {
  const timeout = opts.statementTimeout ?? '60s';
  const results: CheckResult[] = [];
  const reserved = await monitor.reserve();
  try {
    await reserved.unsafe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await reserved.unsafe(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId ?? '']);
    for (const check of checks) {
      const started = Date.now();
      if (tenantId && !applies(check, ctx)) {
        results.push({ checkId: check.id, outcome: 'not_applicable', error: null, findings: [], durationMs: 0 });
        continue;
      }
      await reserved.unsafe('SAVEPOINT cg_check');
      try {
        await reserved.unsafe(`SET LOCAL statement_timeout = '${timeout.replace(/'/g, '')}'`);
        const rows = (check.scope === 'tenant'
          ? await reserved.unsafe(check.sql, [tenantId])
          : await reserved.unsafe(check.sql)) as unknown as Array<Record<string, unknown>>;
        await reserved.unsafe('RELEASE SAVEPOINT cg_check');
        const findings = toFindingRows(check, tenantId, rows);
        results.push({ checkId: check.id, outcome: findings.length ? 'violations' : 'passed', error: null, findings, durationMs: Date.now() - started });
      } catch (error) {
        await reserved.unsafe('ROLLBACK TO SAVEPOINT cg_check');
        results.push({
          checkId: check.id,
          outcome: 'error',
          error: error instanceof Error ? error.message : String(error),
          findings: [],
          durationMs: Date.now() - started,
        });
      }
    }
    await reserved.unsafe('COMMIT');
  } catch (error) {
    try {
      await reserved.unsafe('ROLLBACK');
    } catch {
      // connection gone
    }
    throw error;
  } finally {
    reserved.release();
  }
  return results;
}

/** Record results through coreguard.record_check_result() and the company status (writer connection). */
export async function recordRun(
  writer: postgres.Sql,
  runId: string,
  tenantId: string | null,
  results: readonly CheckResult[],
  meta: { startedAt: Date; watermark?: Date | null },
): Promise<TenantRunResult['status']> {
  return writer.begin(async (tx) => {
    for (const r of results) {
      await tx.unsafe(`SELECT coreguard.record_check_result($1, $2, $3, $4, $5, $6::text::jsonb)`, [
        runId,
        tenantId,
        r.checkId,
        r.outcome,
        r.error,
        JSON.stringify(r.findings),
      ]);
    }
    if (!tenantId) return 'green' as const;
    const [row] = (await tx.unsafe(`SELECT coreguard.tenant_status($1, $2) AS status`, [tenantId, runId])) as unknown as Array<{
      status: TenantRunResult['status'];
    }>;
    const status = row?.status ?? 'check_failed';
    await tx.unsafe(
      `INSERT INTO coreguard.tenant_runs (run_id, tenant_id, status, checks_run, checks_error, duration_ms, watermark, started_at, finished_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, clock_timestamp())`,
      [
        runId,
        tenantId,
        status,
        results.filter((r) => r.outcome !== 'not_applicable').length,
        results.filter((r) => r.outcome === 'error').length,
        Date.now() - meta.startedAt.getTime(),
        meta.watermark ?? null,
        meta.startedAt,
      ],
    );
    return status;
  }) as Promise<TenantRunResult['status']>;
}

/** Load the company context that decides which checks apply. Uses SECURITY DEFINER coreguard.list_tenants(). */
export async function loadTenantContext(monitor: postgres.Sql, tenantId: string): Promise<TenantContext> {
  const reserved = await monitor.reserve();
  try {
    await reserved.unsafe('BEGIN READ ONLY');
    await reserved.unsafe(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
    const [tenant] = (await reserved.unsafe(`SELECT modules FROM coreguard.list_tenants() WHERE id = $1`, [tenantId])) as unknown as Array<{
      modules: Record<string, unknown> | null;
    }>;
    const [settings] = (await reserved.unsafe(
      `SELECT costing_method FROM inventory_settings WHERE tenant_id = $1 LIMIT 1`,
      [tenantId],
    )) as unknown as Array<{ costing_method: string }>;
    await reserved.unsafe('COMMIT');
    return { modules: tenant?.modules ?? null, costingMethod: settings?.costing_method ?? 'last' };
  } catch (error) {
    try {
      await reserved.unsafe('ROLLBACK');
    } catch {
      // ignore
    }
    throw error;
  } finally {
    reserved.release();
  }
}

/** Plain-text summary of one run (CLI and logs). */
export function summarize(result: TenantRunResult): string {
  const lines = [`${result.tenantId ?? 'platform'}: ${result.status}`];
  for (const r of result.results) {
    if (r.outcome === 'passed' || r.outcome === 'not_applicable') continue;
    if (r.outcome === 'error') {
      lines.push(`  ${r.checkId} ERROR ${r.error}`);
      continue;
    }
    for (const f of r.findings) {
      const diff = f.difference_cents ? ` (difference LKR ${formatCents(BigInt(f.difference_cents))})` : '';
      lines.push(`  ${r.checkId} [${f.severity}] ${f.message}${diff}`);
    }
  }
  return lines.join('\n');
}
