/**
 * AI money rules (docs/AI_AGENTS_DESIGN.md sections 9 and 12, decision D4). Usage is counted per calendar month in Sri Lanka
 * time. A company's monthly limit is the super admin's figure for it, else its plan's, else the platform default; the owner
 * may set a lower one, never a higher one. At 80 % the owner is told; at 100 % runs stop.
 */
export const AI_TIME_ZONE = 'Asia/Colombo';
export const DEFAULT_AI_BUDGET_LKR = 5000;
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

export type PlanBudgets = Record<string, number>;

export function platformLimitLkr(plan: string, planBudgets: PlanBudgets, platformBudgetLkr: number | null): number {
  if (platformBudgetLkr !== null && Number.isFinite(platformBudgetLkr)) return platformBudgetLkr;
  const byPlan = planBudgets[plan];
  if (typeof byPlan === 'number' && Number.isFinite(byPlan)) return byPlan;
  const fallback = planBudgets.default;
  return typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : DEFAULT_AI_BUDGET_LKR;
}

export function aiLimitLkr(input: { plan: string; planBudgets: PlanBudgets; platformBudgetLkr: number | null; ownerBudgetLkr: number | null }): number {
  const platform = platformLimitLkr(input.plan, input.planBudgets, input.platformBudgetLkr);
  return input.ownerBudgetLkr !== null && input.ownerBudgetLkr < platform ? input.ownerBudgetLkr : platform;
}

export type BudgetState = 'ok' | 'near' | 'over';

export function budgetState(usedLkr: number, limitLkr: number): BudgetState {
  if (limitLkr <= 0 || usedLkr >= limitLkr) return 'over';
  return usedLkr >= limitLkr * AI_BUDGET_WARN ? 'near' : 'ok';
}
