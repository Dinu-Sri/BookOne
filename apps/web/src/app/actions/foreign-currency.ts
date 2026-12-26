'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { withTenantContext } from '@bookone/db';
import { childKey } from '@bookone/ledger-core';
import { assertPermission } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { fxSettingsOf, lastRates, monthName, revalueMonthFor, saveFxSettings, saveRate } from '@/lib/foreign-currency';
import { oncePerForm } from '@/lib/operation';

/** Accounting → Foreign currency (docs/FOREIGN_CURRENCY_DESIGN.md). Month-end work, so it uses the Accounts permission. */
type Result = { ok: true; message: string } | { ok: false; error: string };

async function run(failed: string, work: (ctx: { tenantId: string; userId: string }) => Promise<string>): Promise<Result> {
  try {
    await assertPermission('accounting.accounts.write', 'write');
    const user = await requireTenantContext();
    const message = await withTenantContext(user.tenantId, () => work({ tenantId: user.tenantId, userId: user.id }));
    for (const p of ['/foreign-currency', '/journal', '/transactions', '/accounts', '/reports', '/dashboard', '/sales/invoices/new', '/purchase/purchases/new', '/purchase/import/new']) revalidatePath(p);
    return { ok: true, message };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, failed) };
  }
}

export async function saveForeignCurrencySettings(input: { on: boolean; revalue: 'monthly' | 'yearly' }): Promise<Result> {
  return run('Could not save.', async (ctx) => {
    await saveFxSettings(ctx, z.object({ on: z.boolean(), revalue: z.enum(['monthly', 'yearly']) }).parse(input));
    return 'Saved.';
  });
}

export async function saveExchangeRate(input: { currency: string; date: string; rate: string }): Promise<Result> {
  return run('Could not save the rate.', async (ctx) => {
    await saveRate(ctx, input);
    return `Rate of ${input.currency} saved for ${input.date}.`;
  });
}

export async function revalueMonth(input: { month: string; rates: Record<string, string>; operationKey: string }): Promise<Result> {
  return run('Could not value the month.', async (ctx) => {
    const { operationKey, ...request } = z.object({ month: z.string().max(7), rates: z.record(z.string().max(3), z.string().max(20)), operationKey: z.string() }).parse(input);
    const done = await oncePerForm({ tenantId: ctx.tenantId, operationKey, kind: 'fx_revaluation', request }, async () => ({
      ok: true as const,
      ...(await revalueMonthFor(ctx, { ...request, operationKey: childKey(operationKey, 'entry') })),
    }));
    const amount = (Math.abs(done.gain) / 100).toLocaleString('en-LK', { minimumFractionDigits: 2 });
    return `${monthName(input.month)} valued: ${done.gain === 0 ? 'no change' : `${done.gain > 0 ? 'gain' : 'loss'} of LKR ${amount}`}, taken back on the next day.`;
  });
}

export type FxFormInfo = { rates: Record<string, string> } | null;

/** For the invoice and bill forms: null when foreign currency is off, else the last rate of each currency. */
export async function foreignCurrencyFormInfo(): Promise<FxFormInfo> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    if (!(await fxSettingsOf(user.tenantId)).on) return null;
    return { rates: Object.fromEntries(Object.entries(await lastRates(user.tenantId)).map(([c, r]) => [c, r.rate])) };
  });
}
