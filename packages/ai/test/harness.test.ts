import { describe, expect, it } from 'vitest';
import { costUsd, toLkr } from '../src/cost';
import { ProviderError } from '../src/errors';
import { runAgent, type StepRecord, type Tool } from '../src/harness';
import { resolveRole, type CatalogModel, type ProviderConfig } from '../src/roles';
import { openSecret, parseSecretsKey, sealSecret } from '../src/secrets';
import type { Block, ChatRequest, ModelAdapter, ModelEvent, ModelSpec, Usage } from '../src/types';
import { validateInput } from '../src/validate';
import { deepseek, sonnet } from './helpers';

type Turn = { content: Block[]; stop?: 'end' | 'tool_use' | 'max_tokens' | 'refusal'; usage?: Partial<Usage>; detail?: string } | ProviderError;

/** A model that answers from a script, and remembers what it was sent. */
function scripted(turns: Turn[]): ModelAdapter & { requests: Array<{ spec: ModelSpec; request: ChatRequest }> } {
  const requests: Array<{ spec: ModelSpec; request: ChatRequest }> = [];
  let i = 0;
  return {
    requests,
    async *chat(spec, request): AsyncGenerator<ModelEvent> {
      requests.push({ spec, request: { ...request, messages: [...request.messages] } });
      const turn = turns[i]!;
      i += 1;
      if (turn instanceof ProviderError) throw turn;
      for (const b of turn.content) if (b.type === 'text') yield { type: 'text', text: b.text };
      yield { type: 'message', content: turn.content };
      yield { type: 'usage', usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, ...turn.usage } };
      yield { type: 'stop', reason: turn.stop ?? 'end', detail: turn.detail, servedBy: spec.modelId };
    },
  };
}

