import { describe, expect, it } from 'vitest';
import { anthropicAdapter, ANTHROPIC_VERSION, strictSchema, toAnthropicMessages } from '../src/anthropic';
import { ProviderError } from '../src/errors';
import { openAiCompatibleAdapter, toOpenAiMessages } from '../src/openai-compatible';
import { readSse } from '../src/sse';
import type { ChatRequest, Message, ModelEvent } from '../src/types';
import { deepseek, fakeFetch, sonnet, sseResponse, stream } from './helpers';

const tools = [
  {
    name: 'trial_balance',
    description: 'Trial balance as of a date',
    inputSchema: { type: 'object' as const, properties: { as_of: { type: 'string' as const } }, required: ['as_of'], additionalProperties: false },
  },
];
const request = (messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'Profit in November?' }] }]): ChatRequest => ({
  system: 'You are BookOne.',
  messages,
  tools,
});

async function collect(gen: AsyncGenerator<ModelEvent>): Promise<ModelEvent[]> {
  const out: ModelEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

describe('server-sent events', () => {
  it('reads events split across chunks, CRLF, multi-line data, comments and no final blank line', async () => {
    const text = ': hello\r\nevent: a\r\ndata: one\r\ndata: two\r\n\r\ndata: {"x":1}\n\nevent: b\ndata: last';
    for (const size of [1, 3, 1000]) {
      const events = [];
      for await (const e of readSse(sseResponse(text, size).body!)) events.push(e);
      expect(events).toEqual([
        { event: 'a', data: 'one\ntwo' },
        { event: 'message', data: '{"x":1}' },
        { event: 'b', data: 'last' },
      ]);
    }
  });
});

describe('Anthropic adapter', () => {
  it('sends the 2026-10-21 Messages request: strict tools, cache breakpoints, refusal fallback, no sampling settings', async () => {
    const { fetch, calls } = fakeFetch([() => sseResponse(stream('anthropic-tool-use.sse'))]);
    await collect(anthropicAdapter.chat(sonnet, request(), fetch));
    const c = calls[0]!;
    expect(c.url).toBe('https://api.anthropic.com/v1/messages');
    expect(c.headers['anthropic-version']).toBe(ANTHROPIC_VERSION);
    expect(c.headers['x-api-key']).toBe('test-key-not-real');
    expect(c.headers['anthropic-beta']).toBe('server-side-fallback-2026-07-01');
    expect(c.body).toMatchObject({
      model: 'claude-sonnet-5-5',
      stream: true,
      fallbacks: 'default',
      cache_control: { type: 'ephemeral' },
      system: [{ type: 'text', text: 'You are BookOne.', cache_control: { type: 'ephemeral' } }],
      tools: [{ name: 'trial_balance', strict: true, input_schema: tools[0]!.inputSchema }],
    });
    for (const banned of ['temperature', 'top_p', 'top_k', 'tool_choice', 'thinking']) expect(c.body).not.toHaveProperty(banned);
  });

  it('sends strict tool schemas without the keywords Anthropic rejects, and keeps the bounds in the description', () => {
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['page', 'minimum', 'code', 'tags'],
      properties: {
        page: { type: 'integer', minimum: 1, maximum: 200, description: 'Page number, 1 first.' },
        // A property may be called like a keyword: its name is kept.
        minimum: { type: 'number', minimum: 0 },
        code: { type: 'string', minLength: 1, maxLength: 20, pattern: '^[0-9]+$', enum: ['1000', '2000'] },
        tags: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 5, uniqueItems: true },
      },
    };
    expect(strictSchema(schema)).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['page', 'minimum', 'code', 'tags'],
      properties: {
        page: { type: 'integer', description: 'Page number, 1 first. From 1 to 200.' },
        minimum: { type: 'number', description: 'At least 0.' },
        code: { type: 'string', enum: ['1000', '2000'] },
        tags: { type: 'array', items: { type: 'string' } },
      },
    });
    // The original schema is not changed: our own validation still checks the bounds.
    expect(schema.properties.page.minimum).toBe(1);
  });

  it('streams text, then the whole message in order with thinking kept exactly and the tool input parsed', async () => {
    const { fetch } = fakeFetch([() => sseResponse(stream('anthropic-tool-use.sse'))]);
    const events = await collect(anthropicAdapter.chat(sonnet, request(), fetch));
    expect(events.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text).join('')).toBe('Let me check the trial balance.');
    const message = events.find((e) => e.type === 'message') as Extract<ModelEvent, { type: 'message' }>;
    expect(message.content).toEqual([
      { type: 'reasoning', provider: 'anthropic', model: 'claude-sonnet-5-5', data: { type: 'thinking', thinking: '', signature: 'EqQBCkYIARgCKkBsig==' } },
      { type: 'text', text: 'Let me check the trial balance.' },
      { type: 'tool_call', id: 'toolu_01A', name: 'trial_balance', input: { as_of: '2026-11-30' } },
    ]);
    expect(events.find((e) => e.type === 'usage')).toEqual({
      type: 'usage',
      usage: { inputTokens: 1200, outputTokens: 89, cacheReadTokens: 0, cacheWriteTokens: 3000 },
    });
    expect(events.at(-1)).toEqual({ type: 'stop', reason: 'tool_use', detail: undefined, servedBy: 'claude-sonnet-5-5' });
  });

  it('after a fallback mid-answer, drops thinking and tool calls before the boundary and bills every attempt', async () => {
    const { fetch } = fakeFetch([() => sseResponse(stream('anthropic-fallback.sse'), 11)]);
    const events = await collect(anthropicAdapter.chat(sonnet, request(), fetch));
    const message = events.find((e) => e.type === 'message') as Extract<ModelEvent, { type: 'message' }>;
    expect(message.content.map((b) => (b.type === 'reasoning' ? `reasoning:${(b.data as { type: string }).type}` : b.type))).toEqual([
      'text',
      'reasoning:fallback',
      'text',
    ]);
    expect(events.find((e) => e.type === 'usage')).toMatchObject({ usage: { inputTokens: 1020, outputTokens: 27 } });
    expect(events.at(-1)).toMatchObject({ reason: 'end', servedBy: 'claude-sonnet-5' });
  });

  it('sends history back: tool results first, Anthropic blocks unchanged, other providers reasoning left out', () => {
    const thinking = { type: 'thinking', thinking: '', signature: 'sig' };
    const out = toAnthropicMessages([
      { role: 'user', content: [{ type: 'text', text: 'Q' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', provider: 'anthropic', model: 'claude-sonnet-5-5', data: thinking },
          { type: 'reasoning', provider: 'deepseek', model: 'deepseek-chat', data: { reasoning_content: 'x' } },
          { type: 'text', text: '' },
          { type: 'tool_call', id: 't1', name: 'trial_balance', input: { as_of: '2026-11-30' } },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', id: 't1', content: 'TB rows', isError: true }] },
      { role: 'user', content: [{ type: 'text', text: 'And October?' }] },
    ]);
    expect(out).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Q' }] },
      { role: 'assistant', content: [thinking, { type: 'tool_use', id: 't1', name: 'trial_balance', input: { as_of: '2026-11-30' } }] },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: 'TB rows', is_error: true },
          { type: 'text', text: 'And October?' },
        ],
      },
    ]);
    expect(out[1]!.content[0]).toBe(thinking);
  });

  it('turns HTTP failures and stream errors into provider errors the harness can act on', async () => {
    const cases: Array<[Response, string, boolean]> = [
      [new Response('{"error":{"type":"authentication_error","message":"invalid x-api-key"}}', { status: 401 }), 'auth', false],
      [new Response('{"error":{"message":"slow down"}}', { status: 429, headers: { 'retry-after': '2' } }), 'rate_limit', true],
      [new Response('{"error":{"message":"overloaded"}}', { status: 529 }), 'overloaded', true],
      [new Response('{"error":{"message":"bad"}}', { status: 400 }), 'bad_request', false],
      [sseResponse('event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n'), 'overloaded', true],
      [sseResponse('event: message_start\ndata: {"type":"message_start","message":{"usage":{}}}\n\n'), 'stream', false],
    ];
    for (const [res, kind, retryable] of cases) {
      const { fetch } = fakeFetch([() => res]);
      const err = await collect(anthropicAdapter.chat(sonnet, request(), fetch)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect((err as ProviderError).kind).toBe(kind);
      expect((err as ProviderError).retryable).toBe(retryable);
      expect((err as ProviderError).message).not.toContain('test-key-not-real');
    }
    const { fetch } = fakeFetch([() => new Response('{}', { status: 429, headers: { 'retry-after': '2' } })]);
    const err = (await collect(anthropicAdapter.chat(sonnet, request(), fetch)).catch((e: unknown) => e)) as ProviderError;
    expect(err.retryAfterMs).toBe(2000);
  });
});

