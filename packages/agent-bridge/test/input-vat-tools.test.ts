import { describe, expect, it } from 'vitest';
import { defaultPolicy, type Actor } from '../src/contracts';
import { MemoryStore } from '../src/store';
import { AgentBridgeService, TOOL_NAMES, recordingPostingPort, toolsForActor, type InputVatPort } from '../src/service';
import { fixtureExtractor } from '../src/extraction';
import { handleMcpJsonRpc } from '../src/mcp';

/** Input VAT apportionment for assistants (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md section 9): read only. */

function actor(capabilities: Actor['capabilities']): Actor {
  return { userId: 'u1', tenantId: 't1', connectionId: 'conn-1', clientId: 'bookone-claude', capabilities };
}

async function svc(enabled = true, calls: unknown[] = [], wired = true) {
  const store = new MemoryStore();
  await store.setFlags('t1', { enabled, draftOnly: true, postingDisabled: true });
  const inputVat: InputVatPort = {
    list: async (tenantId, filter) => {
      calls.push({ tenantId, ...filter });
      return { ok: true, months: [], documents: [] };
    },
  };
  return new AgentBridgeService({
    store,
    extractor: fixtureExtractor,
    posting: recordingPostingPort(),
    inputVat: wired ? inputVat : undefined,
    policyFor: async () => defaultPolicy(),
  });
}

async function call(service: AgentBridgeService, a: Actor, name: string, args: Record<string, unknown> = {}) {
  return handleMcpJsonRpc({ body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, service, actor: a });
}
const structured = (r: Awaited<ReturnType<typeof call>>) => (r.result as { structuredContent?: Record<string, unknown> } | undefined)?.structuredContent;

describe('AgentBridge input VAT tool', () => {
  it('is a read tool of every reading assistant, and no tool posts an adjustment or changes the ratio', () => {
    expect(TOOL_NAMES.filter((n) => /input_vat|apportion|true_up/i.test(n))).toEqual(['list_input_vat']);
    expect(toolsForActor(actor(['read']))).toEqual(expect.arrayContaining(['list_input_vat']));
  });

  it("reads the caller's company only, for one month", async () => {
    const calls: unknown[] = [];
    const service = await svc(true, calls);
    expect(structured(await call(service, actor(['read']), 'list_input_vat', { month: '2026-04' }))?.ok).toBe(true);
    expect(calls).toEqual([{ tenantId: 't1', month: '2026-04' }]);
  });

  it('refuses a bad month, assistants off, or no wiring', async () => {
    const bad = await call(await svc(true), actor(['read']), 'list_input_vat', { month: '2026-13' });
    expect(structured(bad)?.code ?? bad.error?.message).toMatch(/INVALID_ARGUMENT|month/i);
    const off = await call(await svc(false), actor(['read']), 'list_input_vat');
    expect(structured(off)?.code ?? off.error?.message).toMatch(/FEATURE_DISABLED|off/);
    const unwired = await call(await svc(true, [], false), actor(['read']), 'list_input_vat');
    expect(structured(unwired)?.code).toBe('FEATURE_DISABLED');
  });
});
