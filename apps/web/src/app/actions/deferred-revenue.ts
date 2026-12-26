'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantContext } from '@bookone/auth';
import { withTenantContext } from '@bookone/db';
import { assertPermission } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { monthName, releaseMonthFor, undoReleaseFor } from '@/lib/deferred-revenue';
import { assertModuleWrite } from '@/lib/module-access';
import { oncePerForm } from '@/lib/operation';
import { childKey } from '@bookone/ledger-core';

/** Sales → Deferred revenue (docs/DEFERRED_REVENUE_DESIGN.md). Releasing income is month-end work, so it uses the Accounts permission. */
type Result = { ok: true; message: string } | { ok: false; error: string };

async function run(failed: string, work: (ctx: { tenantId: string; userId: string }) => Promise<string>): Promise<Result> {
  try {
    await assertModuleWrite('sales');
    await assertPermission('accounting.accounts.write', 'write');
    const user = await requireTenantContext();
    const message = await withTenantContext(user.tenantId, () => work({ tenantId: user.tenantId, userId: user.id }));
    for (const p of ['/sales/deferred-revenue', '/journal', '/transactions', '/accounts', '/reports', '/dashboard']) revalidatePath(p);
    return { ok: true, message };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, failed) };
  }
}

export async function releaseRevenue(input: { month: string; operationKey: string }): Promise<Result> {
  return run('Could not release the revenue.', async (ctx) => {
    const done = await oncePerForm({ tenantId: ctx.tenantId, operationKey: input.operationKey, kind: 'deferred_revenue', request: { month: input.month } }, async () => ({
      ok: true as const,
      ...(await releaseMonthFor(ctx, { month: input.month, operationKey: childKey(input.operationKey, 'entry') })),
    }));
    return `LKR ${(done.total / 100).toLocaleString('en-LK', { minimumFractionDigits: 2 })} released for ${monthName(input.month)}.`;
  });
}

export async function undoRelease(input: { transactionId: string; reason: string; operationKey: string }): Promise<Result> {
  return run('Could not undo the release.', async (ctx) => {
    const { operationKey, ...request } = input;
    await oncePerForm({ tenantId: ctx.tenantId, operationKey, kind: 'deferred_revenue_undo', request }, async () => {
      await undoReleaseFor(ctx, { ...request, operationKey: childKey(operationKey, 'entry') });
      return { ok: true as const };
    });
    return 'Release undone. The month can be released again.';
  });
}
