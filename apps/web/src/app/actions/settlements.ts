'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantContext } from '@bookone/auth';
import { reportTable } from '@bookone/accounting';
import { withTenantContext } from '@bookone/db';
import { getTenantInfo } from '@/app/actions/workspace';
import { loadWorkbookMatrix } from '@bookone/statement-import';
import { assertPermission } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertModuleWrite } from '@/lib/module-access';
import { oncePerForm } from '@/lib/operation';
import { cancelPayoutDraftFor, postPayoutFor, recordChargebackFor, saveChannelFor, savePayoutDraftFor, undoPayoutFor, type ChannelInput, type PayoutInput } from '@/lib/settlements';

/** E-commerce → Payouts (docs/ECOMMERCE_SETTLEMENT_DESIGN.md). Payouts use the Receive Payments permission; channels are settings. */
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function run<T extends object>(failed: string, permission: 'sales.payments.write' | 'company.sales_settings.write', work: (ctx: { tenantId: string; userId: string }) => Promise<T>): Promise<Result<T>> {
  try {
    await assertModuleWrite('sales');
    if ((await getTenantInfo()).modules?.ecommerce === false) throw new Error('E-commerce is switched off for this company.');
    await assertPermission(permission, 'write');
    const user = await requireTenantContext();
    const done = await withTenantContext(user.tenantId, () => work({ tenantId: user.tenantId, userId: user.id }));
    for (const p of ['/ecommerce/payouts', '/journal', '/transactions', '/accounts', '/reconciliation']) revalidatePath(p);
    return { ok: true, ...done };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, failed) };
  }
}

export async function saveSettlementChannel(input: ChannelInput): Promise<Result<{ id: string }>> {
  return run('Could not save the channel.', 'company.sales_settings.write', async (ctx) => ({ id: await saveChannelFor(ctx, input) }));
}

export async function savePayoutDraft(input: PayoutInput & { operationKey: string }): Promise<Result<{ id: string }>> {
  const { operationKey, ...request } = input;
  return run('Could not save the payout.', 'sales.payments.write', (ctx) =>
    oncePerForm({ tenantId: ctx.tenantId, operationKey, kind: 'settlement_draft', request }, async () => ({ ok: true as const, id: await savePayoutDraftFor(ctx, request) })),
  );
}

export async function postPayout(input: { id: string; version: number; operationKey: string }): Promise<Result<{ transactionId: string }>> {
  return run('Could not post the payout.', 'sales.payments.write', (ctx) => postPayoutFor(ctx, input));
}

export async function undoPayout(input: { id: string; version: number; date: string; reason: string; operationKey: string }): Promise<Result> {
  return run('Could not undo the payout.', 'sales.payments.write', async (ctx) => {
    await undoPayoutFor(ctx, input);
    return {};
  });
}

export async function cancelPayoutDraft(input: { id: string; version: number }): Promise<Result> {
  return run('Could not cancel the draft.', 'sales.payments.write', async (ctx) => {
    await cancelPayoutDraftFor(ctx.tenantId, input);
    return {};
  });
}

/** The gateway took a customer's payment back: the customer owes it again, and it comes off the next payout. */
export async function recordChargeback(input: { channelId: string; order: string; amount: number; date: string; reason: string; operationKey: string }): Promise<Result<{ documentNumber: string }>> {
  const { operationKey, ...request } = input;
  return run('Could not record the chargeback.', 'sales.payments.write', (ctx) =>
    oncePerForm({ tenantId: ctx.tenantId, operationKey, kind: 'customer_debit_note', request }, async () => ({ ok: true as const, documentNumber: await recordChargebackFor(ctx, input) })),
  );
}

/** Reads the report into headings and rows; nothing is stored. The screen matches the rows to the open orders. */
export async function readPayoutReport(formData: FormData): Promise<Result<{ heads: string[]; rows: { row: number; cells: string[] }[] }>> {
  return run('Could not read the report.', 'sales.payments.write', async () => {
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) throw new Error('Choose a CSV or Excel file.');
    if (file.size > 5 * 1024 * 1024) throw new Error('The file is larger than 5 MB. Split it into parts.');
    let matrix: unknown[][];
    try {
      matrix = loadWorkbookMatrix(new Uint8Array(await file.arrayBuffer()), file.name, undefined, { keepBlankRows: true }).matrix as unknown[][];
    } catch {
      throw new Error('Could not read this file. Save it as .xlsx or .csv without a password, then choose it again.');
    }
    const table = reportTable(matrix);
    if (!table?.rows.length) throw new Error('The first sheet of this file has no rows under a heading.');
    if (table.rows.length > 5000) throw new Error('The report has more than 5,000 rows. Split it into parts.');
    return table;
  });
}
