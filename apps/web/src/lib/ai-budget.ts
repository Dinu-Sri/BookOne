/**
 * AI months (docs/AI_AGENTS_DESIGN.md section 9). Usage is counted per calendar month in Sri Lanka time. What a company may
 * spend is its AI credits (lib/ai-credits.ts, migration 098, which replaced the per-plan LKR budgets) and, if the owner sets
 * one, the owner's monthly limit. At 80 % of either the owner is told; at 100 % runs stop.
 */
export const AI_TIME_ZONE = 'Asia/Colombo';
export const AI_BUDGET_WARN = 0.8;

/** 'YYYY-MM' of a moment in Sri Lanka time. */
export function aiMonth(at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: AI_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(at);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  return `${year}-${month}`;
}

/** 'December 2026' for '2026-12'. */
export function aiMonthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
