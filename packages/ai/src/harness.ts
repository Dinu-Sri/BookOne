/**
 * The agent loop (docs/AI_AGENTS_DESIGN.md section 8): ask the model, run the tools it calls, give it the results, until it
 * answers or a limit is reached. The tool list the caller passes is already filtered by the person's permissions; the loop
 * adds nothing. Every model call and tool call is a step, reported to onStep so the caller records it (ai_steps) as it happens.
 */
import { createHash } from 'node:crypto';
import { anthropicAdapter } from './anthropic';
import { addUsage, costUsd } from './cost';
import { ProviderError } from './errors';
import { openAiCompatibleAdapter } from './openai-compatible';
import type { AdapterKind, Block, FetchLike, Message, ModelAdapter, ModelSpec, StopReason, ToolSpec, Usage } from './types';
import { ZERO_USAGE } from './types';
import { validateInput } from './validate';

export type ToolContext = { signal: AbortSignal };
export type ToolOutput = { content: string; isError?: boolean; summary?: string };
export type Tool = ToolSpec & { run(input: never, ctx: ToolContext): Promise<ToolOutput | string> };

export type StepRecord = {
  stepNo: number;
  kind: 'model' | 'tool';
  tool?: string;
  input?: unknown;
  resultSummary?: string;
  resultHash?: string;
  provider?: string;
  model?: string;
  usage?: Usage;
  costUsd?: number;
  durationMs: number;
  error?: string;
};

export type RunEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_start'; id: string; name: string; input: unknown }
  | { type: 'tool_end'; id: string; name: string; isError: boolean; summary: string }
  | { type: 'fallback'; from: string; to: string; reason: string };

export type RunLimits = { maxSteps: number; maxMs: number; maxCostUsd: number };
export const DEFAULT_LIMITS: RunLimits = { maxSteps: 25, maxMs: 180_000, maxCostUsd: 1 };

export type RunStatus = 'done' | 'stopped' | 'failed' | 'over_budget';

export type RunResult = {
  status: RunStatus;
  /** The assistant messages and tool results this run added, in order, to append to the history. */
  messages: Message[];
  usage: Usage;
  costUsd: number;
  steps: number;
  fallbacks: number;
  provider?: string;
  model?: string;
  stopReason?: StopReason;
  /** Why the run did not finish normally: step_limit, time_limit, over_budget, refusal, max_tokens, aborted or the error. */
  note?: string;
};

