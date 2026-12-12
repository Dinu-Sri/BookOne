/** What a call costs, from its usage and the model's catalog prices (USD per million tokens). */
import type { Prices, Usage } from './types';

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

/** USD for one call. Above a long-prompt threshold the whole call is at the higher rate, cache rates scaled the same way. */
export function costUsd(usage: Usage, prices: Prices): number {
  const prompt = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  let { input, output, cacheRead, cacheWrite } = prices;
  if (prices.long && prompt > prices.long.aboveTokens && prices.input > 0) {
    const scale = prices.long.input / prices.input;
    input = prices.long.input;
    output = prices.long.output;
    cacheRead *= scale;
    cacheWrite *= scale;
  }
  const micro = usage.inputTokens * input + usage.outputTokens * output + usage.cacheReadTokens * cacheRead + usage.cacheWriteTokens * cacheWrite;
  return Math.round(micro) / 1_000_000;
}

/** LKR at the platform's one USD→LKR rate (Control Room → AI → Defaults), to the cent. */
export function toLkr(usd: number, usdToLkr: number): number {
  return Math.round(usd * usdToLkr * 100) / 100;
}
