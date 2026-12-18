'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import {
  removeAiProviderKey,
  retireAiModel,
  saveAiDefaults,
  saveAiModel,
  saveAiProvider,
  giveAiCredits,
  setAiPlatformEnabled,
  setAiProviderKey,
  testAiProvider,
  type AiCompanyView,
  type AiConsole,
  type AiModelView,
  type AiProviderView,
  type AiSpendRow,
} from '@/app/actions/platform-ai';
import { ModuleSwitch } from '@/components/control-room/module-switch';
import { pushStatusToast } from '@/components/layout/status-toast';
import { formatLKR2 } from '@/components/module/list-page';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { aiMonthLabel } from '@/lib/ai-budget';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';

/** Control Room → AI (docs/AI_AGENTS_DESIGN.md section 8.5). */

type Role = 'main' | 'light' | 'deep' | 'reconcile';
const ROLES: Role[] = ['main', 'light', 'deep', 'reconcile'];
const ROLE_LABEL: Record<Role, string> = {
  main: 'Main (Ask the books)',
  light: 'Light (titles, short jobs)',
  deep: 'Deep (hard questions)',
  reconcile: 'Reconciliation',
};

const usd = (v: number) => `USD ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const int = (v: number) => Math.round(v).toLocaleString();
/** Whole credits; a dash when the company has never had any. */
const credits = (v: number | null) => (v === null ? '—' : Math.max(0, Math.floor(v)).toLocaleString('en-LK'));
const num = (raw: string) => Number(raw.replace(/,/g, '').trim());
const shortDateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' })
    : '—';
const agentLabel = (agent: string) => {
  const t = agent.replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const shortDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Colombo',
      })
    : '—';

function Message({ error }: { error: string | null }) {
  return error ? (
    <p className="field-error cr-ai-msg" role="alert">
      {error}
    </p>
  ) : null;
}

function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function run(action: () => Promise<{ ok: boolean; error?: string }>, success: string, after?: () => void) {
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await action();
        if (!r.ok) return setError(r.error ?? 'Not saved.');
        pushStatusToast({ kind: 'success', message: success });
        after?.();
        router.refresh();
      });
    });
  }
  return { pending, error, setError, run };
}

// ---------- Overview ----------

function SpendTable({ title, rows, keyLabel, empty }: { title: string; rows: AiSpendRow[]; keyLabel: string; empty: string }) {
  return (
    <section className="ux-card" aria-label={title}>
      <div className="ux-card-head">
        <h2>{title}</h2>
      </div>
      {rows.length === 0 ? (
        <p className="ux-empty">{empty}</p>
      ) : (
        <PagedTable
          className="table cr-ai-table"
          head={
            <tr>
              <th>{keyLabel}</th>
              <th className="num">Calls</th>
              <th className="num cr-ai-opt">Tokens in</th>
              <th className="num cr-ai-opt">Tokens out</th>
              <th className="num">Cost</th>
            </tr>
          }
          rows={rows.map((r) => (
            <tr key={r.key}>
              <td style={{ textTransform: 'capitalize' }}>{r.key.replace(/_/g, ' ')}</td>
              <td className="num">{int(r.calls)}</td>
              <td className="num cr-ai-opt">{int(r.inputTokens)}</td>
              <td className="num cr-ai-opt">{int(r.outputTokens)}</td>
              <td className="num">
                {formatLKR2(r.costLkr)}
                <span className="cr-ai-sub">{usd(r.costUsd)}</span>
              </td>
            </tr>
          ))}
        />
      )}
    </section>
  );
}

export function AiOverview({ data }: { data: AiConsole }) {
  const router = useRouter();
  const [on, setOn] = useState(data.settings.enabled);
  const [busy, setBusy] = useState(false);
  const total = data.byAgent.reduce((s, r) => s + r.costLkr, 0);
  const calls = data.byAgent.reduce((s, r) => s + r.calls, 0);
  const watch = data.companies.filter((c) => c.moduleOn && c.budget !== 'ok');
  const failedRate = data.last24h.runs > 0 ? Math.round((data.last24h.failed / data.last24h.runs) * 100) : 0;

  async function toggle(next: boolean) {
    if (!next) {
      const yes = await askConfirm({
        title: 'Turn AI off for every company?',
        message: 'The AI panel closes for everyone and running answers stop. Company settings and history are kept. You can turn it on again here.',
        confirmLabel: 'Turn AI off',
        tone: 'danger',
      });
      if (!yes) return;
    }
    setOn(next);
    setBusy(true);
    const r = await setAiPlatformEnabled(next);
    setBusy(false);
    if (!r.ok) {
      setOn(!next);
      pushStatusToast({ kind: 'error', message: r.error });
      return;
    }
    pushStatusToast({
      kind: 'success',
      message: next ? 'AI is on for companies that have the AI module.' : 'AI is off for every company.',
    });
    router.refresh();
  }

  return (
    <div className="cr-ai-stack">
      <section className="ux-card" aria-label="Platform AI switch">
        <div className="ux-rows">
          <div className="ux-row cr-ai-switch-row">
            <div className="ux-row-text">
              <strong>AI for every company</strong>
              <span className="ux-muted">
                {on
                  ? 'On: companies with the AI module on (Companies tab) can use the AI panel.'
                  : 'Off: no company can use AI. Settings and history are kept.'}
              </span>
            </div>
            <div className="ux-row-side">
              <Badge tone={on ? 'success' : 'neutral'}>{on ? 'On' : 'Off'}</Badge>
              <label className="ux-switch" title={`AI for every company: ${on ? 'on' : 'off'}`}>
                <input
                  type="checkbox"
                  role="switch"
                  checked={on}
                  disabled={busy}
                  aria-label="AI for every company"
                  onChange={(e) => void toggle(e.target.checked)}
                />
                <span aria-hidden />
              </label>
            </div>
          </div>
        </div>
      </section>

      <div className="cr-ai-tiles" role="list">
        <div className="cr-ai-tile" role="listitem">
          <span>Cost in {aiMonthLabel(data.month)}</span>
          <strong>{formatLKR2(total)}</strong>
          <small>{int(calls)} calls</small>
        </div>
        <div className="cr-ai-tile" role="listitem">
          <span>Runs, last 24 hours</span>
          <strong>{int(data.last24h.runs)}</strong>
          <small>
            {data.last24h.failed} failed ({failedRate} %) · {data.last24h.fallbacks} used a fallback
          </small>
        </div>
        <div className="cr-ai-tile" role="listitem">
          <span>Companies low on AI credits</span>
          <strong>{watch.length}</strong>
          <small>{watch.filter((c) => c.budget === 'over').length} out · AI stops until next month or more credits</small>
        </div>
      </div>

      <div className="cr-ai-two">
        <SpendTable title="By provider" rows={data.byProvider} keyLabel="Provider" empty="No AI runs this month." />
        <SpendTable title="By agent" rows={data.byAgent} keyLabel="Agent" empty="No AI usage this month." />
      </div>

      {data.failures.length > 0 ? (
        <section className="ux-card" aria-label="Recent failures">
          <div className="ux-card-head">
            <h2>Recent failures</h2>
            <span>Last 7 days · the provider&apos;s own message</span>
          </div>
          <div className="ux-rows">
            {data.failures.map((f, i) => (
              <div className="ux-row cr-ai-failure" key={`${f.at}-${i}`}>
                <div className="ux-row-text">
                  <strong>
                    {f.company} · {agentLabel(f.agent)}
                  </strong>
                  <span className="ux-muted">
                    {shortDateTime(f.at)}
                    {f.model ? ` · ${f.model}` : ''}
                  </span>
                  <span className="cr-ai-failure-text">{f.error}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {watch.length > 0 ? (
        <section className="ux-card" aria-label="Companies low on AI credits">
          <div className="ux-card-head">
            <h2>Low on AI credits</h2>
            <span>The owner is told when credits run low · none left stops runs</span>
          </div>
          <div className="ux-rows">
            {watch.map((c) => (
              <div className="ux-row" key={c.id}>
                <div className="ux-row-text">
                  <strong>{c.name}</strong>
                  <span className="ux-muted">
                    {credits(c.creditsAvailable)} credits left · {formatLKR2(c.usedLkr)} provider cost this month
                  </span>
                </div>
                <Badge tone={c.budget === 'over' ? 'danger' : 'warning'}>{c.budget === 'over' ? 'Out of credits' : 'Low'}</Badge>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

// ---------- Providers ----------

function keyText(p: AiProviderView): {
  text: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
} {
  switch (p.key.state) {
    case 'saved':
      return {
        text: `Saved ••••${p.key.last4} on ${shortDate(p.key.setAt)}`,
        tone: 'success',
      };
    case 'unreadable':
      return {
        text: `••••${p.key.last4} cannot be opened: save it again`,
        tone: 'danger',
      };
    case 'env':
      return { text: 'From the server environment', tone: 'neutral' };
    default:
      return { text: 'No key', tone: p.enabled ? 'warning' : 'neutral' };
  }
}

function ProviderForm({ p, secretsReady, onClose }: { p: AiProviderView; secretsReady: boolean; onClose: () => void }) {
  const save = useSave();
  const [enabled, setEnabled] = useState(p.enabled ? '1' : '0');
  const [baseUrl, setBaseUrl] = useState(p.baseUrl);
  const [key, setKey] = useState('');
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const compatible = p.adapter === 'openai_compatible';

  function submit(e: React.FormEvent) {
    e.preventDefault();
    save.run(
      () =>
        saveAiProvider({
          provider: p.provider,
          enabled: enabled === '1',
          baseUrl,
        }),
      `${p.displayName} saved.`,
    );
  }
  function saveKey() {
    save.run(
      () => setAiProviderKey({ provider: p.provider, key }),
      `${p.displayName} key saved. Only its last four characters are shown.`,
      () => setKey(''),
    );
  }
  async function removeKey() {
    const yes = await askConfirm({
      title: `Remove the saved ${p.displayName} key?`,
      message: 'BookOne then uses the key in the server environment, if there is one.',
      confirmLabel: 'Remove key',
      tone: 'danger',
    });
    if (yes) save.run(() => removeAiProviderKey(p.provider), `${p.displayName} saved key removed.`);
  }
  async function runTest() {
    setTesting(true);
    setTest(null);
    const r = await testAiProvider(p.provider);
    setTesting(false);
    setTest(
      r.ok
        ? {
            ok: true,
            text: `Works: ${r.value.model} answered "${r.value.reply}" in ${int(r.value.ms)} ms.`,
          }
        : { ok: false, text: r.error },
    );
  }

  return (
    <form className="ux-card" onSubmit={submit} aria-label={`${p.displayName} settings`}>
      <div className="ux-card-head">
        <h2>{p.displayName}</h2>
        <span>{compatible ? 'OpenAI-compatible adapter' : 'Anthropic adapter'}</span>
      </div>
      <div className="ux-card-body">
        <div className="cr-ai-grid">
          <SelectField
            id={`aip-${p.provider}-on`}
            label="Provider"
            value={enabled}
            onChange={setEnabled}
            options={[
              { value: '1', label: 'On' },
              { value: '0', label: 'Off' },
            ]}
            help={`Data goes to: ${p.dataLocation}`}
          />
          {compatible ? (
            <TextField
              id={`aip-${p.provider}-url`}
              label="Address (base URL)"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              help="https:// only"
            />
          ) : (
            <TextField id={`aip-${p.provider}-url`} label="Address (base URL)" value={p.baseUrl} readOnly disabled help="Fixed for Anthropic" />
          )}
        </div>
        <p className="ux-muted cr-ai-note">{p.retentionNote}</p>
        <div className="cr-ai-key">
          <TextField
            id={`aip-${p.provider}-key`}
            label={p.key.state === 'saved' ? 'Replace the key' : 'API key'}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            disabled={!secretsReady}
            help={
              secretsReady
                ? 'Saved encrypted. It is never shown again; only its last four characters.'
                : 'Set PLATFORM_SECRETS_KEY on the server to save keys here.'
            }
          />
          <div className="cr-ai-key-actions">
            <Button type="button" variant="secondary" disabled={!secretsReady || key.trim().length < 8 || save.pending} onClick={saveKey}>
              Save key
            </Button>
            {p.key.state === 'saved' || p.key.state === 'unreadable' ? (
              <Button type="button" variant="ghost" disabled={save.pending} onClick={() => void removeKey()}>
                Remove saved key
              </Button>
            ) : null}
          </div>
        </div>
        {test ? (
          <p className={test.ok ? 'cr-ai-test ok' : 'field-error cr-ai-test'} role="status">
            {test.text}
          </p>
        ) : null}
      </div>
      <Message error={save.error} />
      <div className="ux-card-foot">
        <Button type="button" variant="ghost" onClick={onClose}>
          Close
        </Button>
        <Button type="button" variant="secondary" disabled={testing || p.key.state === 'missing'} onClick={() => void runTest()}>
          {testing ? 'Testing…' : 'Test connection'}
        </Button>
        <Button type="submit" variant="primary" disabled={save.pending}>
          Save
        </Button>
      </div>
    </form>
  );
}

export function AiProviders({ data }: { data: AiConsole }) {
  const [open, setOpen] = useState<string | null>(null);
  const selected = data.providers.find((p) => p.provider === open) ?? null;
  return (
    <div className="cr-ai-stack">
      {!data.secretsKeyReady ? (
        <p className="cr-ai-banner" role="note">
          PLATFORM_SECRETS_KEY is not set on the server, so keys cannot be saved here. BookOne uses ANTHROPIC_API_KEY, OPENAI_API_KEY, DEEPSEEK_API_KEY and
          OPENROUTER_API_KEY from the server environment.
        </p>
      ) : null}
      <section className="ux-card" aria-label="Providers">
        <div className="ux-card-head">
          <h2>Providers</h2>
          <span>A provider answers only when it is on and has a key</span>
        </div>
        <PagedTable
          className="table cr-ai-table"
          head={
            <tr>
              <th>Provider</th>
              <th>Status</th>
              <th>Key</th>
              <th className="cr-ai-opt">Data goes to</th>
              <th />
            </tr>
          }
          rows={data.providers.map((p) => {
            const k = keyText(p);
            return (
              <tr key={p.provider}>
                <td style={{ fontWeight: 700 }}>{p.displayName}</td>
                <td>
                  <Badge tone={p.enabled ? 'success' : 'neutral'}>{p.enabled ? 'On' : 'Off'}</Badge>
                </td>
                <td>
                  <Badge tone={k.tone}>{k.text}</Badge>
                </td>
                <td className="cr-ai-opt">{p.dataLocation}</td>
                <td className="cr-ai-act">
                  <Button type="button" variant="ghost" onClick={() => setOpen(p.provider)} aria-label={`Edit ${p.displayName}`}>
                    Edit
                  </Button>
                </td>
              </tr>
            );
          })}
        />
      </section>
      {selected ? <ProviderForm key={selected.provider} p={selected} secretsReady={data.secretsKeyReady} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

// ---------- Models ----------

type ModelDraft = {
  provider: string;
  modelId: string;
  displayName: string;
  priceInput: string;
  priceOutput: string;
  priceCacheRead: string;
  priceCacheWrite: string;
  contextTokens: string;
  maxOutputTokens: string;
  supportsTools: string;
  effort: string;
  roles: Record<Role, string>;
};

function draftOf(m: AiModelView | null): ModelDraft {
  return {
    provider: m?.provider ?? 'anthropic',
    modelId: m?.modelId ?? '',
    displayName: m?.displayName ?? '',
    priceInput: String(m?.priceInput ?? ''),
    priceOutput: String(m?.priceOutput ?? ''),
    priceCacheRead: String(m?.priceCacheRead ?? 0),
    priceCacheWrite: String(m?.priceCacheWrite ?? 0),
    contextTokens: String(m?.contextTokens ?? 128000),
    maxOutputTokens: String(m?.maxOutputTokens ?? 16000),
    supportsTools: m && !m.supportsTools ? '0' : '1',
    effort: m?.effort ?? '',
    roles: Object.fromEntries(ROLES.map((r) => [r, m?.approvedRoles.includes(r) ? '1' : '0'])) as Record<Role, string>,
  };
}

function ModelForm({ model, providers, onClose }: { model: AiModelView | null; providers: AiProviderView[]; onClose: () => void }) {
  const save = useSave();
  const [f, setF] = useState<ModelDraft>(() => draftOf(model));
  const set = (k: keyof Omit<ModelDraft, 'roles'>) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const editing = Boolean(model);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    save.run(
      () =>
        saveAiModel({
          id: model?.id,
          provider: f.provider,
          modelId: f.modelId,
          displayName: f.displayName,
          priceInput: num(f.priceInput),
          priceOutput: num(f.priceOutput),
          priceCacheRead: num(f.priceCacheRead || '0'),
          priceCacheWrite: num(f.priceCacheWrite || '0'),
          contextTokens: Math.round(num(f.contextTokens)),
          maxOutputTokens: Math.round(num(f.maxOutputTokens)),
          supportsTools: f.supportsTools === '1',
          effort: f.effort || null,
          approvedRoles: ROLES.filter((r) => f.roles[r] === '1'),
        }),
      editing ? `${f.displayName} saved.` : `${f.displayName} added to the catalog.`,
      onClose,
    );
  }

  return (
    <form className="ux-card" onSubmit={submit} aria-label={editing ? `Edit ${model?.displayName}` : 'Add a model'}>
      <div className="ux-card-head">
        <h2>{editing ? model?.displayName : 'Add a model'}</h2>
        <span>Prices in USD per million tokens · approve a role only after the evals pass</span>
      </div>
      <div className="ux-card-body">
        <div className="cr-ai-grid">
          <SelectField
            id="aim-provider"
            label="Provider"
            value={f.provider}
            onChange={set('provider')}
            options={providers.map((p) => ({
              value: p.provider,
              label: p.displayName,
            }))}
            disabled={editing}
            disabledReason="A model keeps its provider; add a new model instead."
          />
          <TextField
            id="aim-id"
            label="Model id"
            value={f.modelId}
            onChange={(e) => set('modelId')(e.target.value)}
            disabled={editing}
            help="Exactly as the provider names it"
          />
          <TextField id="aim-name" label="Name shown" value={f.displayName} onChange={(e) => set('displayName')(e.target.value)} />
          <TextField id="aim-in" label="Input price" inputMode="decimal" value={f.priceInput} onChange={(e) => set('priceInput')(e.target.value)} />
          <TextField id="aim-out" label="Output price" inputMode="decimal" value={f.priceOutput} onChange={(e) => set('priceOutput')(e.target.value)} />
          <TextField
            id="aim-cr"
            label="Cache read price"
            inputMode="decimal"
            value={f.priceCacheRead}
            onChange={(e) => set('priceCacheRead')(e.target.value)}
          />
          <TextField
            id="aim-cw"
            label="Cache write price"
            inputMode="decimal"
            value={f.priceCacheWrite}
            onChange={(e) => set('priceCacheWrite')(e.target.value)}
          />
          <TextField id="aim-ctx" label="Context (tokens)" inputMode="numeric" value={f.contextTokens} onChange={(e) => set('contextTokens')(e.target.value)} />
          <TextField
            id="aim-max"
            label="Most output (tokens)"
            inputMode="numeric"
            value={f.maxOutputTokens}
            onChange={(e) => set('maxOutputTokens')(e.target.value)}
          />
          <SelectField
            id="aim-tools"
            label="Uses tools"
            value={f.supportsTools}
            onChange={set('supportsTools')}
            options={[
              { value: '1', label: 'Yes' },
              { value: '0', label: 'No' },
            ]}
          />
          <SelectField
            id="aim-effort"
            label="Effort"
            value={f.effort}
            onChange={set('effort')}
            options={[
              { value: '', label: "The model's default" },
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High' },
              { value: 'xhigh', label: 'Extra high' },
              { value: 'max', label: 'Max' },
            ]}
            disabled={f.provider !== 'anthropic'}
            disabledReason="Effort is an Anthropic setting."
          />
        </div>
        <fieldset className="cr-ai-roles">
          <legend>Approved for</legend>
          <div className="cr-ai-grid">
            {ROLES.map((r) => (
              <SelectField
                key={r}
                id={`aim-role-${r}`}
                label={ROLE_LABEL[r]}
                value={f.roles[r]}
                onChange={(v) => setF((x) => ({ ...x, roles: { ...x.roles, [r]: v } }))}
                options={[
                  { value: '1', label: 'Approved' },
                  { value: '0', label: 'Not approved' },
                ]}
              />
            ))}
          </div>
        </fieldset>
      </div>
      <Message error={save.error} />
      <div className="ux-card-foot">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={save.pending}>
          {editing ? 'Save model' : 'Add model'}
        </Button>
      </div>
    </form>
  );
}

export function AiModels({ data }: { data: AiConsole }) {
  const save = useSave();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const editing = open && open !== 'new' ? (data.models.find((m) => m.id === open) ?? null) : null;
  const providerName = (p: string) => data.providers.find((x) => x.provider === p)?.displayName ?? p;

  async function retire(m: AiModelView) {
    const yes = await askConfirm({
      title: `Retire ${m.displayName}?`,
      message: 'It stays in past runs and costs, but no role can use it again. To use it again, add it as a new model.',
      confirmLabel: 'Retire model',
      tone: 'danger',
    });
    if (yes) save.run(() => retireAiModel(m.id), `${m.displayName} retired.`);
  }

  return (
    <div className="cr-ai-stack">
      <section className="ux-card" aria-label="Model catalog">
        <div className="ux-card-head">
          <h2>Model catalog</h2>
          <Button type="button" variant="secondary" onClick={() => setOpen('new')}>
            Add model
          </Button>
        </div>
        <PagedTable
          className="table cr-ai-table cr-ai-models"
          head={
            <tr>
              <th>Model</th>
              <th className="cr-ai-opt">Provider</th>
              <th className="num">In / out</th>
              <th className="num cr-ai-opt">Context</th>
              <th>Approved for</th>
              <th className="cr-ai-opt">Used</th>
              <th />
            </tr>
          }
          rows={data.models.map((m) => (
            <tr key={m.id} className={m.retired ? 'cr-ai-retired' : undefined}>
              <td>
                <strong>{m.displayName}</strong>
                <span className="cr-ai-sub">{m.modelId}</span>
              </td>
              <td className="cr-ai-opt">{providerName(m.provider)}</td>
              <td className="num">
                {m.priceInput} / {m.priceOutput}
                <span className="cr-ai-sub">
                  cache {m.priceCacheRead} / {m.priceCacheWrite}
                </span>
              </td>
              <td className="num cr-ai-opt">{int(m.contextTokens)}</td>
              <td>
                {m.retired ? (
                  <Badge tone="neutral">Retired</Badge>
                ) : m.approvedRoles.length === 0 ? (
                  <span className="ux-muted">Not approved</span>
                ) : (
                  <span className="cr-ai-chips">
                    {m.approvedRoles.map((r) => (
                      <Badge key={r} tone="info">
                        {r}
                      </Badge>
                    ))}
                  </span>
                )}
                {m.approvedAt && !m.retired ? <span className="cr-ai-sub">since {shortDate(m.approvedAt)}</span> : null}
              </td>
              <td className="cr-ai-opt">
                {m.defaultRoles.length > 0 ? `Defaults: ${m.defaultRoles.join(', ')}` : ''}
                {m.companies > 0 ? (
                  <span className="cr-ai-sub">
                    {m.companies} {m.companies === 1 ? 'company' : 'companies'}
                  </span>
                ) : null}
                {m.defaultRoles.length === 0 && m.companies === 0 ? <span className="ux-muted">Not used</span> : null}
              </td>
              <td className="cr-ai-act">
                {m.retired ? null : (
                  <>
                    <Button type="button" variant="ghost" onClick={() => setOpen(m.id)} aria-label={`Edit ${m.displayName}`}>
                      Edit
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => void retire(m)} aria-label={`Retire ${m.displayName}`}>
                      Retire
                    </Button>
                  </>
                )}
              </td>
            </tr>
          ))}
        />
        <Message error={save.error} />
      </section>
      {open ? <ModelForm key={open} model={editing} providers={data.providers} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

// ---------- Defaults ----------

export function AiDefaults({ data }: { data: AiConsole }) {
  const save = useSave();
  const [roles, setRoles] = useState<Record<Role, [string, string, string]>>(
    () => Object.fromEntries(ROLES.map((r) => [r, [0, 1, 2].map((i) => data.settings.roles[r]?.[i] ?? '')])) as Record<Role, [string, string, string]>,
  );
  const [cr, setCr] = useState(() => ({
    markup: String(data.settings.credits.markup),
    monthlyAllowance: String(data.settings.credits.monthlyAllowance),
    trialAllowance: String(data.settings.credits.trialAllowance),
    validMonths: String(data.settings.credits.validMonths),
    lowWarning: String(data.settings.credits.lowWarning),
  }));
  const setCredit = (k: keyof typeof cr) => (e: React.ChangeEvent<HTMLInputElement>) => setCr((x) => ({ ...x, [k]: e.target.value }));
  const [rate, setRate] = useState(String(data.settings.usdToLkr));
  const optionsFor = useMemo(
    () => (r: Role) => data.models.filter((m) => !m.retired && m.approvedRoles.includes(r)).map((m) => ({ value: m.id, label: m.displayName })),
    [data.models],
  );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    save.run(
      () =>
        saveAiDefaults({
          roles: Object.fromEntries(ROLES.map((r) => [r, roles[r].filter(Boolean)])),
          credits: {
            markup: num(cr.markup),
            monthlyAllowance: num(cr.monthlyAllowance),
            trialAllowance: num(cr.trialAllowance),
            validMonths: num(cr.validMonths),
            lowWarning: num(cr.lowWarning),
          },
          usdToLkr: num(rate),
        }),
      'AI defaults saved. They apply to the next question.',
    );
  }

  const setRole = (r: Role, i: number) => (v: string) =>
    setRoles((x) => {
      const next = [...x[r]] as [string, string, string];
      next[i] = v;
      return { ...x, [r]: next };
    });

  return (
    <form className="cr-ai-stack" onSubmit={submit} aria-label="AI defaults">
      <section className="ux-card" aria-label="Models for each role">
        <div className="ux-card-head">
          <h2>Models for each role</h2>
          <span>Every company starts with these · a fallback answers when the model before it cannot</span>
        </div>
        <div className="ux-card-body">
          {ROLES.map((r) => {
            const options = optionsFor(r);
            const required = r === 'main' || r === 'light';
            return (
              <div className="cr-ai-grid cr-ai-role" key={r}>
                <SelectField
                  id={`aid-${r}-0`}
                  label={ROLE_LABEL[r]}
                  value={roles[r][0]}
                  onChange={setRole(r, 0)}
                  options={required ? options : [{ value: '', label: 'Same as main' }, ...options]}
                  emptyReason="No model is approved for this role yet. Approve one in Models."
                />
                {[1, 2].map((i) => (
                  <SelectField
                    key={i}
                    id={`aid-${r}-${i}`}
                    label={`Fallback ${i}`}
                    value={roles[r][i]}
                    onChange={setRole(r, i)}
                    options={[{ value: '', label: 'None' }, ...options]}
                    disabled={!roles[r][i - 1]}
                    disabledReason="Choose the one before first."
                  />
                ))}
              </div>
            );
          })}
        </div>
      </section>
      <section className="ux-card" aria-label="AI credits and rate">
        <div className="ux-card-head">
          <h2>AI credits</h2>
          <span>1 credit = LKR 1 of AI use at the provider&apos;s cost × the markup</span>
        </div>
        <div className="ux-card-body">
          <p className="ux-muted cr-ai-note">
            Every company with full access gets the monthly allowance; a trial gets its own once. More are bought in Subscription as packs. The
            owner may also set a monthly limit of their own.
          </p>
          <div className="cr-ai-grid">
            <TextField id="aic-markup" label="Markup" inputMode="decimal" value={cr.markup} onChange={setCredit('markup')} help="1.5 adds half to the provider's cost" />
            <TextField
              id="aic-month"
              label="Monthly allowance (credits)"
              inputMode="numeric"
              value={cr.monthlyAllowance}
              onChange={setCredit('monthlyAllowance')}
              help="Per company, each month; not carried over"
            />
            <TextField
              id="aic-trial"
              label="Trial allowance (credits)"
              inputMode="numeric"
              value={cr.trialAllowance}
              onChange={setCredit('trialAllowance')}
              help="Once, for the whole trial"
            />
            <TextField
              id="aic-valid"
              label="Bought credits valid (months)"
              inputMode="numeric"
              value={cr.validMonths}
              onChange={setCredit('validMonths')}
              help="Then they expire"
            />
            <TextField
              id="aic-low"
              label="Warn below (credits)"
              inputMode="numeric"
              value={cr.lowWarning}
              onChange={setCredit('lowWarning')}
              help="When the allowance is used and bought credits fall below this"
            />
            <TextField
              id="aib-rate"
              label="LKR for one US dollar"
              inputMode="decimal"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              help="Turns provider prices into LKR"
            />
          </div>
        </div>
      </section>
      <Message error={save.error} />
      <div className="cr-ai-actions">
        <Button type="submit" variant="primary" disabled={save.pending}>
          Save defaults
        </Button>
      </div>
    </form>
  );
}

// ---------- Companies ----------

export function AiCompanies({ data }: { data: AiConsole }) {
  const save = useSave();
  const [q, setQ] = useState('');
  const rows = data.companies.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()));

  async function give(c: AiCompanyView) {
    const raw = await askText({
      title: `Give AI credits to ${c.name}`,
      message: `${credits(c.creditsAvailable)} credits left now. Given credits are used after the month's allowance and stay valid like bought ones.`,
      label: 'Credits',
      placeholder: '500',
      confirmLabel: 'Next',
    });
    if (raw === null) return;
    const amount = num(raw);
    if (!Number.isInteger(amount) || amount < 1) return pushStatusToast({ kind: 'error', message: 'Enter a whole number of credits.' });
    const note = await askText({
      title: `Why ${amount.toLocaleString('en-LK')} credits for ${c.name}?`,
      message: 'Kept in the audit log and on the company\'s credits.',
      label: 'Reason',
      placeholder: 'Goodwill for a failed import',
      confirmLabel: 'Give credits',
    });
    if (note === null) return;
    save.run(() => giveAiCredits({ tenantId: c.id, credits: amount, note }), `${amount.toLocaleString('en-LK')} AI credits given to ${c.name}.`);
  }

  return (
    <section className="ux-card" aria-label="Companies">
      <div className="ux-card-head cr-ai-companies-head">
        <h2>Companies</h2>
        <TextField id="aic-q" label="Find a company" value={q} onChange={(e) => setQ(e.target.value)} className="cr-ai-find" />
      </div>
      {rows.length === 0 ? (
        <p className="ux-empty">No company matches.</p>
      ) : (
        <PagedTable
          key={q}
          className="table cr-ai-table cr-ai-companies"
          head={
            <tr>
              <th>Company</th>
              <th>AI module</th>
              <th className="cr-ai-opt">Owner&apos;s switch</th>
              <th className="cr-ai-opt">Models</th>
              <th className="num">AI credits</th>
              <th className="num cr-ai-opt">Cost this month</th>
              <th className="cr-ai-opt">Last run</th>
              <th />
            </tr>
          }
          rows={rows.map((c) => (
            <tr key={c.id}>
              <td>
                <strong>{c.name}</strong>
                <span className="cr-ai-sub" style={{ textTransform: 'capitalize' }}>
                  {c.plan}
                  {c.status !== 'active' ? ` · ${c.status}` : ''}
                </span>
              </td>
              <td>
                <ModuleSwitch companyId={c.id} companyName={c.name} moduleKey="ai" moduleName="AI" on={c.moduleOn} />
              </td>
              <td className="cr-ai-opt">
                <Badge tone={c.companyOn ? 'success' : 'neutral'}>{c.companyOn ? 'On' : 'Off'}</Badge>
              </td>
              <td className="cr-ai-opt">{c.overrides.length > 0 ? `Own: ${c.overrides.join(', ')}` : <span className="ux-muted">Defaults</span>}</td>
              <td className="num">
                {credits(c.creditsAvailable)}
                {c.creditsAvailable !== null ? (
                  <span className="cr-ai-sub">
                    {credits(c.allowanceLeft)} allowance · {credits(c.purchasedLeft)} bought
                  </span>
                ) : null}
                {c.budget !== 'ok' ? <Badge tone={c.budget === 'over' ? 'danger' : 'warning'}>{c.budget === 'over' ? 'Out' : 'Low'}</Badge> : null}
              </td>
              <td className="num cr-ai-opt">
                {formatLKR2(c.usedLkr)}
                {c.ownerBudgetLkr !== null ? <span className="cr-ai-sub">owner&apos;s limit {formatLKR2(c.ownerBudgetLkr)}</span> : null}
              </td>
              <td className="cr-ai-opt">
                {shortDate(c.lastRunAt)}
                {c.runs > 0 ? <span className="cr-ai-sub">{c.runs} this month</span> : null}
              </td>
              <td className="cr-ai-act">
                <Button type="button" variant="ghost" onClick={() => void give(c)} aria-label={`Give AI credits to ${c.name}`}>
                  Give credits
                </Button>
              </td>
            </tr>
          ))}
        />
      )}
      <Message error={save.error} />
    </section>
  );
}
