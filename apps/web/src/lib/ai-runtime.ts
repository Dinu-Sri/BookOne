import 'server-only';

/**
 * The company side of BookOne's AI (docs/AI_AGENTS_DESIGN.md sections 8 and 9): whether this person may use the assistant now,
 * which models answer a role for this company, its AI credits (migration 098) and the owner's monthly limit, and the records of a
 * run (runs, steps, messages, usage, the credits it was charged).
 *
 * Every database call here is short and runs in the company's own context (row-level security), never across a model call:
 * a run that waits on a model holds no database connection.
 */
import { createHash } from 'node:crypto';
import { pgClient, withTenantContext } from '@bookone/db';
import {
  costUsd as priceUsage,
  resolveRole,
  toLkr,
  type Block,
  type Message,
  type ModelSpec,
  type Provider,
  type Role,
  type RunResult,
  type StepRecord,
  type Unavailable,
  type Usage,
} from '@bookone/ai';
import { aiMonth } from '@/lib/ai-budget';
import { creditMeter, NO_CREDITS, readCredits, type AiCredits, type AiMeter, type MeterState } from '@/lib/ai-credits';
import { catalogModel, providerConfig, providerKey, roleLists, type ModelRow, type ProviderRow } from '@/lib/ai-catalog';
import { normalizeModules, type TenantModules } from '@/lib/platform-modules';

export type AiAgent = 'ask_books' | 'titles' | 'reconcile';

/** Why the assistant cannot answer right now, in words for the person asking. */
export type AiBlock =
  | 'platform_off'
  | 'module_off'
  | 'company_off'
  | 'ask_off'
  | 'no_permission'
  | 'personal'
  | 'over_budget'
  | 'no_credits'
  | 'no_model'
  | 'reconcile_off'
  | 'reconcile_no_permission';

export const AI_BLOCK_MESSAGE: Record<AiBlock, string> = {
  platform_off: 'The AI assistant is turned off for every company at the moment.',
  module_off: 'The AI module is not on for this company. BookOne support can turn it on.',
  company_off: 'AI is turned off for this company. The owner can turn it on in Company → AI Settings.',
  ask_off: 'Ask the books is turned off for this company. The owner can turn it on in Company → AI Settings.',
  no_permission: 'Your job does not include the AI assistant. Ask the owner to add it in Team → Jobs.',
  personal: 'The AI assistant is for business companies.',
  over_budget: "The owner's monthly AI limit is used up. It starts again next month, or the owner can raise it in Company → AI Settings.",
  no_credits: "You've used this month's AI credits. Buy more in Settings → Subscription, or wait until next month.",
  no_model: 'No AI model is ready to answer. BookOne support has been told.',
  reconcile_off: 'The reconciliation agent is turned off for this company. The owner can turn it on in Company → AI Settings.',
  reconcile_no_permission: 'Your job does not include running the reconciliation agent. Ask the owner to add it in Team → Jobs.',
};

export type AiCompanySettings = {
  enabled: boolean;
  askBooksEnabled: boolean;
  reconcileEnabled: boolean;
  /** Start the reconciliation agent after each statement import. */
  reconcileAfterImport: boolean;
  /** Shadow mode: the agent's suggestions are kept hidden and compared with what people confirm. */
  reconcileShadow: boolean;
  retentionDays: number | null;
  platformBudgetLkr: number | null;
  ownerBudgetLkr: number | null;
  roles: Partial<Record<Role, string[]>>;
  providerNoticeAt: string | null;
};

export type AiState = {
  tenantId: string;
  plan: string;
  /** Personal workspaces have no AI. */
  personal: boolean;
  month: string;
  platformEnabled: boolean;
  moduleOn: boolean;
  modules: TenantModules;
  settings: AiCompanySettings;
  usdToLkr: number;
  /** What this month's runs have cost, LKR (the owner's limit counts it). */
  usedLkr: number;
  /** The owner's monthly limit, LKR, or null for none. */
  limitLkr: number | null;
  credits: AiCredits;
  meter: AiMeter;
  budget: MeterState;
};

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

export const DEFAULT_COMPANY_AI: AiCompanySettings = {
  enabled: true,
  askBooksEnabled: true,
  reconcileEnabled: true,
  reconcileAfterImport: false,
  reconcileShadow: false,
  retentionDays: 90,
  platformBudgetLkr: null,
  ownerBudgetLkr: null,
  roles: {},
  providerNoticeAt: null,
};

