/** One run over many companies: the run row and one sentinel-tenant job per company, in one transaction. */
import type { Ctx } from '../db';
import { enqueue, type Job } from './queue';
import { startRun, type RunKind, type Trigger } from './runs';

/** Ledger, document and stock tables whose new rows make a company due for the incremental checks. */
const WATCHED = ['transactions', 'journal_entries', 'journal_lines', 'settlement_allocations', 'business_documents', 'inventory_movements'];

export async function listTenants(ctx: Ctx): Promise<string[]> {
  return (await ctx.monitor`SELECT id FROM coreguard.list_tenants() ORDER BY id`).map((r) => String(r.id));
}

/** A read in the company's context (row-level security). $1 is the company. */
export async function inTenant<T>(ctx: Ctx, tenantId: string, query: string, params: string[]): Promise<T[]> {
  return (await ctx.monitor.begin('read only', async (tx) => {
    await tx`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`;
    return tx.unsafe(query, [tenantId, ...params]);
  })) as unknown as T[];
}

async function changedTenants(ctx: Ctx): Promise<string[]> {
  const rows = await ctx.writer`SELECT tenant_id, max(watermark)::text AS w FROM coreguard.tenant_runs WHERE watermark IS NOT NULL GROUP BY tenant_id`;
  const marks = new Map(rows.map((r) => [String(r.tenant_id), String(r.w)]));
  const changed = WATCHED.map((t) => `EXISTS (SELECT 1 FROM ${t} WHERE tenant_id = $1 AND created_at > $2::text::timestamptz)`).join(' OR ');
  const due: string[] = [];
  for (const id of await listTenants(ctx)) {
    const [row] = await inTenant<{ changed: boolean }>(ctx, id, `SELECT ${changed} AS changed`, [marks.get(id) ?? '-infinity']);
    if (row?.changed) due.push(id);
  }
  return due;
}

export async function startCompanyRun(
  ctx: Ctx,
  kind: RunKind,
  trigger: Trigger,
  tenants: readonly string[],
  checks: 'full' | 'incremental' | string[],
  opts: { requestedBy?: string | null; priority?: number } = {},
): Promise<void> {
  await ctx.writer.begin(async (tx) => {
    const runId = await startRun(tx, ctx.identity, kind, trigger, opts.requestedBy ?? null);
    for (const tenantId of tenants) await enqueue(tx, 'sentinel-tenant', { runId, tenantId, checks }, { priority: opts.priority ?? 100 });
  });
}

export async function sentinelSweep(ctx: Ctx, job: Job): Promise<void> {
  const p = job.payload as { mode: 'full' | 'incremental'; trigger?: Trigger; requestedBy?: string; tenantId?: string };
  const trigger = p.trigger ?? 'schedule';
  const opts = { requestedBy: p.requestedBy ?? null, priority: trigger === 'request' ? 10 : 100 };
  if (p.tenantId) return startCompanyRun(ctx, 'sentinel_tenant', trigger, [p.tenantId], 'full', opts);
  if (p.mode === 'full') {
    const [w] = await ctx.writer`SELECT coreguard.expire_waivers() AS n`;
    if (w!.n) ctx.log(`${w!.n} waivers expired; their findings are open again`);
    return startCompanyRun(ctx, 'sentinel_full', trigger, await listTenants(ctx), 'full', opts);
  }
  const due = await changedTenants(ctx);
  if (due.length) await startCompanyRun(ctx, 'sentinel_incremental', trigger, due, 'incremental');
}
