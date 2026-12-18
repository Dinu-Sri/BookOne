'use server';

/**
 * Control Room → AI (docs/AI_AGENTS_DESIGN.md section 8.5): the platform's AI switch, providers and keys, model catalog,
 * defaults and per-company budgets. Super admin only. Platform tables and every company's AI usage, so the platform login
 * (docs/coreguard/PLATFORM_DB_ALLOWLIST.md). Every change is written to platform_audit_events as an ai.* action with before
 * and after; a key appears there only as "key replaced". Guard G24 backs the rules checked here.
 */
import { revalidatePath } from 'next/cache';
import { anthropicAdapter, openAiCompatibleAdapter, parseSecretsKey, ROLES, sealSecret, type ModelSpec, type Provider, type Role } from '@bookone/ai';
import { requireTenantContext } from '@bookone/auth';
import { platformSql } from '@bookone/db';
import { aiMonth } from '@/lib/ai-budget';
import {
  asRoles,
  catalogModel,
  keyState,
  PROVIDERS,
  providerConfig,
  providerKey,
  roleLists,
  secretsKeyReady,
  type KeyState,
  type ModelRow,
  type ProviderRow,
} from '@/lib/ai-catalog';
import { coreguardErrorInfo } from '@/lib/coreguard-error-map';

type Result<T = undefined> = ({ ok: true } & (T extends undefined ? object : { value: T })) | { ok: false; error: string };

const pg = () => platformSql();
type Q = ReturnType<typeof platformSql>;

/** A change and its audit row commit together, or neither does. */
async function inTx(fn: (q: Q) => Promise<void>): Promise<void> {
  await pg().begin((tx) => fn(tx as unknown as Q));
}

async function requirePlatformAdmin() {
  const user = await requireTenantContext();
  if (!(user.platformRole === 'super_admin' || user.role === 'super_admin')) throw new Error('Control Room is for the platform super admin.');
  return user;
}

async function audit(q: Q, actorUserId: string, action: string, summary: string, meta: Record<string, unknown>, targetTenantId: string | null = null) {
  await q`INSERT INTO platform_audit_events (actor_user_id, target_tenant_id, action, summary, meta)
             VALUES (${actorUserId}, ${targetTenantId}, ${action}, ${summary}, ${JSON.stringify(meta)}::jsonb)`;
}

function failure(e: unknown, fallback: string): { ok: false; error: string } {
  console.error('[control-room/ai]', e);
  const guard = coreguardErrorInfo(e);
  if (guard) return { ok: false, error: guard.userMessage };
  return {
    ok: false,
    error: e instanceof Error && e.message ? e.message : fallback,
  };
}

const done = () => {
  revalidatePath('/control-room/ai');
};

// ---------- Reading ----------

export type AiProviderView = {
  provider: Provider;
  adapter: string;
  displayName: string;
  enabled: boolean;
  baseUrl: string;
  key: KeyState;
  dataLocation: string;
  retentionNote: string;
};

export type AiModelView = {
  id: string;
  provider: Provider;
  modelId: string;
  displayName: string;
  priceInput: number;
  priceOutput: number;
  priceCacheRead: number;
  priceCacheWrite: number;
  contextTokens: number;
  maxOutputTokens: number;
  supportsTools: boolean;
  effort: string | null;
  approvedRoles: Role[];
  approvedAt: string | null;
  retired: boolean;
  /** Roles in the platform defaults that use it, and how many companies name it in their own roles. */
  defaultRoles: Role[];
  companies: number;
};

export type AiCompanyView = {
  id: string;
  name: string;
  plan: string;
  status: string;
  moduleOn: boolean;
  companyOn: boolean;
  overrides: Role[];
  usedLkr: number;
  ownerBudgetLkr: number | null;
  /** AI credits that can be used now, or null when the company has never had any. */
  creditsAvailable: number | null;
  allowanceLeft: number;
  purchasedLeft: number;
  /** over: no credits left (or the owner's limit used); near: fewer than the warning level. */
  budget: 'ok' | 'near' | 'over';
  runs: number;
  lastRunAt: string | null;
};

/** AI credits (design 6.7, migration 098): 1 credit = LKR 1 at the provider cost × the markup. */
export type AiCreditSettings = {
  markup: number;
  monthlyAllowance: number;
  trialAllowance: number;
  validMonths: number;
  lowWarning: number;
};