/** The company's AI state for this month. Call inside the company's context. */
export async function loadAiState(tenantId: string, at: Date = new Date()): Promise<AiState> {
  const q = pgClient();
  const month = aiMonth(at);
  const [tenant] = await q<{ plan: string; modules: unknown; entity_kind: string | null }[]>`
    SELECT plan, modules, entity_kind FROM tenants WHERE id = ${tenantId}`;
  const [platform] = await q<{ enabled: boolean; usd_to_lkr: string }[]>`
    SELECT enabled, usd_to_lkr FROM platform_ai_settings WHERE id = 1`;
  const [row] = await q<Record<string, unknown>[]>`SELECT * FROM ai_settings WHERE tenant_id = ${tenantId}`;
  const [used] = await q<{ lkr: string | null }[]>`
    SELECT coalesce(sum(cost_lkr), 0) AS lkr FROM ai_usage_month WHERE tenant_id = ${tenantId} AND month = ${month}`;
  const plan = tenant?.plan ?? 'starter';
  const modules = normalizeModules(tenant?.modules as never, plan);
  const settings: AiCompanySettings = row
    ? {
        enabled: Boolean(row.enabled),
        askBooksEnabled: Boolean(row.ask_books_enabled),
        reconcileEnabled: row.reconcile_enabled === undefined ? true : Boolean(row.reconcile_enabled),
        reconcileAfterImport: Boolean(row.reconcile_after_import),
        reconcileShadow: Boolean(row.reconcile_shadow),
        retentionDays: num(row.retention_days),
        platformBudgetLkr: num(row.platform_budget_lkr),
        ownerBudgetLkr: num(row.owner_budget_lkr),
        roles: roleLists(row.roles),
        providerNoticeAt: iso(row.provider_notice_at),
      }
    : DEFAULT_COMPANY_AI;
  const limitLkr = settings.ownerBudgetLkr;
  const usedLkr = Number(used?.lkr ?? 0);
  const personal = (tenant?.entity_kind ?? 'company') === 'personal';
  const credits = personal ? NO_CREDITS : await readCredits(q, tenantId, month);
  const meter = creditMeter(credits, { usedLkr, limitLkr }, month);
  return {
    tenantId,
    plan,
    personal,
    month,
    platformEnabled: Boolean(platform?.enabled),
    moduleOn: modules.ai,
    modules,
    settings,
    usdToLkr: Number(platform?.usd_to_lkr ?? 300),
    usedLkr,
    limitLkr,
    credits,
    meter,
    budget: meter.state,
  };
}

/** The first reason Ask the books cannot answer, or null when it can (models are checked when the run starts). */
export function askBlock(state: AiState, input: { canUse: boolean }): AiBlock | null {
  if (state.personal) return 'personal';
  if (!state.platformEnabled) return 'platform_off';
  if (!state.moduleOn) return 'module_off';
  if (!state.settings.enabled) return 'company_off';
  if (!state.settings.askBooksEnabled) return 'ask_off';
  if (!input.canUse) return 'no_permission';
  return moneyBlock(state);
}

/** The first reason the reconciliation agent cannot start, or null when it can (models are checked when the run starts). */
export function reconcileBlock(state: AiState, input: { canRun: boolean }): AiBlock | null {
  if (state.personal) return 'personal';
  if (!state.platformEnabled) return 'platform_off';
  if (!state.moduleOn) return 'module_off';
  if (!state.settings.enabled) return 'company_off';
  if (!state.settings.reconcileEnabled) return 'reconcile_off';
  if (!input.canRun) return 'reconcile_no_permission';
  return moneyBlock(state);
}

/** The models that answer a role for this company, first to last, with the ones skipped and why. Call inside the company's context. */
export async function modelsForRole(role: Role, state: AiState): Promise<{ specs: ModelSpec[]; skipped: Unavailable[] }> {
  const q = pgClient();
  const providers = await q<ProviderRow[]>`SELECT * FROM platform_ai_providers`;
  const models = await q<ModelRow[]>`SELECT * FROM platform_ai_models`;
  const [platform] = await q<{ roles: unknown }[]>`SELECT roles FROM platform_ai_settings WHERE id = 1`;
  const rows = new Map(providers.map((p) => [p.provider, p]));
  return resolveRole(role, {
    platformRoles: roleLists(platform?.roles),
    companyRoles: state.settings.roles,
    models: models.map(catalogModel),
    providers: providers.map(providerConfig),
    keyFor: (provider: Provider) => {
      const row = rows.get(provider);
      return row ? providerKey(row) : null;
    },
  });
}

/** Why a run may not start for money: no credits left, or the owner's monthly limit used. */
function moneyBlock(state: AiState): AiBlock | null {
  if (state.credits.available <= 0) return 'no_credits';
  if (state.limitLkr !== null && state.usedLkr >= state.limitLkr) return 'over_budget';
  return null;
}

/**
 * What one run may spend, in USD: the credits left at the markup, and no more than the owner's limit leaves. A run stops when
 * it reaches this; it can go over by at most its last call, which the next credits pay (design 6.7).
 */
