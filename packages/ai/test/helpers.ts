import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { FetchLike, ModelSpec } from '../src/types';

export const stream = (name: string) => readFileSync(path.join(__dirname, 'streams', name), 'utf8');

/** A streaming Response that hands the body over in small pieces, so events split across network chunks. */
export function sseResponse(text: string, chunk = 7, init: ResponseInit = {}): Response {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(at, at + chunk));
      at += chunk;
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' }, ...init });
}

export type Captured = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

export function fakeFetch(responses: Array<() => Response>): { fetch: FetchLike; calls: Captured[] } {
  const calls: Captured[] = [];
  let i = 0;
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const next = responses[Math.min(i, responses.length - 1)]!;
    i += 1;
    return next();
  };
  return { fetch, calls };
}

export const sonnet: ModelSpec = {
  catalogId: 'm-sonnet',
  provider: 'anthropic',
  adapter: 'anthropic',
  modelId: 'claude-sonnet-5-5',
  displayName: 'Claude Sonnet 5.5',
  baseUrl: 'https://api.anthropic.com',
  apiKey: 'test-key-not-real',
  maxOutputTokens: 64000,
  prices: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  options: { refusal_fallback: 'default' },
};

export const deepseek: ModelSpec = {
  catalogId: 'm-deepseek',
  provider: 'deepseek',
  adapter: 'openai_compatible',
  modelId: 'deepseek-chat',
  displayName: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com',
  apiKey: 'test-key-not-real',
  maxOutputTokens: 8000,
  prices: { input: 0.28, output: 0.42, cacheRead: 0.028, cacheWrite: 0 },
  options: {},
};
