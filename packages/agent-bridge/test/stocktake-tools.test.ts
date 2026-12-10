import { describe, expect, it } from 'vitest';
import { defaultPolicy, type Actor } from '../src/contracts';
import { MemoryStore } from '../src/store';
import { AgentBridgeService, STOCKTAKE_READ_TOOL_NAMES, TOOL_NAMES, recordingPostingPort, toolsForActor, type StocktakePort } from '../src/service';
import { fixtureExtractor } from '../src/extraction';
import { handleMcpJsonRpc } from '../src/mcp';
import { parseRequestedScopes } from '../src/oauth';
import { parseScopes } from '../src/authz';
import { scopePlainLabel } from '../src/connection-prompts';

/**
 * Stocktakes for assistants (docs/STOCKTAKE_DESIGN.md section 14): read the list, one count's summary and its exceptions,
 * behind the opt-in stocktake_read ability. Assistants never start, count, approve, post or undo.
 */

function actor(capabilities: Actor['capabilities'], clientId = 'bookone-claude'): Actor {
  return { userId: 'u1', tenantId: 't1', connectionId: 'conn-1', clientId, capabilities };
}

function port(calls: Array<{ method: string; input: unknown }>): StocktakePort {
  return {
    list: async (tenantId, filter) => {
      calls.push({ method: 'list', input: { tenantId, ...filter } });
      return { ok: true, items: [] };
    },
    summary: async (tenantId, stocktakeId) => {
      calls.push({ method: 'summary', input: { tenantId, stocktakeId } });
      return { ok: true };
    },
    exceptions: async (tenantId, stocktakeId) => {
      calls.push({ method: 'exceptions', input: { tenantId, stocktakeId } });
      return { ok: true, items: [] };
    },
  };
}

async function svc(enabled = true, calls: Array<{ method: string; input: unknown }> = []) {
  const store = new MemoryStore();
  await store.setFlags('t1', { enabled, draftOnly: true, postingDisabled: true });
  return new AgentBridgeService({
    store,
    extractor: fixtureExtractor,
    posting: recordingPostingPort(),
    stocktakes: port(calls),
    policyFor: async () => defaultPolicy(),
  });
}

async function call(service: AgentBridgeService, a: Actor, name: string, args: Record<string, unknown> = {}) {
  return handleMcpJsonRpc({ body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, service, actor: a });
}
const structured = (r: Awaited<ReturnType<typeof call>>) => (r.result as { structuredContent?: Record<string, unknown> } | undefined)?.structuredContent;

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('AgentBridge stocktake tools', () => {
  it('are listed only with the stocktake ability, and none starts, counts, approves, posts or undoes', () => {
    expect(toolsForActor(actor(['read', 'upload', 'draft']))).toEqual([...TOOL_NAMES]);
    expect(toolsForActor(actor(['read', 'stocktake_read']))).toEqual(expect.arrayContaining([...STOCKTAKE_READ_TOOL_NAMES]));
    expect([...STOCKTAKE_READ_TOOL_NAMES]).toEqual(['list_stocktakes', 'get_stocktake_summary', 'list_stocktake_exceptions']);
    for (const name of STOCKTAKE_READ_TOOL_NAMES) expect(name).not.toMatch(/start|count_|save|approve|post|undo|cancel|close|delete/);
  });

  it('refuses without the ability and when assistants are off for the company', async () => {
    const service = await svc(true);
    expect((await call(service, actor(['read']), 'list_stocktakes')).error?.code).toBe(-32001);
    const off = await svc(false);
    const r = await call(off, actor(['read', 'stocktake_read']), 'list_stocktakes');
    expect(structured(r)?.code ?? r.error?.message).toMatch(/FEATURE_DISABLED|off/);
  });

  it('reads for the caller’s company only', async () => {
    const calls: Array<{ method: string; input: unknown }> = [];
    const service = await svc(true, calls);
    const a = actor(['read', 'stocktake_read']);
    await call(service, a, 'list_stocktakes', { state: 'awaiting_posting' });
    await call(service, a, 'get_stocktake_summary', { stocktakeId: ID });
    await call(service, a, 'list_stocktake_exceptions', { stocktakeId: ID });
    expect(calls).toEqual([
      { method: 'list', input: { tenantId: 't1', state: 'awaiting_posting' } },
      { method: 'summary', input: { tenantId: 't1', stocktakeId: ID } },
      { method: 'exceptions', input: { tenantId: 't1', stocktakeId: ID } },
    ]);
  });

  it('validates arguments strictly', async () => {
    const service = await svc(true);
    const a = actor(['read', 'stocktake_read']);
    expect(structured(await call(service, a, 'list_stocktakes', { state: 'deleted' }))?.code).toBe('INVALID_ARGUMENT');
    expect(structured(await call(service, a, 'get_stocktake_summary', { stocktakeId: 'STK-1' }))?.code).toBe('INVALID_ARGUMENT');
    expect(structured(await call(service, a, 'list_stocktake_exceptions', {}))?.code).toBe('INVALID_ARGUMENT');
    expect(structured(await call(service, a, 'get_stocktake_summary', { stocktakeId: ID, qtyGood: '5' }))?.code).toBe('INVALID_ARGUMENT');
  });

  it('maps the job key and requested scope to the ability, with a plain label', () => {
    expect(parseScopes(['agent_bridge.stocktake_read'])).toEqual(['stocktake_read']);
    expect(parseRequestedScopes('read stocktake_read')).toEqual(expect.arrayContaining(['stocktake_read']));
    expect(scopePlainLabel('stocktake_read')).toBe('Read stocktakes and their differences');
  });
});