export function remainingUsd(state: AiState): number {
  const creditsLkr = Math.max(0, state.credits.available) / Math.max(1, state.credits.markup);
  const left = state.limitLkr === null ? creditsLkr : Math.min(creditsLkr, Math.max(0, state.limitLkr - state.usedLkr));
  return state.usdToLkr > 0 ? left / state.usdToLkr : 0;
}

// ---------------------------------------------------------------- runs, steps, usage

export async function startRun(input: {
  tenantId: string;
  sessionId: string | null;
  agent: AiAgent;
  userId: string;
  trigger?: 'chat' | 'button' | 'import';
  /** Background agents act as the company's agent principal (section 8.2); chat runs as the person. */
  principal?: string;
  reconSessionId?: string | null;
}): Promise<string> {
  return withTenantContext(input.tenantId, async () => {
    const [row] = await pgClient()<{ id: string }[]>`
      INSERT INTO ai_runs (tenant_id, session_id, agent, trigger, principal, started_by, recon_session_id)
      VALUES (${input.tenantId}, ${input.sessionId}, ${input.agent}, ${input.trigger ?? 'chat'}, ${input.principal ?? `user:${input.userId}`},
              ${input.userId}, ${input.reconSessionId ?? null})
      RETURNING id`;
    return row!.id;
  });
}

const clip = (s: string | undefined, n: number) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s ?? null);

export async function recordStep(tenantId: string, runId: string, step: StepRecord): Promise<void> {
  await withTenantContext(tenantId, async () => {
    const raw = step.input === undefined ? null : JSON.stringify(step.input);
    const input = raw === null ? null : raw.length <= 4000 ? raw : JSON.stringify({ cut: raw.slice(0, 4000) });
    await pgClient()`
      INSERT INTO ai_steps (tenant_id, run_id, step_no, kind, tool, input_summary, result_summary, result_hash, provider, model,
                            input_tokens, output_tokens, duration_ms, error)
      VALUES (${tenantId}, ${runId}, ${step.stepNo}, ${step.kind}, ${step.kind === 'tool' ? (step.tool ?? 'unknown') : null},
              ${input}::jsonb,
              ${clip(step.resultSummary, 1000)}, ${step.resultHash ?? null}, ${step.provider ?? null}, ${step.model ?? null},
              ${step.usage?.inputTokens ?? 0}, ${step.usage?.outputTokens ?? 0}, ${Math.round(step.durationMs)}, ${clip(step.error, 500)})`;
  });
}

export async function finishRun(tenantId: string, runId: string, result: RunResult, usdToLkr: number): Promise<number> {
  const lkr = toLkr(result.costUsd, usdToLkr);
  await withTenantContext(tenantId, async () => {
    await pgClient()`
      UPDATE ai_runs SET status = ${result.status}, steps = ${result.steps},
             input_tokens = ${result.usage.inputTokens}, output_tokens = ${result.usage.outputTokens},
             cache_read_tokens = ${result.usage.cacheReadTokens}, cache_write_tokens = ${result.usage.cacheWriteTokens},
             cost_usd = ${result.costUsd.toFixed(6)}, cost_lkr = ${lkr.toFixed(2)}, provider = ${result.provider ?? null},
             model = ${result.model ?? null}, fallbacks = ${result.fallbacks},
             error = ${result.status === 'done' ? null : clip(result.note, 500)}, finished_at = now()
       WHERE id = ${runId} AND status = 'running'`;
  });
  // Charged in AI credits once it has finished (migration 098). A failure here is logged, never shown; CG-X03 finds a run left
  // uncharged.
  await withTenantContext(tenantId, () => pgClient()`SELECT public.ai_credit_charge(${runId})`).catch((err) => console.error('[ai] credits', err));
  return lkr;
}

/** A run the server lost (restart, crash) is closed as failed so its session can be used again. */
export async function closeStaleRuns(tenantId: string, sessionId: string): Promise<void> {
  await withTenantContext(tenantId, async () => {
    await pgClient()`
      UPDATE ai_runs SET status = 'failed', error = 'The server stopped before the answer finished.', finished_at = now()
       WHERE tenant_id = ${tenantId} AND session_id = ${sessionId} AND status = 'running' AND started_at < now() - interval '10 minutes'`;
  });
}

