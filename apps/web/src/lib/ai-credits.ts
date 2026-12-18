/**
 * AI credits (docs/PARTNER_PROGRAMME_DESIGN.md 6.7, 6.13; migration 098). 1 credit = LKR 1 of usage at BookOne's AI price
 * list: a run's provider cost in LKR × the markup. Each company with full access gets a monthly allowance (a trial gets one
 * for the whole trial); more are bought from BookOne as packs. The database keeps the ledger; this file reads it and words it.
 */
import type { pgClient } from '@bookone/db';
import { AI_BUDGET_WARN, aiMonthLabel } from '@/lib/ai-budget';

export type AiCredits = {
  /** Allowance (this month's, or the trial's) not yet used. */
  allowanceLeft: number;
  /** Bought or given credits not yet used. */
  purchasedLeft: number;
  /** Credits the last run went over by, paid by the next credits. */
  owed: number;
  /** What can be used now: allowance + bought − owed. */
  available: number;
  /** This month's allowance (or the trial's), 0 when none was given. */
  allowance: number;
  trial: boolean;
  markup: number;
  lowWarning: number;
  /** The first day of next month, when the next allowance is given ('2027-01-01'). */
  renewsOn: string;
};

export const NO_CREDITS: AiCredits = {
  allowanceLeft: 0,
  purchasedLeft: 0,
  owed: 0,
  available: 0,
  allowance: 0,
  trial: false,
  markup: 1.5,
  lowWarning: 100,
  renewsOn: '',
};

type Sql = ReturnType<typeof pgClient>;

/** The first day of the month after `month` ('2026-12' → '2027-01-01'). */
export function nextMonthStart(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return '';
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

/** '1 January 2027' for '2027-01-01'. */
export function dayLabel(iso: string): string {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Gives the company its allowance when one is due (the database decides: full access, once a month, once a trial) and reads
 * its credits. Call inside the company's context.
 */
export async function readCredits(q: Sql, tenantId: string, month: string): Promise<AiCredits> {
  await q`SELECT public.ai_credit_grant_allowance(${tenantId})`;
  const [bal] = await q<{ allowance_left: string; purchased_left: string; owed: string; available: string }[]>`
    SELECT allowance_left, purchased_left, owed, available FROM public.ai_credit_balance(${tenantId})`;
  const [lot] = await q<{ credits: string; source: string }[]>`
    SELECT credits, source FROM ai_credit_lots
     WHERE tenant_id = ${tenantId} AND source IN ('allowance', 'trial') AND valid_from <= now() AND expires_at > now()
     ORDER BY source = 'allowance' DESC LIMIT 1`;
  const [st] = await q<{ credit_markup: string; low_credit_warning: number }[]>`
    SELECT credit_markup, low_credit_warning FROM platform_ai_settings WHERE id = 1`;
  return {
    allowanceLeft: Number(bal?.allowance_left ?? 0),
    purchasedLeft: Number(bal?.purchased_left ?? 0),
    owed: Number(bal?.owed ?? 0),
    available: Number(bal?.available ?? 0),
    allowance: Number(lot?.credits ?? 0),
    trial: lot?.source === 'trial',
    markup: Number(st?.credit_markup ?? 1.5),
    lowWarning: Number(st?.low_credit_warning ?? 100),
    renewsOn: nextMonthStart(month),
  };
}

export const fmtCredits = (n: number) => Math.max(0, Math.floor(n)).toLocaleString('en-LK');

export type MeterState = 'ok' | 'near' | 'over';

/** What the AI panel shows: a state, a line when it is not ok, and a short badge. */
export type AiMeter = { state: MeterState; message: string | null; badge: string };

/**
 * The warnings of design 6.7: at 80 % and 100 % of the allowance, and when bought credits fall below the warning level; the
 * owner's own monthly limit (LKR) at 80 % and 100 % too.
 */
export function creditMeter(c: AiCredits, owner: { usedLkr: number; limitLkr: number | null }, month: string): AiMeter {
  const badge = `${fmtCredits(c.available)} credits`;
  const until = c.trial ? 'the trial ends' : dayLabel(c.renewsOn);
  if (c.available <= 0)
    return {
      state: 'over',
      message: c.trial
        ? "You've used the trial's AI credits. Buy more in Settings → Subscription, or choose a plan."
        : `You've used this month's AI credits. Buy more in Settings → Subscription, or wait until ${until}.`,
      badge,
    };
  if (owner.limitLkr !== null && owner.usedLkr >= owner.limitLkr)
    return { state: 'over', message: `The owner's monthly AI limit (LKR ${owner.limitLkr.toLocaleString('en-LK')}) is used up.`, badge };
  if (c.allowance > 0 && c.allowanceLeft <= c.allowance * (1 - AI_BUDGET_WARN) && c.purchasedLeft < c.lowWarning) {
    const used = Math.round(((c.allowance - c.allowanceLeft) / c.allowance) * 100);
    const what = c.trial ? "the trial's" : `${aiMonthLabel(month)}'s`;
    return { state: 'near', message: `${used} % of ${what} AI credits are used; ${fmtCredits(c.available)} left.`, badge };
  }
  if (c.allowanceLeft <= 0 && c.purchasedLeft < c.lowWarning)
    return { state: 'near', message: `Only ${fmtCredits(c.available)} AI credits are left. Buy more in Settings → Subscription.`, badge };
  if (owner.limitLkr !== null && owner.usedLkr >= owner.limitLkr * AI_BUDGET_WARN)
    return {
      state: 'near',
      message: `${Math.round((owner.usedLkr / Math.max(1, owner.limitLkr)) * 100)} % of the owner's monthly AI limit is used.`,
      badge,
    };
  return { state: 'ok', message: null, badge };
}
