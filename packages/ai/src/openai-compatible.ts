/**
 * OpenAI-compatible adapter: Chat Completions over fetch and server-sent events, for OpenAI, DeepSeek and OpenRouter
 * (docs/AI_AGENTS_DESIGN.md section 8.4). One base URL per provider; everything else is the same wire format.
 */
import { errorFromResponse, networkError, ProviderError } from './errors';
import { readSse } from './sse';
import type { Block, ChatRequest, FetchLike, Message, ModelAdapter, ModelEvent, ModelSpec, StopReason, Usage } from './types';

type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
      reasoning_content?: string;
    }
  | { role: 'tool'; tool_call_id: string; content: string };

/** The index of the last message that a person wrote (not a tool result): reasoning after it belongs to the current turn. */
function currentTurnStart(messages: Message[]): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.role === 'user' && m.content.some((b) => b.type === 'text')) return i;
  }
  return 0;
}

export function toOpenAiMessages(spec: ModelSpec, system: string, messages: Message[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: 'system', content: system }];
  const turnStart = currentTurnStart(messages);
  messages.forEach((m, i) => {
    if (m.role === 'user') {
      for (const b of m.content) if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.id, content: b.isError ? `ERROR: ${b.content}` : b.content });
      const text = m.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('\n\n');
      if (text) out.push({ role: 'user', content: text });
      return;
    }
    const text = m.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
    const calls = m.content.filter((b) => b.type === 'tool_call') as Array<Extract<Block, { type: 'tool_call' }>>;
    const msg: Extract<ChatMessage, { role: 'assistant' }> = { role: 'assistant', content: text || null };
    if (calls.length > 0) {
      msg.tool_calls = calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } }));
    }
    if (spec.options.replay_reasoning === 'current_turn' && i > turnStart) {
      const reasoning = m.content.find((b) => b.type === 'reasoning' && b.provider === spec.provider && b.model === spec.modelId);
      const value = reasoning && (reasoning as { data: { reasoning_content?: unknown } }).data.reasoning_content;
      if (typeof value === 'string') msg.reasoning_content = value;
    }
    if (msg.content === null && !msg.tool_calls) return;
    out.push(msg);
  });
  return out;
}

export function openAiBody(spec: ModelSpec, request: ChatRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: spec.modelId,
    stream: true,
    stream_options: { include_usage: true },
    messages: toOpenAiMessages(spec, request.system, request.messages),
    [spec.options.max_tokens_param ?? 'max_tokens']: Math.min(request.maxTokens ?? spec.maxOutputTokens, spec.maxOutputTokens),
  };
  if (request.tools.length > 0) {
    body.tools = request.tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.inputSchema, strict: true },
    }));
  }
  return body;
}

function stopReason(raw: unknown): StopReason {
  switch (raw) {
    case 'stop':
      return 'end';
    case 'tool_calls':
    case 'function_call':
      return 'tool_use';
    case 'length':
      return 'max_tokens';
    case 'content_filter':
      return 'refusal';
    default:
      return 'other';
  }
}

type RawUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
  prompt_cache_hit_tokens?: number; // DeepSeek
};

/** prompt_tokens includes cached ones; split them so each is priced once. */
export function readOpenAiUsage(u: RawUsage): Usage {
  const prompt = u.prompt_tokens ?? 0;
  const cached = Math.min(prompt, u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? 0);
  return { inputTokens: prompt - cached, outputTokens: u.completion_tokens ?? 0, cacheReadTokens: cached, cacheWriteTokens: 0 };
}

export const openAiCompatibleAdapter: ModelAdapter = {
  async *chat(spec: ModelSpec, request: ChatRequest, fetchImpl: FetchLike = fetch): AsyncGenerator<ModelEvent> {
    let res: Response;
    try {
      res = await fetchImpl(`${spec.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${spec.apiKey}`, ...(spec.options.headers ?? {}) },
        body: JSON.stringify(openAiBody(spec, request)),
        signal: request.signal,
      });
    } catch (e) {
      if (request.signal?.aborted) throw e;
      throw networkError(spec.provider, e);
    }
    if (!res.ok) throw await errorFromResponse(spec.provider, res);
    if (!res.body) throw new ProviderError(spec.provider, 'stream', `${spec.provider}: empty response`);

    let text = '';
    let reasoning = '';
    const calls = new Map<number, { id: string; name: string; args: string }>();
    let usage: Usage | null = null;
    let reason: StopReason = 'other';
    let servedBy = spec.modelId;
    let done = false;

    for await (const ev of readSse(res.body, request.signal)) {
      if (ev.data === '[DONE]') {
        done = true;
        break;
      }
      let chunk: {
        model?: string;
        error?: { message?: string };
        usage?: RawUsage | null;
        choices?: Array<{
          delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
            tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }>;
          };
          finish_reason?: string | null;
        }>;
      };
      try {
        chunk = JSON.parse(ev.data);
      } catch {
        throw new ProviderError(spec.provider, 'stream', `${spec.provider} stream: unreadable chunk`);
      }
      if (chunk.error) throw new ProviderError(spec.provider, 'stream', `${spec.provider} stream: ${(chunk.error.message ?? 'error').slice(0, 300)}`);
      if (chunk.model) servedBy = chunk.model;
      if (chunk.usage) usage = readOpenAiUsage(chunk.usage);
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta ?? {};
      if (delta.content) {
        text += delta.content;
        yield { type: 'text', text: delta.content };
      }
      const r = delta.reasoning_content ?? delta.reasoning;
      if (r) reasoning += r;
      for (const tc of delta.tool_calls ?? []) {
        const call = calls.get(tc.index) ?? { id: '', name: '', args: '' };
        if (tc.id) call.id = tc.id;
        if (tc.function?.name) call.name += tc.function.name;
        if (tc.function?.arguments) call.args += tc.function.arguments;
        calls.set(tc.index, call);
      }
      if (choice.finish_reason) reason = stopReason(choice.finish_reason);
    }
    // Some routers end without [DONE]; a finish reason is enough to know the answer is whole.
    if (!done && reason === 'other') throw new ProviderError(spec.provider, 'stream', `${spec.provider} stream ended before the answer finished`);

    const content: Block[] = [];
    if (reasoning) content.push({ type: 'reasoning', provider: spec.provider, model: spec.modelId, data: { reasoning_content: reasoning } });
    if (text) content.push({ type: 'text', text });
    [...calls.entries()]
      .sort(([a], [b]) => a - b)
      .forEach(([index, c]) => {
        let input: unknown = {};
        try {
          input = c.args.trim() === '' ? {} : JSON.parse(c.args);
        } catch {
          input = {};
        }
        content.push({ type: 'tool_call', id: c.id || `call_${index}`, name: c.name, input });
      });
    if (calls.size > 0 && reason === 'end') reason = 'tool_use';

    yield { type: 'message', content };
    if (usage) yield { type: 'usage', usage };
    yield { type: 'stop', reason, servedBy };
  },
};