export type AiSpendRow = {
  key: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  costLkr: number;
};

export type AiConsole = {
  month: string;
  settings: {
    enabled: boolean;
    roles: Partial<Record<Role, string[]>>;
    credits: AiCreditSettings;
    usdToLkr: number;
    updatedAt: string | null;
  };
  secretsKeyReady: boolean;
  providers: AiProviderView[];
  models: AiModelView[];
  companies: AiCompanyView[];
  byProvider: AiSpendRow[];
  byAgent: AiSpendRow[];
  last24h: { runs: number; failed: number; fallbacks: number };
  /** The last failed runs (seven days) with the provider's own error text, so the super admin can see why. */
  failures: AiFailureView[];
};

export type AiFailureView = { at: string | null; company: string; agent: string; model: string | null; error: string };

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
const n = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function spend(rows: Array<Record<string, unknown>>): AiSpendRow[] {
  return rows.map((r) => ({
    key: String(r.key ?? 'unknown'),
    calls: n(r.calls),
    inputTokens: n(r.input_tokens),
    outputTokens: n(r.output_tokens),
    costUsd: n(r.cost_usd),
    costLkr: n(r.cost_lkr),
  }));
}

export async function getAiConsole(): Promise<AiConsole> {
  await requirePlatformAdmin();
  const month = aiMonth();
  const sql = pg();
  const [settingsRows, providerRows, modelRows, companyRows, aiSettingsRows, usageRows, runRows, byProvider, byAgent, last24, failureRows] = await Promise.all([
    sql`SELECT enabled, roles, usd_to_lkr, updated_at, credit_markup, monthly_allowance_credits, trial_allowance_credits, purchase_valid_months,
               low_credit_warning
          FROM platform_ai_settings WHERE id = 1`,
    sql<ProviderRow[]>`SELECT * FROM platform_ai_providers ORDER BY array_position(ARRAY['anthropic','openai','deepseek','openrouter']::varchar[], provider)`,
    sql<ModelRow[]>`SELECT * FROM platform_ai_models ORDER BY retired_at NULLS FIRST, provider, display_name`,
    sql`SELECT id, name, plan, status, modules FROM public.bookone_platform_list_tenants()`,
    sql`SELECT tenant_id, enabled, roles, owner_budget_lkr FROM ai_settings`,
    sql`SELECT tenant_id, sum(cost_lkr) AS cost_lkr FROM ai_usage_month WHERE month = ${month} GROUP BY tenant_id`,
    sql`SELECT tenant_id, count(*) FILTER (WHERE to_char(started_at AT TIME ZONE 'Asia/Colombo', 'YYYY-MM') = ${month}) AS runs, max(started_at) AS last_at
          FROM ai_runs GROUP BY tenant_id`,
    sql`SELECT coalesce(provider, 'none') AS key, count(*) AS calls, sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
               sum(cost_usd) AS cost_usd, sum(cost_lkr) AS cost_lkr
          FROM ai_runs WHERE to_char(started_at AT TIME ZONE 'Asia/Colombo', 'YYYY-MM') = ${month} GROUP BY 1 ORDER BY sum(cost_lkr) DESC`,
    sql`SELECT agent AS key, sum(calls) AS calls, sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
               sum(cost_usd) AS cost_usd, sum(cost_lkr) AS cost_lkr
          FROM ai_usage_month WHERE month = ${month} GROUP BY agent ORDER BY sum(cost_lkr) DESC`,
    sql`SELECT count(*) AS runs, count(*) FILTER (WHERE status = 'failed') AS failed, count(*) FILTER (WHERE fallbacks > 0) AS fallbacks
          FROM ai_runs WHERE started_at > now() - interval '24 hours'`,
    // The model step's error is the provider's text (never the request); the run's own error is the fallback.
    sql`SELECT r.started_at, r.tenant_id, r.agent, coalesce(s.model, r.model) AS model, coalesce(s.error, r.error, '') AS error
          FROM ai_runs r
          LEFT JOIN LATERAL (
            SELECT st.model, st.error FROM ai_steps st WHERE st.run_id = r.id AND st.error IS NOT NULL ORDER BY st.step_no DESC LIMIT 1
          ) s ON true
         WHERE r.status = 'failed' AND r.started_at > now() - interval '7 days'
         ORDER BY r.started_at DESC LIMIT 10`,
  ]);
  const s = settingsRows[0];
  if (!s) throw new Error('The AI tables are not set up yet (migration 087).');
  const roles = roleLists(s.roles);
  const creditSettings: AiCreditSettings = {
    markup: n(s.credit_markup),
    monthlyAllowance: n(s.monthly_allowance_credits),
    trialAllowance: n(s.trial_allowance_credits),
    validMonths: n(s.purchase_valid_months),
    lowWarning: n(s.low_credit_warning),
  };
  const balances = await sql`
    SELECT l.tenant_id, b.allowance_left, b.purchased_left, b.available
      FROM (SELECT DISTINCT tenant_id FROM ai_credit_lots) l CROSS JOIN LATERAL public.ai_credit_balance(l.tenant_id) b`;
  const credit = new Map(balances.map((b) => [String(b.tenant_id), { available: n(b.available), allowance: n(b.allowance_left), purchased: n(b.purchased_left) }]));

  const companyRoles = new Map<string, Partial<Record<Role, string[]>>>();
  const aiByTenant = new Map<string, Record<string, unknown>>();
  for (const r of aiSettingsRows) {
    aiByTenant.set(String(r.tenant_id), r);
    companyRoles.set(String(r.tenant_id), roleLists(r.roles));
  }
  const used = new Map(usageRows.map((r) => [String(r.tenant_id), n(r.cost_lkr)]));
  const runs = new Map(runRows.map((r) => [String(r.tenant_id), { runs: n(r.runs), lastAt: iso(r.last_at) }]));

  const models: AiModelView[] = modelRows.map((row) => {
    const m = catalogModel(row);
    return {
      id: m.id,
      provider: m.provider,
      modelId: m.modelId,
      displayName: m.displayName,
      priceInput: m.prices.input,
      priceOutput: m.prices.output,
      priceCacheRead: m.prices.cacheRead,
      priceCacheWrite: m.prices.cacheWrite,
      contextTokens: Number(row.context_tokens),
      maxOutputTokens: m.maxOutputTokens,
      supportsTools: Boolean(row.supports_tools),
      effort: m.options.effort ?? null,
      approvedRoles: m.approvedRoles,
      approvedAt: iso(row.approved_at),
      retired: m.retired,
      defaultRoles: ROLES.filter((r) => roles[r]?.includes(m.id)),
      companies: [...companyRoles.values()].filter((cr) => ROLES.some((r) => cr[r]?.includes(m.id))).length,
    };
  });

  const companyName = new Map(companyRows.map((c) => [String(c.id), String(c.name ?? '')]));
  const companies: AiCompanyView[] = companyRows
    .map((c) => {
      const id = String(c.id);
      const ai = aiByTenant.get(id);
      const plan = String(c.plan ?? 'starter');
      const ownerBudgetLkr = numOrNull(ai?.owner_budget_lkr);
      const usedLkr = used.get(id) ?? 0;
      const cr = credit.get(id);
      const budget: AiCompanyView['budget'] = !cr
        ? 'ok'
        : cr.available <= 0 || (ownerBudgetLkr !== null && usedLkr >= ownerBudgetLkr)
          ? 'over'
          : cr.available < creditSettings.lowWarning
            ? 'near'
            : 'ok';
      const modules = (typeof c.modules === 'string' ? JSON.parse(c.modules) : c.modules) as Record<string, unknown> | null;
      const overrides = companyRoles.get(id) ?? {};
      return {
        id,
        name: String(c.name ?? ''),
        plan,
        status: String(c.status ?? 'active'),
        moduleOn: Boolean(modules?.ai),
        companyOn: ai ? Boolean(ai.enabled) : true,
        overrides: ROLES.filter((r) => (overrides[r]?.length ?? 0) > 0),
        usedLkr,
        ownerBudgetLkr,
        creditsAvailable: cr ? cr.available : null,
        allowanceLeft: cr?.allowance ?? 0,
        purchasedLeft: cr?.purchased ?? 0,
        budget,
        runs: runs.get(id)?.runs ?? 0,
        lastRunAt: runs.get(id)?.lastAt ?? null,
      };
    })
    .sort((a, b) => b.usedLkr - a.usedLkr || a.name.localeCompare(b.name));

  return {
    month,
    settings: {
      enabled: Boolean(s.enabled),
      roles,
      credits: creditSettings,
      usdToLkr: Number(s.usd_to_lkr),
      updatedAt: iso(s.updated_at),
    },
    secretsKeyReady: secretsKeyReady(),
    providers: providerRows.map((row) => ({
      provider: providerConfig(row).provider,
      adapter: row.adapter,
      displayName: row.display_name,
      enabled: Boolean(row.enabled),
      baseUrl: row.base_url,
      key: keyState(row),
      dataLocation: row.data_location,
      retentionNote: row.retention_note,
    })),
    models,
    companies,
    byProvider: spend(byProvider),
    byAgent: spend(byAgent),
    last24h: {
      runs: n(last24[0]?.runs),
      failed: n(last24[0]?.failed),
      fallbacks: n(last24[0]?.fallbacks),
    },
    failures: failureRows.map((r) => ({
      at: iso(r.started_at),
      company: companyName.get(String(r.tenant_id)) ?? String(r.tenant_id),
      agent: String(r.agent),
      model: r.model ? String(r.model) : null,
      error: String(r.error ?? '') || 'No error text was recorded.',
    })),
  };
}

