import { describe, expect, it } from 'vitest';
import { defaultPolicy, type Actor } from '../src/contracts';
import { MemoryStore } from '../src/store';
import {
  AgentBridgeService,
  CHEQUE_READ_TOOL_NAMES,
  CHEQUE_WRITE_TOOL_NAMES,
  TOOL_NAMES,
  recordingPostingPort,
  toolsForActor,
  type ChequePort,
} from '../src/service';
import { fixtureExtractor } from '../src/extraction';
import { handleMcpJsonRpc } from '../src/mcp';
import { parseRequestedScopes } from '../src/oauth';
import { parseScopes } from '../src/authz';
import { scopePlainLabel } from '../src/connection-prompts';

/** Cheque management for assistants (docs/CHEQUE_MANAGEMENT_DESIGN.md): read the register, write a received cheque; nothing posts. */

function actor(capabilities: Actor['capabilities'], clientId = 'bookone-claude'): Actor {
  return { userId: 'u1', tenantId: 't1', connectionId: 'conn-1', clientId, capabilities };
}

function port(calls: Array<{ method: string; input: unknown }>): ChequePort {
  return {
    list: async (tenantId, filter) => {
      calls.push({ method: 'list', input: { tenantId, ...filter } });
      return { ok: true, items: [] };
    },
    summary: async (tenantId) => {
      calls.push({ method: 'summary', input: { tenantId } });
      return { ok: true };
    },
    recordReceived: async (input) => {
      calls.push({ method: 'recordReceived', input });
      return { ok: true, chequeId: 'c1' };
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
    cheques: port(calls),
    policyFor: async () => defaultPolicy(),
  });
}

async function call(service: AgentBridgeService, a: Actor, name: string, args: Record<string, unknown> = {}) {
  return handleMcpJsonRpc({ body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, service, actor: a });
}
const structured = (r: Awaited<ReturnType<typeof call>>) => (r.result as { structuredContent?: Record<string, unknown> } | undefined)?.structuredContent;

const CHEQUE = { customerPartyId: 'p1', chequeNumber: '456789', bankName: "People's Bank", chequeDate: '2026-05-10', receivedOn: '2026-04-20', amountMinor: 86_494_000 };

describe('AgentBridge cheque tools', () => {
  it('are listed only with the cheque abilities, and none deposits, returns, cancels or posts', () => {
    expect(toolsForActor(actor(['read', 'upload', 'draft']))).toEqual([...TOOL_NAMES]);
    const reader = toolsForActor(actor(['read', 'cheque_read']));
    expect(reader).toEqual(expect.arrayContaining([...CHEQUE_READ_TOOL_NAMES]));
    expect(reader).not.toContain('record_received_cheque');
    const writer = toolsForActor(actor(['read', 'cheque_read', 'cheque_write']));
    expect(writer).toEqual(expect.arrayContaining([...CHEQUE_WRITE_TOOL_NAMES]));
    for (const name of [...CHEQUE_READ_TOOL_NAMES, ...CHEQUE_WRITE_TOOL_NAMES]) expect(name).not.toMatch(/deposit|dishonour|return|cancel|post|delete/);
  });

  it('refuses without the ability and when assistants are off for the company', async () => {
    const service = await svc(true);
    expect((await call(service, actor(['read']), 'list_cheques')).error?.code).toBe(-32001);
    const off = await svc(false);
    const r = await call(off, actor(['read', 'cheque_read']), 'list_cheques');
    expect(structured(r)?.code ?? r.error?.message).toMatch(/FEATURE_DISABLED|off/);
  });

  it('reads the register for the caller’s company only', async () => {
    const calls: Array<{ method: string; input: unknown }> = [];
    const service = await svc(true, calls);
    await call(service, actor(['read', 'cheque_read']), 'list_cheques', { status: 'due', dueWithinDays: 7 });
    await call(service, actor(['read', 'cheque_read']), 'get_cheque_summary');
    expect(calls).toEqual([
      { method: 'list', input: { tenantId: 't1', status: 'due', dueWithinDays: 7 } },
      { method: 'summary', input: { tenantId: 't1' } },
    ]);
  });

  it('writes a received cheque with the assistant name and the amount in cents, nothing more', async () => {
    const calls: Array<{ method: string; input: unknown }> = [];
    const service = await svc(true, calls);
    const r = await call(service, actor(['read', 'cheque_read', 'cheque_write']), 'record_received_cheque', CHEQUE);
    expect(structured(r)).toMatchObject({ ok: true, chequeId: 'c1' });
    expect(calls[0]).toEqual({
      method: 'recordReceived',
      input: {
        tenantId: 't1', userId: 'u1', agentLabel: 'Claude', partyId: 'p1', chequeNumber: '456789', bankName: "People's Bank",
        chequeDate: '2026-05-10', receivedOn: '2026-04-20', amount: 864_940, branch: undefined, forDocumentId: undefined, note: undefined,
      },
    });
  });

  it('validates arguments strictly (no status, no deposit fields, money in minor units)', async () => {
    const service = await svc(true);
    const writer = actor(['read', 'cheque_read', 'cheque_write']);
    expect(structured(await call(service, writer, 'record_received_cheque', { ...CHEQUE, status: 'deposited' }))?.code).toBe('INVALID_ARGUMENT');
    expect(structured(await call(service, writer, 'record_received_cheque', { ...CHEQUE, amountMinor: 10.5 }))?.code).toBe('INVALID_ARGUMENT');
    expect(structured(await call(service, writer, 'list_cheques', { status: 'bounced' }))?.code).toBe('INVALID_ARGUMENT');
  });

  it('maps job keys and requested scopes to the cheque abilities', () => {
    expect(parseScopes(['agent_bridge.cheque_write'])).toEqual(expect.arrayContaining(['cheque_read', 'cheque_write']));
    expect(parseScopes(['agent_bridge.cheque_read'])).toEqual(['cheque_read']);
    expect(parseRequestedScopes('read cheque_write')).toEqual(expect.arrayContaining(['cheque_read', 'cheque_write']));
    expect(scopePlainLabel('cheque_read')).toBe('Read the cheque register');
    expect(scopePlainLabel('cheque_write')).toBe('Write received cheques in the register');
  });
});
