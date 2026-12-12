/**
 * Provider-neutral shapes (docs/AI_AGENTS_DESIGN.md section 8.4). Every adapter turns these into its provider's request
 * and turns the provider's stream back into ModelEvents, so the harness never sees a provider's format.
 */

export type Provider = 'anthropic' | 'openai' | 'deepseek' | 'openrouter';
export type AdapterKind = 'anthropic' | 'openai_compatible';
export type Role = 'main' | 'light' | 'deep' | 'reconcile';
export const ROLES: readonly Role[] = ['main', 'light', 'deep', 'reconcile'];

export type TextBlock = { type: 'text'; text: string };
export type ToolCallBlock = { type: 'tool_call'; id: string; name: string; input: unknown };
export type ToolResultBlock = { type: 'tool_result'; id: string; content: string; isError?: boolean };
/**
 * A model's reasoning, kept exactly as the provider sent it. It is replayed only to the provider that wrote it, unchanged:
 * Anthropic requires its thinking blocks back as they were, and drops any its current model cannot read.
 */
export type ReasoningBlock = { type: 'reasoning'; provider: Provider; model: string; data: unknown };
export type Block = TextBlock | ToolCallBlock | ToolResultBlock | ReasoningBlock;

/** History is append-only: a message, once sent to a model, is never edited (thinking blocks depend on it). */
export type Message = { role: 'user' | 'assistant'; content: Block[] };

/** JSON Schema subset our tools use; written strict (every property required, no extra properties). */
export type JsonSchema = {
  type?: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'null' | Array<'string' | 'number' | 'integer' | 'boolean' | 'null'>;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: Array<string | number | null>;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  pattern?: string;
};

export type ToolSpec = { name: string; description: string; inputSchema: JsonSchema };

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};
export const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export type StopReason = 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'pause' | 'other';

/**
 * What an adapter yields for one model call: text as it streams (for the screen), then the complete assistant message in
 * the provider's exact block order (for the history and the tools), its usage, and why it stopped.
 */
export type ModelEvent =
  | { type: 'text'; text: string }
  | { type: 'message'; content: Block[] }
  | { type: 'usage'; usage: Usage }
  | { type: 'stop'; reason: StopReason; detail?: string; servedBy?: string };

export type Prices = {
  /** USD per million tokens. */
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** A higher rate for the whole request once the prompt passes this many tokens (Claude Haiku 5.5 above 100K). */
  long?: { aboveTokens: number; input: number; output: number };
};

/** One model ready to call: catalog row plus its provider's address and key. */
export type ModelSpec = {
  catalogId: string;
  provider: Provider;
  adapter: AdapterKind;
  modelId: string;
  displayName: string;
  baseUrl: string;
  apiKey: string;
  maxOutputTokens: number;
  prices: Prices;
  options: ModelOptions;
};

export type ModelOptions = {
  /** Anthropic: let the API answer a refusal with another model ("default" lets it choose by refusal category). */
  refusal_fallback?: 'default';
  /** Anthropic output_config.effort. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** OpenAI-compatible: the name of the output limit field (OpenAI's newer models use max_completion_tokens). */
  max_tokens_param?: 'max_tokens' | 'max_completion_tokens';
  /** OpenAI-compatible: extra headers some routers want (OpenRouter's X-Title). */
  headers?: Record<string, string>;
  /**
   * OpenAI-compatible reasoning models (DeepSeek): send their reasoning back within the current turn's tool loop, or never.
   * Default never; set per model in Control Room when the provider asks for it.
   */
  replay_reasoning?: 'current_turn' | 'never';
  /** The catalog's long-prompt price (read into Prices.long). */
  long_price?: { above_tokens: number; input: number; output: number };
};

export type ChatRequest = {
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  maxTokens?: number;
  signal?: AbortSignal;
};

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ModelAdapter {
  chat(spec: ModelSpec, request: ChatRequest, fetchImpl?: FetchLike): AsyncGenerator<ModelEvent>;
}