// ---------- Platform switch ----------

export async function setAiPlatformEnabled(on: boolean): Promise<Result> {
  const actor = await requirePlatformAdmin();
  try {
    const [before] = await pg()`SELECT enabled FROM platform_ai_settings WHERE id = 1`;
    await inTx(async (q) => {
      await q`UPDATE platform_ai_settings SET enabled = ${on}, updated_at = now(), updated_by = ${actor.id} WHERE id = 1`;
      await audit(q, actor.id, 'ai.platform.toggle', on ? 'Turned AI on for every company' : 'Turned AI off for every company', {
        before: Boolean(before?.enabled),
        after: on,
      });
    });
    done();
    return { ok: true };
  } catch (e) {
    return failure(e, 'Could not change the AI switch.');
  }
}

// ---------- Providers ----------

const isProvider = (p: unknown): p is Provider => (PROVIDERS as readonly unknown[]).includes(p);

export async function saveAiProvider(input: { provider: string; enabled: boolean; baseUrl: string }): Promise<Result> {
  const actor = await requirePlatformAdmin();
  if (!isProvider(input.provider)) return { ok: false, error: 'Unknown provider.' };
  try {
    const [row] = await pg()<ProviderRow[]>`SELECT * FROM platform_ai_providers WHERE provider = ${input.provider}`;
    if (!row) return { ok: false, error: 'Unknown provider.' };
    let baseUrl = row.base_url;
    if (row.adapter === 'openai_compatible') {
      const raw = input.baseUrl.trim().replace(/\/+$/, '');
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        return {
          ok: false,
          error: 'Enter the full address, starting https://.',
        };
      }
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
        return {
          ok: false,
          error: 'The address must be https://, with no sign-in, query or # part.',
        };
      baseUrl = raw;
    }
    await inTx(async (q) => {
      await q`UPDATE platform_ai_providers SET enabled = ${input.enabled}, base_url = ${baseUrl}, updated_at = now(), updated_by = ${actor.id}
                 WHERE provider = ${input.provider}`;
      await audit(
        q,
        actor.id,
        'ai.provider.update',
        `${row.display_name}: ${input.enabled ? 'on' : 'off'}${baseUrl !== row.base_url ? `, address ${baseUrl}` : ''}`,
        {
          provider: input.provider,
          before: { enabled: row.enabled, baseUrl: row.base_url },
          after: { enabled: input.enabled, baseUrl },
        },
      );
    });
    done();
    return { ok: true };
  } catch (e) {
    return failure(e, 'Could not save the provider.');
  }
}

