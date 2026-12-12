/**
 * Anthropic adapter: the Messages API over fetch and server-sent events (docs/AI_AGENTS_DESIGN.md section 8.4).
 * API version 2026-10-21: no temperature, top_p or top_k; thinking is adaptive by default on the current models and is left
 * to the model; forced tool_choice is a 400 on Opus 5.5 and Sonnet 5.5, so tools are auto with strict schemas.
 */
import { errorFromResponse, networkError, ProviderError } from './errors';
import { readSse } from './sse';
import type { Block, ChatRequest, FetchLike, Message, ModelAdapter, ModelEvent, ModelSpec, StopReason, Usage } from './types';

export const ANTHROPIC_VERSION = '2026-10-21';
export const ANTHROPIC_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

type AnthropicBlock = Record<string, unknown> & { type: string };

/** Neutral history → Anthropic messages. Tool results lead their user message; Anthropic blocks go back exactly as received. */
export function toAnthropicMessages(messages: Message[]): Array<{ role: 'user' | 'assistant'; content: AnthropicBlock[] }> {
  const out: Array<{ role: 'user' | 'assistant'; content: AnthropicBlock[] }> = [];
  for (const m of messages) {
    const results: AnthropicBlock[] = [];
    const rest: AnthropicBlock[] = [];
    for (const b of m.content) {
      if (b.type === 'tool_result') {
        results.push({ type: 'tool_result', tool_use_id: b.id, content: b.content || '(empty)', ...(b.isError ? { is_error: true } : {}) });
      } else if (b.type === 'text') {
        if (b.text.length > 0) rest.push({ type: 'text', text: b.text });
      } else if (b.type === 'tool_call') {
        rest.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input ?? {} });
      } else if (b.type === 'reasoning' && b.provider === 'anthropic') {
        rest.push(b.data as AnthropicBlock);
      }
    }
    const content = [...results, ...rest];
    if (content.length === 0) continue;
    const prev = out[out.length - 1];
    // Two user messages in a row (a tool result, then the person's next question) become one, as the API expects.
    if (prev && prev.role === m.role && m.role === 'user') prev.content.push(...content);
    else out.push({ role: m.role, content });
  }
  return out;
}

/**
 * Keywords Anthropic's strict tool schemas reject with a 400 (structured outputs: no numeric, string-length or pattern
 * constraints, no complex array constraints). They are removed from what is sent; `validateInput` still checks every one of
 * them against the full schema before a tool runs, and numeric bounds are added to the field's description so the model
 * still knows them.
 */
const STRICT_UNSUPPORTED = new Set([
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
]);

export function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(src)) {
    if (STRICT_UNSUPPORTED.has(key)) continue;
    if (key === 'minItems' && typeof value === 'number' && value > 1) continue;
    if ((key === 'properties' || key === '$defs' || key === 'definitions') && value && typeof value === 'object' && !Array.isArray(value)) {
      // Property names are data, not keywords: keep every name, clean each property's own schema.
      out[key] = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([name, sub]) => [name, strictSchema(sub)]));
    } else if (key === 'enum' || key === 'const' || key === 'required') {
      out[key] = value;
    } else {
      out[key] = strictSchema(value);
    }
  }
  const min = typeof src.minimum === 'number' ? src.minimum : null;
  const max = typeof src.maximum === 'number' ? src.maximum : null;
  if (min !== null || max !== null) {
    const bound = min !== null && max !== null ? `From ${min} to ${max}.` : min !== null ? `At least ${min}.` : `At most ${max}.`;
    out.description = typeof out.description === 'string' && out.description ? `${out.description} ${bound}` : bound;
  }
  return out;
}

export function anthropicBody(spec: ModelSpec, request: ChatRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: spec.modelId,
    max_tokens: Math.min(request.maxTokens ?? spec.maxOutputTokens, spec.maxOutputTokens),
    stream: true,
    // Tools, then system, render first: one breakpoint on the system block caches both; the top-level one caches the
    // conversation so far for the next step of the loop.
    system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
    messages: toAnthropicMessages(request.messages),
    cache_control: { type: 'ephemeral' },
  };
  if (request.tools.length > 0) {
    body.tools = request.tools.map((t) => ({ name: t.name, description: t.description, input_schema: strictSchema(t.inputSchema), strict: true }));
  }
  if (spec.options.effort) body.output_config = { effort: spec.options.effort };
  if (spec.options.refusal_fallback === 'default') body.fallbacks = 'default';
  return body;
}

function stopReason(raw: unknown): StopReason {
  switch (raw) {
    case 'end_turn':
    case 'stop_sequence':
      return 'end';
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'max_tokens';
    case 'refusal':
      return 'refusal';
    case 'pause_turn':
      return 'pause';
    default:
      return 'other';
  }
}

type RawUsage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  iterations?: RawUsage[];
};

function readUsage(u: RawUsage | undefined): Usage | null {
  if (!u) return null;
  // With a server-side fallback, iterations has every attempt; the top level covers only the one that answered.
  const parts = Array.isArray(u.iterations) && u.iterations.length > 0 ? u.iterations : [u];
  const sum = (k: keyof RawUsage) => parts.reduce((s, p) => s + (typeof p[k] === 'number' ? (p[k] as number) : 0), 0);
  return {
    inputTokens: sum('input_tokens'),
    outputTokens: sum('output_tokens'),
    cacheReadTokens: sum('cache_read_input_tokens'),
    cacheWriteTokens: sum('cache_creation_input_tokens'),
  };
}

function streamError(data: { error?: { type?: string; message?: string } }): ProviderError {
  const type = data.error?.type ?? 'error';
  const kind = type === 'overloaded_error' ? 'overloaded' : type === 'rate_limit_error' ? 'rate_limit' : 'stream';
  return new ProviderError('anthropic', kind, `anthropic stream: ${type}${data.error?.message ? `: ${data.error.message.slice(0, 300)}` : ''}`);
}