export type RunInput = {
  models: ModelSpec[];
  system: string;
  messages: Message[];
  tools: Tool[];
  limits?: Partial<RunLimits>;
  maxTokens?: number;
  signal?: AbortSignal;
  onEvent?: (e: RunEvent) => void;
  onStep?: (s: StepRecord) => Promise<void> | void;
  fetchImpl?: FetchLike;
  adapters?: Partial<Record<AdapterKind, ModelAdapter>>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

const MAX_TOOL_RESULT = 30_000;
const MAX_RETRY_WAIT = 5_000;

const ADAPTERS: Record<AdapterKind, ModelAdapter> = { anthropic: anthropicAdapter, openai_compatible: openAiCompatibleAdapter };

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export async function runAgent(input: RunInput): Promise<RunResult> {
  const limits = { ...DEFAULT_LIMITS, ...input.limits };
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const adapters = { ...ADAPTERS, ...input.adapters };
  const controller = new AbortController();
  const onAbort = () => controller.abort(input.signal?.reason);
  if (input.signal?.aborted) controller.abort(input.signal.reason);
  input.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('time_limit')), limits.maxMs);

  const started = now();
  const history = [...input.messages];
  const added: Message[] = [];
  const tools = new Map(input.tools.map((t) => [t.name, t]));
  const specs = input.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  let usage: Usage = { ...ZERO_USAGE };
  let cost = 0;
  let steps = 0;
  let fallbacks = 0;
  let modelIndex = 0;
  let provider: string | undefined;
  let model: string | undefined;
  let lastStop: StopReason | undefined;

  const result = (status: RunStatus, note?: string): RunResult => ({
    status,
    messages: added,
    usage,
    costUsd: Math.round(cost * 1_000_000) / 1_000_000,
    steps,
    fallbacks,
    provider,
    model,
    stopReason: lastStop,
    note,
  });

  const record = async (s: Omit<StepRecord, 'stepNo'>) => {
    steps += 1;
    await input.onStep?.({ stepNo: steps, ...s });
  };

  /** One model call, retrying once and then moving down the fallback list while nothing has been shown yet. */
  const callModel = async (): Promise<{ content: Block[]; usage: Usage; stop: StopReason; detail?: string; spec: ModelSpec; servedBy: string; ms: number }> => {
    let lastError: unknown = new Error('No AI model is available for this.');
    for (let i = modelIndex; i < input.models.length; i += 1) {
      const spec = input.models[i]!;
      if (i > modelIndex) {
        fallbacks += 1;
        input.onEvent?.({ type: 'fallback', from: input.models[i - 1]!.modelId, to: spec.modelId, reason: lastError instanceof Error ? lastError.message : 'error' });
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const t0 = now();
        let shown = false;
        let content: Block[] = [];
        let callUsage: Usage = { ...ZERO_USAGE };
        let stop: StopReason = 'other';
        let detail: string | undefined;
        let servedBy = spec.modelId;
        try {
          const adapter = adapters[spec.adapter];
          for await (const ev of adapter.chat(spec, { system: input.system, messages: history, tools: specs, maxTokens: input.maxTokens, signal: controller.signal }, input.fetchImpl)) {
            if (ev.type === 'text') {
              shown = true;
              input.onEvent?.({ type: 'text', text: ev.text });
            } else if (ev.type === 'message') content = ev.content;
            else if (ev.type === 'usage') callUsage = ev.usage;
            else if (ev.type === 'stop') {
              stop = ev.reason;
              detail = ev.detail;
              if (ev.servedBy) servedBy = ev.servedBy;
            }
          }
          modelIndex = i; // stay on the model that answered: its cache holds this conversation
          return { content, usage: callUsage, stop, detail, spec, servedBy, ms: now() - t0 };
        } catch (e) {
          if (controller.signal.aborted) throw e;
          if (!(e instanceof ProviderError) || shown) throw e;
          lastError = e;
          if (e.kind === 'too_large') throw e;
          if (e.retryable && attempt === 0) {
            await sleep(Math.min(e.retryAfterMs ?? 1_000, MAX_RETRY_WAIT));
            continue;
          }
          break;
        }
      }
    }
    throw lastError;
  };

  const runTool = async (call: Extract<Block, { type: 'tool_call' }>): Promise<Extract<Block, { type: 'tool_result' }>> => {
    const t0 = now();
    input.onEvent?.({ type: 'tool_start', id: call.id, name: call.name, input: call.input });
    const tool = tools.get(call.name);
    let out: ToolOutput;
    if (!tool) {
      out = { content: `There is no tool named ${call.name}.`, isError: true };
    } else {
      const problem = validateInput(tool.inputSchema, call.input);
      if (problem) {
        out = { content: `The tool input was not valid: ${problem}.`, isError: true };
      } else {
        try {
          const r = await tool.run(call.input as never, { signal: controller.signal });
          out = typeof r === 'string' ? { content: r } : r;
        } catch (e) {
          out = { content: `The tool failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500), isError: true };
        }
      }
    }
    const content = out.content.length > MAX_TOOL_RESULT ? `${out.content.slice(0, MAX_TOOL_RESULT)}\n[cut: the result was longer than ${MAX_TOOL_RESULT} characters]` : out.content;
    const summary = clip(out.summary ?? content, 300);
    input.onEvent?.({ type: 'tool_end', id: call.id, name: call.name, isError: Boolean(out.isError), summary });
    await record({
      kind: 'tool',
      tool: call.name,
      input: call.input,
      resultSummary: summary,
      resultHash: hash(content),
      durationMs: now() - t0,
      error: out.isError ? clip(content, 500) : undefined,
    });
    return { type: 'tool_result', id: call.id, content, ...(out.isError ? { isError: true } : {}) };
  };

  try {
    for (;;) {
      if (controller.signal.aborted) return result('stopped', controller.signal.reason instanceof Error && controller.signal.reason.message === 'time_limit' ? 'time_limit' : 'aborted');
      if (steps >= limits.maxSteps) return result('stopped', 'step_limit');
      if (now() - started >= limits.maxMs) return result('stopped', 'time_limit');
      if (cost >= limits.maxCostUsd) return result('over_budget', 'over_budget');

      let call: Awaited<ReturnType<typeof callModel>>;
      try {
        call = await callModel();
      } catch (e) {
        if (controller.signal.aborted) {
          const reason = controller.signal.reason;
          return result('stopped', reason instanceof Error && reason.message === 'time_limit' ? 'time_limit' : 'aborted');
        }
        const message = e instanceof Error ? e.message : String(e);
        await record({ kind: 'model', provider: input.models[modelIndex]?.provider, model: input.models[modelIndex]?.modelId, durationMs: 0, error: clip(message, 500) });
        return result('failed', clip(message, 500));
      }

      const callCost = costUsd(call.usage, call.spec.prices);
      usage = addUsage(usage, call.usage);
      cost += callCost;
      provider = call.spec.provider;
      model = call.servedBy;
      lastStop = call.stop;
      await record({ kind: 'model', provider: call.spec.provider, model: call.servedBy, usage: call.usage, costUsd: callCost, durationMs: call.ms });

      if (call.content.length > 0) {
        const message: Message = { role: 'assistant', content: call.content };
        history.push(message);
        added.push(message);
      }
      if (call.stop === 'refusal') return result('failed', `refusal${call.detail ? `:${call.detail}` : ''}`);
      if (call.stop === 'pause') continue;
      // A cut-off answer may hold a half-written tool call: never run it.
      if (call.stop === 'max_tokens') return result('done', 'max_tokens');

      const calls = call.content.filter((b): b is Extract<Block, { type: 'tool_call' }> => b.type === 'tool_call');
      if (calls.length === 0) return result('done');

      // Every call gets its result, even past the step limit, so the history stays valid; the limit stops the next call.
      const results = await Promise.all(calls.map(runTool));
      const toolMessage: Message = { role: 'user', content: results };
      history.push(toolMessage);
      added.push(toolMessage);
    }
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onAbort);
  }
}
