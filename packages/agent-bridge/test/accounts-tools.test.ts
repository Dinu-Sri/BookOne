import { describe, expect, it } from 'vitest';
import { defaultPolicy, type Actor } from '../src/contracts';
import { fixtureExtractor } from '../src/extraction';
import { handleMcpJsonRpc } from '../src/mcp';
import { AgentBridgeService, TOOL_NAMES, recordingPostingPort, toolsForActor, type AccountsPort } from '../src/service';
import { MemoryStore } from '../src/store';

/** Deferred revenue and foreign currency for assistants: read only; nothing releases revenue, saves a rate or values a month. */
const actor: Actor = { userId: 'u1', tenantId: 't1', connectionId: 'conn-1', clientId: 'bookone-claude', capabilities: ['read'] };

async function call(name: string, args: Record<string, unknown> = {}, opts: { enabled?: boolean; wired?: boolean; calls?: unknown[] } = {}) {
  const store = new MemoryStore();
  await store.setFlags('t1', { enabled: opts.enabled ?? true, draftOnly: true, postingDisabled: true });
  const read = async (tenantId: string, filter: object) => {
    opts.calls?.push({ tenantId, ...filter });
    return { ok: true };
  };
  const accounts: AccountsPort = { deferredRevenue: read, foreignCurrency: read };
  const service = new AgentBridgeService({ store, extractor: fixtureExtractor, posting: recordingPostingPort(), accounts: opts.wired === false ? undefined : accounts, policyFor: async () => defaultPolicy() });
  const r = await handleMcpJsonRpc({ body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, service, actor });
  return { ...(r.result as { structuredContent?: Record<string, unknown> } | undefined)?.structuredContent, refused: r.error?.message } as Record<string, unknown>;
}

describe('AgentBridge deferred revenue and foreign currency', () => {
  it('are read tools, and no tool releases, revalues or saves a rate', () => {
    expect(toolsForActor(actor)).toEqual(expect.arrayContaining(['list_deferred_revenue', 'list_foreign_currency']));
    expect(TOOL_NAMES.filter((n) => /deferred|release|revalu|currency|_rate/i.test(n))).toEqual(['list_deferred_revenue', 'list_foreign_currency']);
  });
  it('read the company of the caller only, with the filter', async () => {
    const calls: unknown[] = [];
    expect((await call('list_deferred_revenue', { status: 'earning' }, { calls })).ok).toBe(true);
    expect((await call('list_foreign_currency', { month: '2026-05' }, { calls })).ok).toBe(true);
    expect(calls).toEqual([{ tenantId: 't1', status: 'earning' }, { tenantId: 't1', month: '2026-05' }]);
  });
  it('refuse a wrong filter, a company with assistants off, and a runtime without them', async () => {
    for (const [name, args] of [['list_deferred_revenue', { status: 'late' }], ['list_foreign_currency', { month: 'May' }]] as const) expect(JSON.stringify(await call(name, args))).toMatch(/INVALID_ARGUMENT|status|month/);
    expect(JSON.stringify(await call('list_deferred_revenue', {}, { enabled: false }))).toMatch(/FEATURE_DISABLED|off/);
    expect((await call('list_foreign_currency', {}, { wired: false })).code).toBe('FEATURE_DISABLED');
  });
});