export async function setAiProviderKey(input: { provider: string; key: string }): Promise<Result> {
  const actor = await requirePlatformAdmin();
  if (!isProvider(input.provider)) return { ok: false, error: 'Unknown provider.' };
  if (!secretsKeyReady()) {
    return {
      ok: false,
      error: 'Set PLATFORM_SECRETS_KEY on the server first (32 bytes, as 64 hex characters or base64). Until then the key comes from the server environment.',
    };
  }
  try {
    const sealed = sealSecret(input.key, input.provider, parseSecretsKey(process.env.PLATFORM_SECRETS_KEY));
    const [before] = await pg()`SELECT display_name, key_last4 FROM platform_ai_providers WHERE provider = ${input.provider}`;
    await inTx(async (q) => {
      await q`UPDATE platform_ai_providers
                    SET key_ciphertext = ${sealed.ciphertext}, key_nonce = ${sealed.nonce}, key_tag = ${sealed.tag}, key_last4 = ${sealed.last4},
                        key_set_at = now(), key_set_by = ${actor.id}, updated_at = now(), updated_by = ${actor.id}
                  WHERE provider = ${input.provider}`;
      await audit(q, actor.id, 'ai.provider.key', `${String(before?.display_name ?? input.provider)}: key replaced`, {
        provider: input.provider,
        replaced: Boolean(before?.key_last4),
      });
    });
    done();
    return { ok: true };
  } catch (e) {
    return failure(e, 'Could not save the key.');
  }
}

