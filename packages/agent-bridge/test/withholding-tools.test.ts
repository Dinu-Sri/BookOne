import { describe, expect, it } from 'vitest';
import { defaultPolicy, type Actor } from '../src/contracts';
import { MemoryStore } from '../src/store';
import { AgentBridgeService, TOOL_NAMES, recordingPostingPort, toolsForActor, type WithholdingPort } from '../src/service';
import { fixtureExtractor } from '../src/extraction';
import { handleMcpJsonRpc } from '../src/mcp';

/** Withholding tax for assistants (docs/WITHHOLDING_TAX_DESIGN.md section 8): read only; nothing keeps tax or pays the IRD. */

function actor(capabilities: Actor['capabilities']): Actor {
  return { userId: 'u1', tenantId: 't1', connectionId: 'conn-1', clientId: 'bookone-claude', capabilities };
}

async function svc(enabled = true, calls: unknown[] = [], wired = true) {
  const store = new MemoryStore();
  await store.setFlags('t1', { enabled, draftOnly: true, postingDisabled: true });
  const withholding: WithholdingPort = {
    list: async (tenantId, filter) => {
      calls.push({ tenantId, ...filter });
      return { ok: true, months: [], items: [] };
    },
  };
  return new AgentBridgeService({
    store,
    extractor: fixtureExtractor,
    posting: recordingPostingPort(),
    withholding: wired ? withholding : undefined,
    policyFor: async () => defaultPolicy(),
  });
}

async function call(service: AgentBridgeService, a: Actor, name: string, args: Record<string, unknown> = {}) {
  return handleMcpJsonRpc({ body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, service, actor: a });
}
const structured = (r: Awaited<ReturnType<typeof call>>) => (r.result as { structuredContent?: Record<string, unknown> } | undefined)?.structuredContent;

describe('AgentBridge withholding tax tool', () => {
  it('is a read tool of every reading assistant, and no tool keeps tax or pays the IRD', () => {
    expect(TOOL_NAMES).toContain('list_withholding');
    expect(toolsForActor(actor(['read']))).toContain('list_withholding');
    expect(TOOL_NAMES.filter((n) => /withholding|wht|ird|remit/i.test(n))).toEqual(['list_withholding']);
  });

  it('reads the caller’s company only, for a month', async () => {
    const calls: unknown[] = [];
    const service = await svc(true, calls);
    const r = await call(service, actor(['read']), 'list_withholding', { month: '2026-05' });
    expect(structured(r)?.ok).toBe(true);
    expect(calls).toEqual([{ tenantId: 't1', month: '2026-05' }]);
  });

  it('refuses a month that is not YYYY-MM', async () => {
    const service = await svc(true);
    const r = await call(service, actor(['read']), 'list_withholding', { month: 'May' });
    expect(structured(r)?.code ?? r.error?.message).toMatch(/INVALID_ARGUMENT|month/i);
  });

  it('refuses when assistants are off or the register is not wired', async () => {
    const off = await call(await svc(false), actor(['read']), 'list_withholding');
    expect(structured(off)?.code ?? off.error?.message).toMatch(/FEATURE_DISABLED|off/);
    const unwired = await call(await svc(true, [], false), actor(['read']), 'list_withholding');
    expect(structured(unwired)?.code).toBe('FEATURE_DISABLED');
  });
});