export async function addMonthUsage(input: {
  tenantId: string;
  month: string;
  agent: AiAgent;
  calls: number;
  usage: Usage;
  costUsd: number;
  costLkr: number;
}): Promise<void> {
  if (input.calls <= 0 && input.costUsd <= 0) return;
  await withTenantContext(input.tenantId, async () => {
    await pgClient()`
      INSERT INTO ai_usage_month (tenant_id, month, agent, calls, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, cost_lkr)
      VALUES (${input.tenantId}, ${input.month}, ${input.agent}, ${input.calls}, ${input.usage.inputTokens}, ${input.usage.outputTokens},
              ${input.usage.cacheReadTokens}, ${input.usage.cacheWriteTokens}, ${input.costUsd.toFixed(6)}, ${input.costLkr.toFixed(2)})
      ON CONFLICT (tenant_id, month, agent) DO UPDATE SET
        calls = ai_usage_month.calls + EXCLUDED.calls,
        input_tokens = ai_usage_month.input_tokens + EXCLUDED.input_tokens,
        output_tokens = ai_usage_month.output_tokens + EXCLUDED.output_tokens,
        cache_read_tokens = ai_usage_month.cache_read_tokens + EXCLUDED.cache_read_tokens,
        cache_write_tokens = ai_usage_month.cache_write_tokens + EXCLUDED.cache_write_tokens,
        cost_usd = ai_usage_month.cost_usd + EXCLUDED.cost_usd,
        cost_lkr = ai_usage_month.cost_lkr + EXCLUDED.cost_lkr`;
  });
}

/** Cost of one model call at a spec's prices (used for small side calls such as titles). */
export function callCost(spec: ModelSpec, usage: Usage): number {
  return priceUsage(usage, spec.prices);
}

// ---------------------------------------------------------------- sessions and messages

export type StoredMessage = {
  id: string;
  seq: number;
  role: 'user' | 'assistant' | 'tool';
  content: Block[];
  runId: string | null;
  model: string | null;
  createdAt: string;
};

export async function sessionMessages(tenantId: string, sessionId: string): Promise<StoredMessage[]> {
  return withTenantContext(tenantId, async () => {
    const rows = await pgClient()<Record<string, unknown>[]>`
      SELECT id, seq, role, content, run_id, model, created_at FROM ai_messages
       WHERE tenant_id = ${tenantId} AND session_id = ${sessionId} ORDER BY seq`;
    return rows.map((r) => ({
      id: String(r.id),
      seq: Number(r.seq),
      role: r.role as StoredMessage['role'],
      content: (r.content ?? []) as Block[],
      runId: r.run_id ? String(r.run_id) : null,
      model: r.model ? String(r.model) : null,
      createdAt: iso(r.created_at) ?? '',
    }));
  });
}

/**
 * The history sent to the model: the latest messages that fit, starting at something the person typed (never in the middle
 * of a tool call and its result). Tool results are stored as role `tool` and sent as the user turn they were.
 */
export function historyForModel(stored: StoredMessage[], maxChars = 120_000): Message[] {
  let start = stored.length;
  let size = 0;
  for (let i = stored.length - 1; i >= 0; i -= 1) {
    size += JSON.stringify(stored[i]!.content).length;
    if (size > maxChars) break;
    if (stored[i]!.role === 'user') start = i;
  }
  return stored.slice(start).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
}

export async function appendMessages(
  tenantId: string,
  sessionId: string,
  messages: { role: 'user' | 'assistant' | 'tool'; content: Block[]; runId?: string | null; provider?: string | null; model?: string | null; usage?: Usage }[],
): Promise<void> {
  if (messages.length === 0) return;
  await withTenantContext(tenantId, async () => {
    const q = pgClient();
    const [last] = await q<{ seq: number | null }[]>`SELECT max(seq) AS seq FROM ai_messages WHERE session_id = ${sessionId}`;
    let seq = Number(last?.seq ?? 0);
    for (const m of messages) {
      seq += 1;
      await q`
        INSERT INTO ai_messages (tenant_id, session_id, seq, role, content, run_id, provider, model, input_tokens, output_tokens)
        VALUES (${tenantId}, ${sessionId}, ${seq}, ${m.role}, ${JSON.stringify(m.content)}::jsonb, ${m.runId ?? null},
                ${m.provider ?? null}, ${m.model ?? null}, ${m.usage?.inputTokens ?? 0}, ${m.usage?.outputTokens ?? 0})`;
    }
    await q`UPDATE ai_sessions SET last_activity_at = now() WHERE id = ${sessionId}`;
  });
}

/** Messages a run added, as stored: assistant turns, and tool results as role `tool`. */
export function runMessagesToStore(result: RunResult, runId: string) {
  return result.messages.map((m) => {
    const isTool = m.role === 'user' && m.content.every((b) => b.type === 'tool_result');
    return {
      role: (m.role === 'assistant' ? 'assistant' : isTool ? 'tool' : 'user') as 'user' | 'assistant' | 'tool',
      content: m.content,
      runId,
      provider: m.role === 'assistant' ? (result.provider ?? null) : null,
      model: m.role === 'assistant' ? (result.model ?? null) : null,
    };
  });
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
