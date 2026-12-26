/**
 * Email (guide §6.8.3): a new critical finding at once, at most one per company per hour, and a digest at 08:00.
 * Off unless COREGUARD_NOTIFY_EMAILS and RESEND_API_KEY are set. Acknowledged findings are not mailed again.
 * Mails hold counts and company names, never customer names or amounts.
 */
import type { Ctx } from '../db';
import { enqueue, type Job } from './queue';

export async function notifyNewCritical(ctx: Ctx, runId: string, tenantId: string | null): Promise<void> {
  const key = tenantId ?? 'platform';
  await ctx.writer.begin(async (tx) => {
    const [fresh] = await tx`SELECT 1 FROM coreguard.findings WHERE first_seen_run = ${runId} AND severity = 'critical' AND status = 'open'
                               AND tenant_id IS NOT DISTINCT FROM ${tenantId}::uuid LIMIT 1`;
    if (!fresh) return;
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`coreguard.notify:${key}`}))`;
    const [last] = await tx`SELECT status, run_after + interval '1 hour' AS next FROM coreguard.jobs
                             WHERE kind = 'notify' AND payload->>'key' = ${key} ORDER BY id DESC LIMIT 1`;
    if (last && (last.status === 'queued' || last.status === 'failed')) return; // the waiting mail will include it
    const next = last ? (last.next as Date) : null;
    await enqueue(tx, 'notify', { key }, { priority: 30, runAfter: next && next.getTime() > Date.now() ? next : undefined });
  });
}

async function send(ctx: Ctx, subject: string, text: string, idempotencyKey: string): Promise<void> {
  const { notifyEmails, resendKey, emailFrom } = ctx.config;
  if (!notifyEmails.length || !resendKey) {
    ctx.log('email is off; a CoreGuard message was not sent');
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${resendKey}`, 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
    body: JSON.stringify({ from: emailFrom, to: notifyEmails, subject, text }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Email was refused: HTTP ${res.status}`);
}

export async function notify(ctx: Ctx, job: Job): Promise<void> {
  const key = (job.payload as { key?: string }).key;
  const rows = await ctx.writer`
    SELECT tenant_id, count(*) FILTER (WHERE severity = 'critical')::int AS critical, count(*) FILTER (WHERE severity = 'high')::int AS high,
           count(*) FILTER (WHERE severity IN ('warning', 'info'))::int AS warning
      FROM coreguard.findings WHERE status = 'open' AND acknowledged_at IS NULL GROUP BY tenant_id`;
  const names = new Map((await ctx.monitor`SELECT id, name FROM coreguard.list_tenants()`).map((r) => [String(r.id), String(r.name)]));
  const nameOf = (id: unknown) => (id ? (names.get(String(id)) ?? 'A removed company') : 'BookOne server');
  const line = (r: (typeof rows)[number]) => `${nameOf(r.tenant_id)}: ${r.critical} critical, ${r.high} high, ${r.warning} warnings`;
  const footer = '\n\nOpen Control Room > Health check in BookOne to see them.';
  if (key) {
    const row = rows.find((r) => String(r.tenant_id ?? 'platform') === key);
    if (!row?.critical) return; // fixed or acknowledged meanwhile
    if (!row.tenant_id) {
      // About BookOne itself: the findings hold no company data, so the mail can say what is wrong.
      const what = await ctx.writer`SELECT message FROM coreguard.findings WHERE tenant_id IS NULL AND severity = 'critical' AND status = 'open' AND acknowledged_at IS NULL ORDER BY id LIMIT 5`;
      await send(ctx, 'CoreGuard: BookOne needs attention', what.map((w) => String(w.message)).join('\n') + footer, `coreguard-job-${job.id}`);
      return;
    }
    await send(ctx, `CoreGuard: books disagree - ${nameOf(row.tenant_id)}`, line(row) + footer, `coreguard-job-${job.id}`);
    return;
  }
  if (rows.length) await send(ctx, 'CoreGuard daily summary', rows.map(line).join('\n') + footer, `coreguard-job-${job.id}`);
}
