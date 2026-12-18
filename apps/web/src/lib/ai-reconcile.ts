import 'server-only';

/**
 * Runs the reconciliation agent in the background (docs/AI_AGENTS_DESIGN.md section 5). One run per reconciliation; it acts
 * as the company's agent principal `bookone-agent:reconcile`, records each step, saves progress for the Tasks tab, and
 * counts its cost in the month's AI use. It only suggests: the tools in ai-reconcile-tools.ts write AI cases a person
 * confirms, and guard G24 refuses anything else.
 */
import { pgClient, withTenantContext } from '@bookone/db';
import { runAgent, ZERO_USAGE, type RunResult } from '@bookone/ai';
import { reconcileSystem } from '@/lib/ai-prompts';
import {
  countOpenLines,
  reconcileTools,
  type ReconProgress,
  type ReconRunContext,
} from '@/lib/ai-reconcile-tools';
import {
  AI_BLOCK_MESSAGE,
  addMonthUsage,
  finishRun,
  loadAiState,
  modelsForRole,
  reconcileBlock,
  recordStep,
  remainingUsd,
  startRun,
  type AiState,
} from '@/lib/ai-runtime';

/** A reconciliation run's limits: enough for a month of a busy account, small enough to stop a loop early. */
export const RECON_LIMITS = { maxSteps: 40, maxMs: 15 * 60_000, maxCostUsd: 3 } as const;
/** A run still "running" after this long was cut off by a server restart. */
const STALE_MINUTES = 20;

/** Runs of this server process, so Stop can cut a run short. */
const controllers = new Map<string, AbortController>();

export type ReconStartResult = { ok: true; runId: string } | { ok: false; error: string; status: number };

export type ReconTask = {
  runId: string;
  sessionId: string;
  bank: string;
  period: string;
  status: 'running' | 'done' | 'stopped' | 'failed' | 'over_budget';
  trigger: string;
  startedAt: string;
  finishedAt: string | null;
  progress: ReconProgress;
  costLkr: number;
  error: string | null;
  shadow: boolean;
};

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

const EMPTY: ReconProgress = { total: 0, done: 0, suggested: 0, rules: 0, shadow: 0, byKind: {} };

function periodLabel(from: string, to: string): string {
  const f = new Date(`${from}T12:00:00Z`);
  const t = new Date(`${to}T12:00:00Z`);
  const fmt = (d: Date, withYear: boolean) =>
    d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  return `${fmt(f, f.getUTCFullYear() !== t.getUTCFullYear())} – ${fmt(t, true)}`;
}

/** Marks reconcile runs left "running" by a restart as failed, so a new run can start. */
async function closeStaleReconRuns(tenantId: string): Promise<void> {
  await withTenantContext(tenantId, () =>
    pgClient()`
      UPDATE ai_runs SET status = 'failed', error = 'The server restarted before the run finished.', finished_at = now()
       WHERE tenant_id = ${tenantId} AND agent = 'reconcile' AND status = 'running'
         AND started_at < now() - make_interval(mins => ${STALE_MINUTES})`,
  );
}

/**
 * Starts the agent on one reconciliation. Checks are done here, the run happens in the background; the caller gets the
 * run id at once.
 */