/**
 * Anthropic blocks → neutral blocks. After a server-side fallback mid-answer, thinking and tool-use blocks before the last
 * fallback block are never sent back, so they are left out here and their tools never run; the fallback block keeps its place.
 */
export function fromAnthropicContent(blocks: AnthropicBlock[], model: string): Block[] {
  const lastFallback = blocks.map((b) => b.type).lastIndexOf('fallback');
  const out: Block[] = [];
  blocks.forEach((b, i) => {
    const beforeBoundary = i < lastFallback;
    if (b.type === 'text') {
      if (typeof b.text === 'string' && b.text.length > 0) out.push({ type: 'text', text: b.text });
    } else if (b.type === 'tool_use') {
      if (!beforeBoundary) out.push({ type: 'tool_call', id: String(b.id), name: String(b.name), input: b.input ?? {} });
    } else if (b.type === 'fallback') {
      out.push({ type: 'reasoning', provider: 'anthropic', model, data: b });
    } else if (!beforeBoundary) {
      // thinking, redacted_thinking and any block type we do not know: kept exactly, sent back unchanged.
      out.push({ type: 'reasoning', provider: 'anthropic', model, data: b });
    }
  });
  return out;
}

export const anthropicAdapter: ModelAdapter = {
  async *chat(spec: ModelSpec, request: ChatRequest, fetchImpl: FetchLike = fetch): AsyncGenerator<ModelEvent> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-api-key': spec.apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    };
    if (spec.options.refusal_fallback === 'default') headers['anthropic-beta'] = ANTHROPIC_FALLBACK_BETA;

    let res: Response;
    try {
      res = await fetchImpl(`${spec.baseUrl.replace(/\/$/, '')}/v1/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify(anthropicBody(spec, request)),
        signal: request.signal,
      });
    } catch (e) {
      if (request.signal?.aborted) throw e;
      throw networkError('anthropic', e);
    }
    if (!res.ok) throw await errorFromResponse('anthropic', res);
    if (!res.body) throw new ProviderError('anthropic', 'stream', 'anthropic: empty response');

    const blocks: AnthropicBlock[] = [];
    const partialJson = new Map<number, string>();
    let servedBy = spec.modelId;
    let usage: Usage | null = null;
    let reason: StopReason = 'other';
    let detail: string | undefined;
    let stopped = false;

    for await (const ev of readSse(res.body, request.signal)) {
      if (ev.event === 'ping') continue;
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        throw new ProviderError('anthropic', 'stream', `anthropic stream: unreadable ${ev.event} event`);
      }
      const type = (data.type as string | undefined) ?? ev.event;
      if (type === 'error') throw streamError(data as { error?: { type?: string; message?: string } });
      if (type === 'message_start') {
        const message = data.message as { model?: string; usage?: RawUsage } | undefined;
        if (message?.model) servedBy = message.model;
        usage = readUsage(message?.usage);
      } else if (type === 'content_block_start') {
        const index = data.index as number;
        const block = { ...(data.content_block as AnthropicBlock) };
        if (block.type === 'tool_use') {
          block.input = {};
          partialJson.set(index, '');
        }
        if (block.type === 'text' && typeof block.text === 'string' && block.text) yield { type: 'text', text: block.text };
        blocks[index] = block;
      } else if (type === 'content_block_delta') {
        const index = data.index as number;
        const delta = data.delta as { type: string; text?: string; partial_json?: string; thinking?: string; signature?: string };
        const block = blocks[index];
        if (!block) continue;
        if (delta.type === 'text_delta' && delta.text) {
          block.text = `${(block.text as string | undefined) ?? ''}${delta.text}`;
          yield { type: 'text', text: delta.text };
        } else if (delta.type === 'input_json_delta') {
          partialJson.set(index, `${partialJson.get(index) ?? ''}${delta.partial_json ?? ''}`);
        } else if (delta.type === 'thinking_delta') {
          block.thinking = `${(block.thinking as string | undefined) ?? ''}${delta.thinking ?? ''}`;
        } else if (delta.type === 'signature_delta') {
          block.signature = delta.signature;
        }
      } else if (type === 'content_block_stop') {
        const index = data.index as number;
        const block = blocks[index];
        if (block?.type === 'tool_use') {
          const raw = partialJson.get(index) ?? '';
          try {
            block.input = raw.trim() === '' ? {} : JSON.parse(raw);
          } catch {
            // Left empty: the harness checks every input against its tool's schema and answers with an error.
            block.input = {};
          }
        }
      } else if (type === 'message_delta') {
        const delta = data.delta as { stop_reason?: string; stop_details?: { category?: string | null } | null } | undefined;
        reason = stopReason(delta?.stop_reason);
        detail = delta?.stop_details?.category ?? undefined;
        const final = data.usage as RawUsage | undefined;
        if (final) {
          const next = readUsage(final);
          if (next) {
            // message_delta carries cumulative output tokens; input counts repeat message_start's unless iterations re-total them.
            usage = Array.isArray(final.iterations) && final.iterations.length > 0 ? next : { ...(usage ?? next), outputTokens: next.outputTokens };
          }
        }
      } else if (type === 'message_stop') {
        stopped = true;
      }
    }
    if (!stopped) throw new ProviderError('anthropic', 'stream', 'anthropic stream ended before the message finished');

    yield { type: 'message', content: fromAnthropicContent(blocks.filter(Boolean), servedBy) };
    if (usage) yield { type: 'usage', usage };
    yield { type: 'stop', reason, detail, servedBy };
  },
};