const tb: Tool = {
  name: 'trial_balance',
  description: 'Trial balance',
  inputSchema: { type: 'object', properties: { as_of: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } }, required: ['as_of'], additionalProperties: false },
  run: async (input: { as_of: string }) => ({ content: `TB as of ${input.as_of}: 4000 Sales 1,250,000.00`, summary: 'TB 30 Nov' }),
};
const ask = [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Sales in November?' }] }];
const call = (id: string, input: unknown, name = 'trial_balance'): Block => ({ type: 'tool_call', id, name, input });
const noSleep = async () => {};

describe('agent loop', () => {
  it('runs the tools the model calls, returns their results, and finishes on the answer; every call is a step', async () => {
    const model = scripted([
      { content: [{ type: 'text', text: 'Checking.' }, call('t1', { as_of: '2026-11-30' })], stop: 'tool_use' },
      { content: [{ type: 'text', text: 'Sales were LKR 1,250,000.00.' }] },
    ]);
    const steps: StepRecord[] = [];
    const text: string[] = [];
    const r = await runAgent({
      models: [sonnet],
      system: 'S',
      messages: ask,
      tools: [tb],
      adapters: { anthropic: model },
      onStep: (s) => {
        steps.push(s);
      },
      onEvent: (e) => {
        if (e.type === 'text') text.push(e.text);
      },
    });
    expect(r.status).toBe('done');
    expect(r.messages.map((m) => m.role)).toEqual(['assistant', 'user', 'assistant']);
    expect(r.messages[1]!.content).toEqual([{ type: 'tool_result', id: 't1', content: 'TB as of 2026-11-30: 4000 Sales 1,250,000.00' }]);
    expect(model.requests[1]!.request.messages).toHaveLength(3);
    expect(steps.map((s) => `${s.stepNo}:${s.kind}${s.tool ? `:${s.tool}` : ''}`)).toEqual(['1:model', '2:tool:trial_balance', '3:model']);
    expect(steps[1]).toMatchObject({ resultSummary: 'TB 30 Nov', input: { as_of: '2026-11-30' } });
    expect(steps[1]!.resultHash).toMatch(/^[0-9a-f]{64}$/);
    expect(text.join('')).toBe('Checking.Sales were LKR 1,250,000.00.');
    expect(r.usage).toEqual({ inputTokens: 2000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(r.costUsd).toBeCloseTo(costUsd(r.usage, sonnet.prices), 6);
  });

  it('answers an unknown tool, a bad input or a failing tool with an error result, never by running it', async () => {
    let ran = 0;
    const failing: Tool = { ...tb, name: 'failing', run: async () => { ran += 1; throw new Error('database down'); } };
    const model = scripted([
      { content: [call('a', {}, 'delete_everything'), call('b', { as_of: 'last month' }), call('c', { as_of: '2026-11-30', extra: 1 }), call('d', { as_of: '2026-11-30' }, 'failing')], stop: 'tool_use' },
      { content: [{ type: 'text', text: 'Sorry.' }] },
    ]);
    const r = await runAgent({ models: [sonnet], system: 'S', messages: ask, tools: [tb, failing], adapters: { anthropic: model } });
    const results = r.messages[1]!.content as Array<Extract<Block, { type: 'tool_result' }>>;
    expect(results.map((x) => [x.id, x.isError, x.content])).toEqual([
      ['a', true, 'There is no tool named delete_everything.'],
      ['b', true, 'The tool input was not valid: input.as_of is not in the expected format.'],
      ['c', true, 'The tool input was not valid: input.extra is not expected.'],
      ['d', true, 'The tool failed: database down'],
    ]);
    expect(ran).toBe(1);
  });

  it('stops at the step limit and at the budget, keeping the history valid', async () => {
    const loop = Array.from({ length: 10 }, (_, i): Turn => ({ content: [call(`t${i}`, { as_of: '2026-11-30' })], stop: 'tool_use' }));
    const r = await runAgent({ models: [sonnet], system: 'S', messages: ask, tools: [tb], adapters: { anthropic: scripted(loop) }, limits: { maxSteps: 5 } });
    expect(r).toMatchObject({ status: 'stopped', note: 'step_limit' });
    expect(r.messages.at(-1)!.role).toBe('user'); // the last tool call has its result
    const costly = scripted([{ content: [call('t1', { as_of: '2026-11-30' })], stop: 'tool_use', usage: { inputTokens: 400_000 } }]);
    const b = await runAgent({ models: [sonnet], system: 'S', messages: ask, tools: [tb], adapters: { anthropic: costly }, limits: { maxCostUsd: 0.5 } });
    expect(b).toMatchObject({ status: 'over_budget', steps: 2 });
  });

  it('never runs a tool from a cut-off answer, and reports a refusal', async () => {
    let ran = 0;
    const counting: Tool = { ...tb, run: async () => { ran += 1; return 'x'; } };
    const cut = await runAgent({ models: [sonnet], system: 'S', messages: ask, tools: [counting], adapters: { anthropic: scripted([{ content: [call('t', { as_of: '2026-11-30' })], stop: 'max_tokens' }]) } });
    expect(cut).toMatchObject({ status: 'done', note: 'max_tokens' });
    expect(ran).toBe(0);
    const refused = await runAgent({ models: [sonnet], system: 'S', messages: ask, tools: [tb], adapters: { anthropic: scripted([{ content: [], stop: 'refusal', detail: 'cyber' }]) } });
    expect(refused).toMatchObject({ status: 'failed', note: 'refusal:cyber', messages: [] });
  });

  it('retries a busy provider once, then moves to the next model and stays there', async () => {
    const busy = () => new ProviderError('anthropic', 'overloaded', 'anthropic 529');
    const anthropic = scripted([busy(), busy()]);
    const other = scripted([
      { content: [call('t1', { as_of: '2026-11-30' })], stop: 'tool_use' },
      { content: [{ type: 'text', text: 'Done.' }] },
    ]);
    const waits: number[] = [];
    const events: string[] = [];
    const r = await runAgent({
      models: [sonnet, deepseek],
      system: 'S',
      messages: ask,
      tools: [tb],
      adapters: { anthropic, openai_compatible: other },
      sleep: async (ms) => {
        waits.push(ms);
      },
      onEvent: (e) => {
        if (e.type === 'fallback') events.push(`${e.from}->${e.to}`);
      },
    });
    expect(r).toMatchObject({ status: 'done', fallbacks: 1, provider: 'deepseek', model: 'deepseek-chat' });
    expect(anthropic.requests).toHaveLength(2);
    expect(other.requests).toHaveLength(2);
    expect(waits).toEqual([1000]);
    expect(events).toEqual(['claude-sonnet-5-5->deepseek-chat']);
  });

  it('fails with the provider message when no model can answer; a wrong key is not retried', async () => {
    const anthropic = scripted([new ProviderError('anthropic', 'auth', 'anthropic 401: invalid x-api-key')]);
    const steps: StepRecord[] = [];
    const r = await runAgent({ models: [sonnet], system: 'S', messages: ask, tools: [], adapters: { anthropic }, sleep: noSleep, onStep: (s) => { steps.push(s); } });
    expect(r).toMatchObject({ status: 'failed', note: 'anthropic 401: invalid x-api-key' });
    expect(anthropic.requests).toHaveLength(1);
    expect(steps).toEqual([expect.objectContaining({ kind: 'model', error: 'anthropic 401: invalid x-api-key' })]);
    const none = await runAgent({ models: [], system: 'S', messages: ask, tools: [] });
    expect(none).toMatchObject({ status: 'failed', note: 'No AI model is available for this.' });
  });

  it('stops when the person stops it', async () => {
    const controller = new AbortController();
    const slow: Tool = { ...tb, run: async () => { controller.abort(); return 'x'; } };
    const r = await runAgent({
      models: [sonnet],
      system: 'S',
      messages: ask,
      tools: [slow],
      signal: controller.signal,
      adapters: { anthropic: scripted([{ content: [call('t', { as_of: '2026-11-30' })], stop: 'tool_use' }, { content: [] }]) },
    });
    expect(r).toMatchObject({ status: 'stopped', note: 'aborted' });
  });
});

describe('cost', () => {
  it('prices each kind of token, and a long prompt at the higher rate', () => {
    expect(costUsd({ inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 400_000 }, sonnet.prices)).toBeCloseTo(2 + 1 + 0.2 + 1, 6);
    const haiku = { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, long: { aboveTokens: 100_000, input: 0.5, output: 2.5 } };
    expect(costUsd({ inputTokens: 100_000, outputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0 }, haiku)).toBeCloseTo(0.01 + 0.0005, 6);
    expect(costUsd({ inputTokens: 100_001, outputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0 }, haiku)).toBeCloseTo(0.0500005 + 0.0025, 6);
    expect(toLkr(0.0123, 300)).toBe(3.69);
  });
});

describe('roles', () => {
  const models: CatalogModel[] = [
    { id: 's', provider: 'anthropic', modelId: 'claude-sonnet-5-5', displayName: 'Sonnet', prices: sonnet.prices, maxOutputTokens: 64000, approvedRoles: ['main', 'reconcile'], retired: false, options: {} },
    { id: 'h', provider: 'anthropic', modelId: 'claude-haiku-5-5', displayName: 'Haiku', prices: sonnet.prices, maxOutputTokens: 16000, approvedRoles: ['light'], retired: false, options: {} },
    { id: 'd', provider: 'deepseek', modelId: 'deepseek-chat', displayName: 'DeepSeek', prices: deepseek.prices, maxOutputTokens: 8000, approvedRoles: ['main'], retired: false, options: {} },
    { id: 'old', provider: 'anthropic', modelId: 'claude-old', displayName: 'Old', prices: sonnet.prices, maxOutputTokens: 8000, approvedRoles: ['main'], retired: true, options: {} },
  ];
  const providers: ProviderConfig[] = [
    { provider: 'anthropic', adapter: 'anthropic', enabled: true, baseUrl: 'https://api.anthropic.com' },
    { provider: 'deepseek', adapter: 'openai_compatible', enabled: false, baseUrl: 'https://api.deepseek.com' },
  ];
  const keyFor = (p: string) => (p === 'anthropic' ? 'k' : null);

  it('uses the company list over the platform list, in order, skipping models that cannot answer and saying why', () => {
    const platformRoles = { main: ['s', 'd'], light: ['h'] };
    expect(resolveRole('main', { platformRoles, models, providers, keyFor }).specs.map((s) => s.modelId)).toEqual(['claude-sonnet-5-5']);
    const r = resolveRole('main', { platformRoles, companyRoles: { main: ['old', 'h', 'gone', 'd', 's', 's'] }, models, providers, keyFor });
    expect(r.specs.map((s) => s.modelId)).toEqual(['claude-sonnet-5-5']);
    expect(r.skipped).toEqual([
      { modelId: 'claude-old', reason: 'retired' },
      { modelId: 'claude-haiku-5-5', reason: 'not_approved' },
      { modelId: 'gone', reason: 'unknown' },
      { modelId: 'deepseek-chat', reason: 'provider_off' },
    ]);
    const onButNoKey = resolveRole('main', { platformRoles: { main: ['d'] }, models, providers: [{ ...providers[1]!, enabled: true }], keyFor });
    expect(onButNoKey).toEqual({ specs: [], skipped: [{ modelId: 'deepseek-chat', reason: 'no_key' }] });
    expect(resolveRole('light', { platformRoles, companyRoles: { main: ['s'] }, models, providers, keyFor }).specs[0]).toMatchObject({
      modelId: 'claude-haiku-5-5',
      adapter: 'anthropic',
      apiKey: 'k',
      baseUrl: 'https://api.anthropic.com',
    });
  });
});

describe('provider keys at rest', () => {
  const key = parseSecretsKey('ab'.repeat(32));

  it('seals with AES-256-GCM: a fresh nonce each time, the last four shown, bound to its provider', () => {
    const a = sealSecret('  sk-ant-test-0000000000wxyz ', 'anthropic', key);
    const b = sealSecret('sk-ant-test-0000000000wxyz', 'anthropic', key);
    expect(a.last4).toBe('wxyz');
    expect(a.nonce).toHaveLength(12);
    expect(a.tag).toHaveLength(16);
    expect(a.nonce.equals(b.nonce)).toBe(false);
    expect(a.ciphertext.toString('utf8')).not.toContain('sk-ant');
    expect(openSecret(a, 'anthropic', key)).toBe('sk-ant-test-0000000000wxyz');
    expect(() => openSecret(a, 'openai', key)).toThrow();
    expect(() => openSecret({ ...a, tag: Buffer.alloc(16) }, 'anthropic', key)).toThrow();
    expect(() => openSecret(a, 'anthropic', parseSecretsKey(Buffer.alloc(32, 1).toString('base64')))).toThrow();
  });

  it('refuses a missing or short server key and a too-short provider key', () => {
    expect(() => parseSecretsKey(undefined)).toThrow(/not set/);
    expect(() => parseSecretsKey('abcd')).toThrow(/32 bytes/);
    expect(() => sealSecret('short', 'anthropic', key)).toThrow(/too short/);
  });
});

describe('tool input check', () => {
  it('checks types, required and extra properties, enums, ranges and nested items', () => {
    const schema = {
      type: 'object' as const,
      properties: {
        kind: { type: 'string' as const, enum: ['sales', 'purchases'] },
        limit: { type: 'integer' as const, minimum: 1, maximum: 50 },
        codes: { type: 'array' as const, items: { type: 'string' as const, maxLength: 4 } },
        note: { type: ['string', 'null'] as Array<'string' | 'null'> },
      },
      required: ['kind', 'limit', 'codes', 'note'],
      additionalProperties: false,
    };
    expect(validateInput(schema, { kind: 'sales', limit: 10, codes: ['1000'], note: null })).toBeNull();
    expect(validateInput(schema, { kind: 'stock', limit: 10, codes: [], note: null })).toBe('input.kind should be one of sales, purchases');
    expect(validateInput(schema, { kind: 'sales', limit: 1.5, codes: [], note: null })).toBe('input.limit should be integer');
    expect(validateInput(schema, { kind: 'sales', limit: 51, codes: [], note: null })).toBe('input.limit should be at most 50');
    expect(validateInput(schema, { kind: 'sales', limit: 1, codes: ['10000'], note: null })).toBe('input.codes[0] is longer than 4');
    expect(validateInput(schema, { kind: 'sales', limit: 1, codes: [] })).toBe('input.note is missing');
    expect(validateInput(schema, 'sales')).toBe('input should be object');
  });
});