export async function startReconcile(input: {
  tenantId: string;
  userId: string;
  sessionId: string;
  canRun: boolean;
  trigger: 'button' | 'import';
}): Promise<ReconStartResult> {
  const { tenantId, userId, sessionId } = input;
  await closeStaleReconRuns(tenantId);
  const prep = await withTenantContext(tenantId, async () => {
    const state = await loadAiState(tenantId);
    const block = reconcileBlock(state, { canRun: input.canRun });
    if (block) return { error: AI_BLOCK_MESSAGE[block], status: block === 'over_budget' || block === 'no_credits' ? 402 : 403 } as const;
    const q = pgClient();
    const [s] = await q<
      { id: string; status: string; period_from: string; period_to: string; bank_account_id: string; code: string; name: string }[]
    >`
      SELECT s.id, s.status, s.period_from, s.period_to, s.bank_account_id, a.code, a.name
        FROM bank_reconciliation_sessions s JOIN accounts a ON a.id = s.bank_account_id
       WHERE s.id = ${sessionId} AND s.tenant_id = ${tenantId} AND s.voided_at IS NULL`;
    if (!s) return { error: 'That reconciliation was not found.', status: 404 } as const;
    if (s.status === 'reconciled' || s.status === 'closed') return { error: 'This reconciliation is finished. Reopen it first.', status: 409 } as const;
    const [busy] = await q<{ id: string }[]>`
      SELECT id FROM ai_runs WHERE recon_session_id = ${sessionId} AND status = 'running' LIMIT 1`;
    if (busy) return { error: 'The agent is already working on this reconciliation.', status: 409 } as const;
    const [company] = await q<{ name: string; currency: string | null; tz: string | null }[]>`
      SELECT t.name, cp.base_currency AS currency, cp.timezone AS tz
        FROM tenants t LEFT JOIN company_profiles cp ON cp.tenant_id = t.id WHERE t.id = ${tenantId} LIMIT 1`;
    const models = await modelsForRole('reconcile', state);
    const fallback = models.specs.length ? models : await modelsForRole('main', state);
    if (!fallback.specs.length) return { error: AI_BLOCK_MESSAGE.no_model, status: 503 } as const;
    return { state, session: s, company, specs: fallback.specs } as const;
  });
  if ('error' in prep) return { ok: false, error: prep.error!, status: prep.status! };
  const { state, session, company, specs } = prep;

  const ctx: ReconRunContext = {
    tenantId,
    runId: '',
    sessionId,
    bankAccountId: session.bank_account_id,
    bankCode: session.code,
    bankName: session.name,
    periodFrom: session.period_from,
    periodTo: session.period_to,
    shadow: state.settings.reconcileShadow,
    progress: { ...EMPTY, byKind: {} },
  };
  ctx.progress.total = await countOpenLines(ctx);
  if (ctx.progress.total === 0) return { ok: false, error: 'Every bank line already has a match or a decision. Nothing for the agent to do.', status: 409 };

  let runId: string;
  try {
    runId = await startRun({
      tenantId,
      sessionId: null,
      agent: 'reconcile',
      userId,
      trigger: input.trigger,
      principal: 'bookone-agent:reconcile',
      reconSessionId: sessionId,
    });
  } catch (e) {
    // ai_runs_one_recon_uq: another request started a run a moment ago.
    if (String((e as { code?: string }).code) === '23505') return { ok: false, error: 'The agent is already working on this reconciliation.', status: 409 };
    throw e;
  }
  ctx.runId = runId;
  ctx.onProgress = (p) => saveProgress(tenantId, runId, p);
  await saveProgress(tenantId, runId, ctx.progress);

  const controller = new AbortController();
  controllers.set(runId, controller);
  const today = new Intl.DateTimeFormat('en-GB', { timeZone: company?.tz || 'Asia/Colombo', day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(),
  );
  const system = reconcileSystem({
    company: company?.name ?? 'this company',
    currency: company?.currency || 'LKR',
    today,
    bank: `${session.name} (${session.code})`,
    period: periodLabel(session.period_from, session.period_to),
    shadow: ctx.shadow,
  });
  void execute({ state, ctx, specs, system, controller }).finally(() => controllers.delete(runId));
  return { ok: true, runId };
}

async function saveProgress(tenantId: string, runId: string, p: ReconProgress): Promise<void> {
  await withTenantContext(tenantId, () =>
    pgClient()`UPDATE ai_runs SET progress = ${JSON.stringify(p)}::jsonb WHERE id = ${runId}`,
  ).catch((e) => console.error('[ai-reconcile] progress', e));
}

async function execute(input: {
  state: AiState;
  ctx: ReconRunContext;
  specs: Awaited<ReturnType<typeof modelsForRole>>['specs'];
  system: string;
  controller: AbortController;
}): Promise<void> {
  const { state, ctx, specs, system, controller } = input;
  let modelCalls = 0;
  let result: RunResult;
  try {
    result = await runAgent({
      models: specs,
      system,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Reconcile the open items. ${ctx.progress.total} bank lines are open. Start with recon_open_items.`,
            },
          ],
        },
      ],
      tools: reconcileTools(ctx),
      signal: controller.signal,
      limits: { maxSteps: RECON_LIMITS.maxSteps, maxMs: RECON_LIMITS.maxMs, maxCostUsd: Math.min(remainingUsd(state), RECON_LIMITS.maxCostUsd) },
      onStep: (s) => {
        if (s.kind === 'model') modelCalls += 1;
        return recordStep(ctx.tenantId, ctx.runId, s).catch((e) => console.error('[ai-reconcile] step', e));
      },
    });
  } catch (e) {
    console.error('[ai-reconcile] run', e);
    result = { status: 'failed', messages: [], usage: ZERO_USAGE, costUsd: 0, steps: 0, fallbacks: 0, note: 'The agent stopped unexpectedly.' };
  }
  await saveProgress(ctx.tenantId, ctx.runId, ctx.progress);
  const costLkr = await finishRun(ctx.tenantId, ctx.runId, result, state.usdToLkr).catch((e) => {
    console.error('[ai-reconcile] finish', e);
    return 0;
  });
  await addMonthUsage({
    tenantId: ctx.tenantId,
    month: state.month,
    agent: 'reconcile',
    calls: modelCalls,
    usage: result.usage,
    costUsd: result.costUsd,
    costLkr,
  }).catch((e) => console.error('[ai-reconcile] usage', e));
}

/** Stops a run: at once if this server runs it, else (a restart, another server) it is marked stopped. */
export async function stopReconcile(tenantId: string, runId: string): Promise<boolean> {
  const c = controllers.get(runId);
  if (c) {
    c.abort(new Error('aborted'));
    return true;
  }
  const rows = await withTenantContext(tenantId, () =>
    pgClient()<{ id: string }[]>`
      UPDATE ai_runs SET status = 'stopped', error = 'aborted', finished_at = now()
       WHERE id = ${runId} AND tenant_id = ${tenantId} AND agent = 'reconcile' AND status = 'running' RETURNING id`,
  );
  return rows.length > 0;
}

/** The company's recent reconciliation runs for the Tasks tab, newest first. */
export async function listReconcileTasks(tenantId: string, opts: { sessionId?: string | null; limit?: number } = {}): Promise<ReconTask[]> {
  await closeStaleReconRuns(tenantId);
  const rows = await withTenantContext(tenantId, () =>
    pgClient()<
      {
        id: string;
        recon_session_id: string;
        status: ReconTask['status'];
        trigger: string;
        started_at: Date | string;
        finished_at: Date | string | null;
        progress: ReconProgress | null;
        cost_lkr: string;
        error: string | null;
        code: string;
        name: string;
        period_from: string;
        period_to: string;
        shadow: boolean;
      }[]
    >`
      SELECT r.id, r.recon_session_id, r.status, r.trigger, r.started_at, r.finished_at, r.progress, r.cost_lkr, r.error,
             a.code, a.name, s.period_from, s.period_to,
             EXISTS (SELECT 1 FROM ai_recon_shadow x WHERE x.run_id = r.id) AS shadow
        FROM ai_runs r
        JOIN bank_reconciliation_sessions s ON s.id = r.recon_session_id
        JOIN accounts a ON a.id = s.bank_account_id
       WHERE r.tenant_id = ${tenantId} AND r.agent = 'reconcile'
         AND (${opts.sessionId ?? null}::uuid IS NULL OR r.recon_session_id = ${opts.sessionId ?? null}::uuid)
       ORDER BY r.started_at DESC
       LIMIT ${opts.limit ?? 20}`,
  );
  return rows.map((r) => ({
    runId: r.id,
    sessionId: r.recon_session_id,
    bank: `${r.name} (${r.code})`,
    period: periodLabel(r.period_from, r.period_to),
    status: r.status,
    trigger: r.trigger,
    startedAt: iso(r.started_at),
    finishedAt: r.finished_at ? iso(r.finished_at) : null,
    progress: { ...EMPTY, ...(r.progress ?? {}) },
    costLkr: Number(r.cost_lkr),
    error: r.error,
    shadow: r.shadow,
  }));
}