export async function removeAiProviderKey(provider: string): Promise<Result> {
  const actor = await requirePlatformAdmin();
  if (!isProvider(provider)) return { ok: false, error: 'Unknown provider.' };
  try {
    await inTx(async (q) => {
      await q`UPDATE platform_ai_providers SET key_ciphertext = NULL, key_nonce = NULL, key_tag = NULL, key_last4 = NULL, key_set_at = NULL,
                        key_set_by = NULL, updated_at = now(), updated_by = ${actor.id}
                  WHERE provider = ${provider}`;
      await audit(q, actor.id, 'ai.provider.key', `${provider}: saved key removed`, { provider, removed: true });
    });
    done();
    return { ok: true };
  } catch (e) {
    return failure(e, 'Could not remove the key.');
  }
}

/** One tiny call to the provider's cheapest model in service: proves the key, address and model work. */
export async function testAiProvider(provider: string): Promise<Result<{ model: string; ms: number; reply: string }>> {
  const actor = await requirePlatformAdmin();
  if (!isProvider(provider)) return { ok: false, error: 'Unknown provider.' };
  try {
    const [row] = await pg()<ProviderRow[]>`SELECT * FROM platform_ai_providers WHERE provider = ${provider}`;
    const modelRows = await pg()<
      ModelRow[]
    >`SELECT * FROM platform_ai_models WHERE provider = ${provider} AND retired_at IS NULL ORDER BY price_output, display_name`;
    if (!row) return { ok: false, error: 'Unknown provider.' };
    const model = modelRows.map(catalogModel)[0];
    if (!model)
      return {
        ok: false,
        error: 'Add a model for this provider in Models first.',
      };
    const key = providerKey(row);
    if (!key)
      return {
        ok: false,
        error: 'There is no key for this provider. Save one, or set it in the server environment.',
      };
    const cfg = providerConfig(row);
    const spec: ModelSpec = {
      catalogId: model.id,
      provider: cfg.provider,
      adapter: cfg.adapter,
      modelId: model.modelId,
      displayName: model.displayName,
      baseUrl: cfg.baseUrl,
      apiKey: key,
      maxOutputTokens: Math.min(model.maxOutputTokens, 512),
      prices: model.prices,
      options: {
        ...model.options,
        effort: cfg.adapter === 'anthropic' ? 'low' : undefined,
      },
    };
    const adapter = cfg.adapter === 'anthropic' ? anthropicAdapter : openAiCompatibleAdapter;
    const started = Date.now();
    let reply = '';
    let stop = '';
    for await (const ev of adapter.chat(spec, {
      system: 'This is a connection test. Reply with the single word OK.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Test' }] }],
      tools: [],
      maxTokens: 512,
      signal: AbortSignal.timeout(30_000),
    })) {
      if (ev.type === 'text') reply += ev.text;
      if (ev.type === 'stop') stop = ev.reason;
    }
    const ms = Date.now() - started;
    const shown = reply.trim().slice(0, 80) || `(no text; stopped: ${stop || 'unknown'})`;
    await audit(pg(), actor.id, 'ai.provider.test', `${row.display_name}: connection works with ${model.displayName} (${ms} ms)`, {
      provider,
      model: model.modelId,
      ms,
      ok: true,
    });
    return { ok: true, value: { model: model.displayName, ms, reply: shown } };
  } catch (e) {
    const message = e instanceof Error ? e.message : 'The test call failed.';
    await audit(pg(), actor.id, 'ai.provider.test', `${provider}: connection test failed`, { provider, ok: false, error: message.slice(0, 300) }).catch(
      () => {},
    );
    return { ok: false, error: message.slice(0, 300) };
  }
}

// ---------- Models ----------