describe('OpenAI-compatible adapter', () => {
  it('sends Chat Completions with a bearer key, strict function tools and usage in the stream', async () => {
    const { fetch, calls } = fakeFetch([() => sseResponse(stream('openai-tool-calls.sse'))]);
    await collect(openAiCompatibleAdapter.chat(deepseek, request(), fetch));
    const c = calls[0]!;
    expect(c.url).toBe('https://api.deepseek.com/chat/completions');
    expect(c.headers.authorization).toBe('Bearer test-key-not-real');
    expect(c.body).toMatchObject({
      model: 'deepseek-chat',
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 8000,
      messages: [
        { role: 'system', content: 'You are BookOne.' },
        { role: 'user', content: 'Profit in November?' },
      ],
      tools: [{ type: 'function', function: { name: 'trial_balance', strict: true, parameters: tools[0]!.inputSchema } }],
    });
    const { fetch: f2, calls: c2 } = fakeFetch([() => sseResponse(stream('openai-tool-calls.sse'))]);
    await collect(openAiCompatibleAdapter.chat({ ...deepseek, provider: 'openai', options: { max_tokens_param: 'max_completion_tokens' } }, request(), f2));
    expect(c2[0]!.body).toHaveProperty('max_completion_tokens', 8000);
    expect(c2[0]!.body).not.toHaveProperty('max_tokens');
  });

  it('joins tool calls streamed in pieces by index, and splits cached tokens out of the prompt', async () => {
    const { fetch } = fakeFetch([() => sseResponse(stream('openai-tool-calls.sse'), 5)]);
    const events = await collect(openAiCompatibleAdapter.chat(deepseek, request(), fetch));
    expect(events.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text).join('')).toBe('Checking now.');
    const message = events.find((e) => e.type === 'message') as Extract<ModelEvent, { type: 'message' }>;
    expect(message.content).toEqual([
      { type: 'reasoning', provider: 'deepseek', model: 'deepseek-chat', data: { reasoning_content: 'Need the TB.' } },
      { type: 'text', text: 'Checking now.' },
      { type: 'tool_call', id: 'call_a', name: 'trial_balance', input: { as_of: '2026-11-30' } },
      { type: 'tool_call', id: 'call_b', name: 'account_balance', input: { code: '1000' } },
    ]);
    expect(events.find((e) => e.type === 'usage')).toEqual({
      type: 'usage',
      usage: { inputTokens: 300, outputTokens: 40, cacheReadTokens: 600, cacheWriteTokens: 0 },
    });
    expect(events.at(-1)).toMatchObject({ type: 'stop', reason: 'tool_use' });
  });

  it('sends tool results as tool messages; reasoning only when the model asks for it, and only in the current turn', () => {
    const history: Message[] = [
      { role: 'user', content: [{ type: 'text', text: 'Q1' }] },
      { role: 'assistant', content: [{ type: 'reasoning', provider: 'deepseek', model: 'deepseek-chat', data: { reasoning_content: 'old' } }, { type: 'text', text: 'A1' }] },
      { role: 'user', content: [{ type: 'text', text: 'Q2' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', provider: 'deepseek', model: 'deepseek-chat', data: { reasoning_content: 'now' } },
          { type: 'tool_call', id: 'c1', name: 'trial_balance', input: { as_of: '2026-11-30' } },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', id: 'c1', content: 'rows' }] },
    ];
    const never = toOpenAiMessages(deepseek, 'S', history);
    expect(never.some((m) => 'reasoning_content' in m)).toBe(false);
    expect(never.at(-1)).toEqual({ role: 'tool', tool_call_id: 'c1', content: 'rows' });
    expect(never[4]).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'trial_balance', arguments: '{"as_of":"2026-11-30"}' } }],
    });
    const replay = toOpenAiMessages({ ...deepseek, options: { replay_reasoning: 'current_turn' } }, 'S', history);
    expect(replay.filter((m) => 'reasoning_content' in m).map((m) => (m as { reasoning_content: string }).reasoning_content)).toEqual(['now']);
  });
});
