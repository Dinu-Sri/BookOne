import { describe, expect, it } from 'vitest';
import { defaultPolicy, type Actor } from '../src/contracts';
import { MemoryStore } from '../src/store';
import { AgentBridgeService, TOOL_NAMES, recordingPostingPort, toolsForActor, type AssetPort } from '../src/service';
import { fixtureExtractor } from '../src/extraction';
import { handleMcpJsonRpc } from '../src/mcp';

/** Fixed assets for assistants (docs/ASSETS_MODULE_DESIGN.md): read only; nothing adds, depreciates or disposes. */

function actor(capabilities: Actor['capabilities']): Actor {
  return { userId: 'u1', tenantId: 't1', connectionId: 'conn-1', clientId: 'bookone-claude', capabilities };
}

async function svc(enabled = true, calls: unknown[] = [], wired = true) {
  const store = new MemoryStore();
  await store.setFlags('t1', { enabled, draftOnly: true, postingDisabled: true });
  const assets: AssetPort = {
    list: async (tenantId, filter) => {
      calls.push({ tenantId, ...filter });
      return { ok: true, items: [] };
    },
    verifications: async (tenantId, filter) => {
      calls.push({ verifications: tenantId, ...filter });
      return { ok: true, rounds: [] };
    },
  };
  return new AgentBridgeService({
    store,
    extractor: fixtureExtractor,
    posting: recordingPostingPort(),
    assets: wired ? assets : undefined,
    policyFor: async () => defaultPolicy(),
  });
}

async function call(service: AgentBridgeService, a: Actor, name: string, args: Record<string, unknown> = {}) {
  return handleMcpJsonRpc({ body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, service, actor: a });
}
const structured = (r: Awaited<ReturnType<typeof call>>) => (r.result as { structuredContent?: Record<string, unknown> } | undefined)?.structuredContent;

describe('AgentBridge fixed asset tool', () => {
  it('is a read tool of every reading assistant, and no tool adds, depreciates or disposes of assets', () => {
    expect(TOOL_NAMES).toContain('list_assets');
    expect(toolsForActor(actor(['read']))).toContain('list_assets');
    expect(TOOL_NAMES.filter((n) => /asset|depreciat|dispos|verif/i.test(n))).toEqual(['list_assets', 'list_asset_verifications']);
    expect(toolsForActor(actor(['read']))).toContain('list_asset_verifications');
  });

  it('reads verification rounds of the caller’s company only; nothing counts, decides or closes', async () => {
    const calls: unknown[] = [];
    const r = await call(await svc(true, calls), actor(['read']), 'list_asset_verifications', { status: 'closed' });
    expect(structured(r)?.ok).toBe(true);
    expect(calls).toEqual([{ verifications: 't1', status: 'closed' }]);
    const bad = await call(await svc(true), actor(['read']), 'list_asset_verifications', { status: 'approved' });
    expect(structured(bad)?.code ?? bad.error?.message).toMatch(/INVALID_ARGUMENT|status/i);
    expect(TOOL_NAMES.filter((n) => /count|close_round|decide|verify_asset/i.test(n) && /asset|round/i.test(n))).toEqual([]);
  });

  it('reads the caller’s company only, by status', async () => {
    const calls: unknown[] = [];
    const r = await call(await svc(true, calls), actor(['read']), 'list_assets', { status: 'active' });
    expect(structured(r)?.ok).toBe(true);
    expect(calls).toEqual([{ tenantId: 't1', status: 'active' }]);
  });

  it('refuses another status', async () => {
    const r = await call(await svc(true), actor(['read']), 'list_assets', { status: 'sold' });
    expect(structured(r)?.code ?? r.error?.message).toMatch(/INVALID_ARGUMENT|status/i);
  });

  it('refuses when assistants are off or the register is not wired', async () => {
    const off = await call(await svc(false), actor(['read']), 'list_assets');
    expect(structured(off)?.code ?? off.error?.message).toMatch(/FEATURE_DISABLED|off/);
    const unwired = await call(await svc(true, [], false), actor(['read']), 'list_assets');
    expect(structured(unwired)?.code).toBe('FEATURE_DISABLED');
  });
});
