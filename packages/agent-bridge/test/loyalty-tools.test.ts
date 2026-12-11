import { describe, expect, it } from 'vitest';
import { defaultPolicy, type Actor } from '../src/contracts';
import { MemoryStore } from '../src/store';
import { AgentBridgeService, TOOL_NAMES, recordingPostingPort, toolsForActor, type LoyaltyPort } from '../src/service';
import { fixtureExtractor } from '../src/extraction';
import { handleMcpJsonRpc } from '../src/mcp';

/** Loyalty points for assistants (docs/LOYALTY_POINTS_DESIGN.md section 9): read only; nothing earns, spends, expires or corrects points. */

function actor(capabilities: Actor['capabilities']): Actor {
  return { userId: 'u1', tenantId: 't1', connectionId: 'conn-1', clientId: 'bookone-claude', capabilities };
}

async function svc(enabled = true, calls: unknown[] = [], wired = true) {
  const store = new MemoryStore();
  await store.setFlags('t1', { enabled, draftOnly: true, postingDisabled: true });
  const loyalty: LoyaltyPort = {
    customers: async (tenantId, filter) => {
      calls.push({ tenantId, ...filter });
      return { ok: true, items: [] };
    },
    liability: async (tenantId) => {
      calls.push({ liability: tenantId });
      return { ok: true, months: [] };
    },
  };
  return new AgentBridgeService({
    store,
    extractor: fixtureExtractor,
    posting: recordingPostingPort(),
    loyalty: wired ? loyalty : undefined,
    policyFor: async () => defaultPolicy(),
  });
}

async function call(service: AgentBridgeService, a: Actor, name: string, args: Record<string, unknown> = {}) {
  return handleMcpJsonRpc({ body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, service, actor: a });
}
const structured = (r: Awaited<ReturnType<typeof call>>) => (r.result as { structuredContent?: Record<string, unknown> } | undefined)?.structuredContent;

describe('AgentBridge loyalty tools', () => {
  it('are read tools of every reading assistant, and no tool earns, spends, expires or adjusts points', () => {
    expect(TOOL_NAMES.filter((n) => /loyal|points/i.test(n))).toEqual(['list_loyalty_points', 'loyalty_liability']);
    expect(toolsForActor(actor(['read']))).toEqual(expect.arrayContaining(['list_loyalty_points', 'loyalty_liability']));
    expect(TOOL_NAMES.filter((n) => /redeem|expire|adjust_points|issue_points/i.test(n))).toEqual([]);
  });

  it('reads the caller’s company only, with its filters', async () => {
    const calls: unknown[] = [];
    const service = await svc(true, calls);
    expect(structured(await call(service, actor(['read']), 'list_loyalty_points', { customer: 'Perera', expiringWithinDays: 30 }))?.ok).toBe(true);
    expect(structured(await call(service, actor(['read']), 'loyalty_liability'))?.ok).toBe(true);
    expect(calls).toEqual([{ tenantId: 't1', customer: 'Perera', expiringWithinDays: 30 }, { liability: 't1' }]);
  });

  it('refuses a day count out of range', async () => {
    const r = await call(await svc(true), actor(['read']), 'list_loyalty_points', { expiringWithinDays: 400 });
    expect(structured(r)?.code ?? r.error?.message).toMatch(/INVALID_ARGUMENT|expiringWithinDays/i);
  });

  it('refuses when assistants are off or loyalty is not wired', async () => {
    const off = await call(await svc(false), actor(['read']), 'loyalty_liability');
    expect(structured(off)?.code ?? off.error?.message).toMatch(/FEATURE_DISABLED|off/);
    const unwired = await call(await svc(true, [], false), actor(['read']), 'list_loyalty_points');
    expect(structured(unwired)?.code).toBe('FEATURE_DISABLED');
  });
});