export type AiModelInput = {
  id?: string;
  provider: string;
  modelId: string;
  displayName: string;
  priceInput: number;
  priceOutput: number;
  priceCacheRead: number;
  priceCacheWrite: number;
  contextTokens: number;
  maxOutputTokens: number;
  supportsTools: boolean;
  effort: string | null;
  approvedRoles: string[];
};

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const price = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1000;

/** What stops a model losing a role or being retired: the platform defaults and companies that use it for that role. */
async function inUse(id: string, roles: readonly Role[]): Promise<string | null> {
  const [s] = await pg()`SELECT roles FROM platform_ai_settings WHERE id = 1`;
  const defaults = roleLists(s?.roles);
  const inDefaults = roles.filter((r) => defaults[r]?.includes(id));
  if (inDefaults.length > 0) return `It is used for ${inDefaults.join(', ')} in Defaults. Choose another model there first.`;
  const companies =
    await pg()`SELECT count(*) AS n FROM ai_settings s WHERE EXISTS (SELECT 1 FROM unnest(${roles as string[]}::text[]) r WHERE s.roles -> r ? ${id})`;
  const count = n(companies[0]?.n);
  return count > 0 ? `${count} ${count === 1 ? 'company uses' : 'companies use'} it in their own AI settings. They must choose another model first.` : null;
}

export async function saveAiModel(input: AiModelInput): Promise<Result> {
  const actor = await requirePlatformAdmin();
  if (!isProvider(input.provider)) return { ok: false, error: 'Choose a provider.' };
  const modelId = input.modelId.trim();
  const displayName = input.displayName.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/.test(modelId))
    return {
      ok: false,
      error: 'Enter the model id exactly as the provider names it (letters, digits, . _ : / @ -).',
    };
  if (!displayName || displayName.length > 120) return { ok: false, error: 'Enter a name of up to 120 characters.' };
  if (![input.priceInput, input.priceOutput, input.priceCacheRead, input.priceCacheWrite].every(price))
    return {
      ok: false,
      error: 'Prices are USD per million tokens, from 0 to 1,000.',
    };
  if (!Number.isInteger(input.contextTokens) || input.contextTokens < 1000 || input.contextTokens > 20_000_000)
    return {
      ok: false,
      error: 'Context is a whole number of tokens, at least 1,000.',
    };
  if (!Number.isInteger(input.maxOutputTokens) || input.maxOutputTokens < 1 || input.maxOutputTokens > 1_000_000)
    return { ok: false, error: 'Most output is a whole number of tokens.' };
  const roles = asRoles(input.approvedRoles);
  if (roles.length !== new Set(input.approvedRoles).size) return { ok: false, error: 'Unknown role.' };
  if (roles.length > 0 && !input.supportsTools)
    return {
      ok: false,
      error: 'A model approved for a role must support tools: every agent uses them.',
    };
  const effort = input.effort && EFFORTS.includes(input.effort) ? input.effort : null;
  if (effort && input.provider !== 'anthropic') return { ok: false, error: 'Effort is an Anthropic setting.' };
  try {
    if (input.id) {
      const modelId0 = input.id;
      const [before] = await pg()<ModelRow[]>`SELECT * FROM platform_ai_models WHERE id = ${modelId0}`;
      if (!before) return { ok: false, error: 'That model is no longer in the catalog.' };
      if (before.provider !== input.provider || before.model_id !== modelId)
        return {
          ok: false,
          error: 'A model keeps its provider and id. Add a new model instead.',
        };
      const dropped = asRoles(before.approved_roles).filter((r) => !roles.includes(r));
      const blocked = dropped.length > 0 ? await inUse(modelId0, dropped) : null;
      if (blocked)
        return {
          ok: false,
          error: `${before.display_name} cannot lose that role. ${blocked}`,
        };
      const options = { ...(before.options ?? {}) } as Record<string, unknown>;
      if (effort) options.effort = effort;
      else delete options.effort;
      const rolesChanged = [...asRoles(before.approved_roles)].sort().join() !== [...roles].sort().join();
      await inTx(async (q) => {
        await q`UPDATE platform_ai_models SET display_name = ${displayName}, price_input = ${input.priceInput}, price_output = ${input.priceOutput},
                          price_cache_read = ${input.priceCacheRead}, price_cache_write = ${input.priceCacheWrite}, context_tokens = ${input.contextTokens},
                          max_output_tokens = ${input.maxOutputTokens}, supports_tools = ${input.supportsTools}, options = ${JSON.stringify(options)}::jsonb,
                          approved_roles = ${roles as string[]}::text[],
                          approved_at = CASE WHEN ${rolesChanged} THEN (CASE WHEN ${roles.length} > 0 THEN now() ELSE NULL END) ELSE approved_at END,
                          approved_by = CASE WHEN ${rolesChanged} THEN ${actor.id}::uuid ELSE approved_by END,
                          updated_at = now(), updated_by = ${actor.id}
                    WHERE id = ${modelId0}`;
        await audit(q, actor.id, 'ai.model.update', `${displayName} (${modelId}) saved`, {
          model: modelId,
          before: {
            name: before.display_name,
            input: Number(before.price_input),
            output: Number(before.price_output),
            roles: before.approved_roles,
            effort: (before.options as { effort?: string } | null)?.effort ?? null,
          },
          after: {
            name: displayName,
            input: input.priceInput,
            output: input.priceOutput,
            roles,
            effort,
          },
        });
      });
    } else {
      const options = effort ? { effort } : {};
      await inTx(async (q) => {
        await q`INSERT INTO platform_ai_models (provider, model_id, display_name, price_input, price_output, price_cache_read, price_cache_write,
                          context_tokens, max_output_tokens, supports_tools, options, approved_roles, approved_at, approved_by, updated_by)
                   VALUES (${input.provider}, ${modelId}, ${displayName}, ${input.priceInput}, ${input.priceOutput}, ${input.priceCacheRead}, ${input.priceCacheWrite},
                          ${input.contextTokens}, ${input.maxOutputTokens}, ${input.supportsTools}, ${JSON.stringify(options)}::jsonb, ${roles as string[]}::text[],
                          CASE WHEN ${roles.length > 0} THEN now() END, ${roles.length > 0 ? actor.id : null}, ${actor.id})`;
        await audit(q, actor.id, 'ai.model.add', `${displayName} (${input.provider} ${modelId}) added`, {
          model: modelId,
          provider: input.provider,
          after: { ...input, approvedRoles: roles, effort },
        });
      });
    }
    done();
    return { ok: true };
  } catch (e) {
    if (e instanceof Error && /platform_ai_models_uq/.test(e.message)) return { ok: false, error: 'That model is already in the catalog.' };
    return failure(e, 'Could not save the model.');
  }
}

export async function retireAiModel(id: string): Promise<Result> {
  const actor = await requirePlatformAdmin();
  try {
    const [before] = await pg()<ModelRow[]>`SELECT * FROM platform_ai_models WHERE id = ${id}`;
    if (!before) return { ok: false, error: 'That model is no longer in the catalog.' };
    if (before.retired_at) return { ok: true };
    const blocked = await inUse(id, ROLES);
    if (blocked)
      return {
        ok: false,
        error: `${before.display_name} cannot be retired. ${blocked}`,
      };
    await inTx(async (q) => {
      await q`UPDATE platform_ai_models SET retired_at = now(), updated_at = now(), updated_by = ${actor.id} WHERE id = ${id}`;
      await audit(q, actor.id, 'ai.model.retire', `${before.display_name} (${before.model_id}) retired`, { model: before.model_id, provider: before.provider });
    });
    done();
    return { ok: true };
  } catch (e) {
    return failure(e, 'Could not retire the model.');
  }
}

// ---------- Defaults ----------

export async function saveAiDefaults(input: {
  roles: Partial<Record<string, string[]>>;
  credits: AiCreditSettings;
  usdToLkr: number;
}): Promise<Result> {
  const actor = await requirePlatformAdmin();
  const roles: Partial<Record<Role, string[]>> = {};
  for (const role of ROLES) {
    const list = (input.roles[role] ?? []).map(String).filter(Boolean);
    if (new Set(list).size !== list.length) return { ok: false, error: `The ${role} list names a model twice.` };
    if (list.length > 3)
      return {
        ok: false,
        error: 'Each role has a model and at most two fallbacks.',
      };
    if (list.length > 0) roles[role] = list;
  }
  if (!roles.main || !roles.light)
    return {
      ok: false,
      error: 'The main and light roles always need a model.',
    };
  const c = input.credits;
  const whole = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
  if (!Number.isFinite(c.markup) || c.markup < 1 || c.markup > 10) return { ok: false, error: 'The markup is from 1 to 10 (1.5 adds half).' };
  if (!whole(c.monthlyAllowance, 0, 1_000_000) || !whole(c.trialAllowance, 0, 1_000_000))
    return { ok: false, error: 'Allowances are whole numbers of credits from 0 to 1,000,000.' };
  if (!whole(c.validMonths, 1, 60)) return { ok: false, error: 'Bought credits stay valid for 1 to 60 months.' };
  if (!whole(c.lowWarning, 0, 1_000_000)) return { ok: false, error: 'The warning level is a whole number of credits.' };
  const credits = { ...c, markup: Math.round(c.markup * 1000) / 1000 };
  if (!Number.isFinite(input.usdToLkr) || input.usdToLkr < 1 || input.usdToLkr > 10_000)
    return { ok: false, error: 'Enter the rate as LKR for one US dollar.' };
  try {
    const models = (await pg()<ModelRow[]>`SELECT * FROM platform_ai_models`).map(catalogModel);
    for (const role of ROLES) {
      for (const id of roles[role] ?? []) {
        const m = models.find((x) => x.id === id);
        if (!m || m.retired || !m.approvedRoles.includes(role))
          return {
            ok: false,
            error: `The ${role} role can use only models approved for it and in service.`,
          };
      }
    }
    const [before] = await pg()`
      SELECT roles, usd_to_lkr, credit_markup, monthly_allowance_credits, trial_allowance_credits, purchase_valid_months, low_credit_warning
        FROM platform_ai_settings WHERE id = 1`;
    await inTx(async (q) => {
      await q`UPDATE platform_ai_settings SET roles = ${JSON.stringify(roles)}::jsonb, usd_to_lkr = ${input.usdToLkr},
                        credit_markup = ${credits.markup}, monthly_allowance_credits = ${credits.monthlyAllowance},
                        trial_allowance_credits = ${credits.trialAllowance}, purchase_valid_months = ${credits.validMonths},
                        low_credit_warning = ${credits.lowWarning}, updated_at = now(), updated_by = ${actor.id}
                  WHERE id = 1`;
      await audit(q, actor.id, 'ai.defaults.update', 'AI defaults saved', {
        before: {
          roles: before?.roles,
          usdToLkr: Number(before?.usd_to_lkr),
          credits: {
            markup: Number(before?.credit_markup),
            monthlyAllowance: Number(before?.monthly_allowance_credits),
            trialAllowance: Number(before?.trial_allowance_credits),
            validMonths: Number(before?.purchase_valid_months),
            lowWarning: Number(before?.low_credit_warning),
          },
        },
        after: { roles, usdToLkr: input.usdToLkr, credits },
      });
    });
    done();
    return { ok: true };
  } catch (e) {
    return failure(e, 'Could not save the defaults.');
  }
}

// ---------- Companies ----------

/**
 * Goodwill or corrective AI credits for one company (design 6.7), with a reason. They are used after the month's allowance,
 * oldest first, and stay valid for the purchase validity. The database (ai_credit_adjust) refuses any login but the platform's.
 */
export async function giveAiCredits(input: { tenantId: string; credits: number; note: string }): Promise<Result> {
  const actor = await requirePlatformAdmin();
  if (!/^[0-9a-f-]{36}$/i.test(input.tenantId)) return { ok: false, error: 'Unknown company.' };
  if (!Number.isInteger(input.credits) || input.credits < 1 || input.credits > 100_000)
    return { ok: false, error: 'Give a whole number of credits from 1 to 100,000.' };
  const note = input.note.trim();
  if (note.length < 3) return { ok: false, error: 'Say why the credits are given.' };
  try {
    const [company] = await pg()`SELECT name FROM tenants WHERE id = ${input.tenantId}`;
    if (!company) return { ok: false, error: 'Unknown company.' };
    await inTx(async (q) => {
      await q`SELECT public.ai_credit_adjust(${input.tenantId}, ${input.credits}, ${note.slice(0, 300)}, ${actor.id})`;
      await audit(
        q,
        actor.id,
        'ai.company.credits',
        `${String(company.name)}: ${input.credits.toLocaleString('en-LK')} AI credits given (${note.slice(0, 120)})`,
        { credits: input.credits, note },
        input.tenantId,
      );
    });
    done();
    return { ok: true };
  } catch (e) {
    return failure(e, 'Could not give the credits.');
  }
}
