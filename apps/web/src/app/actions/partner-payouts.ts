'use server';

import { revalidatePath } from 'next/cache';
import { authUserIdForEmail, requireTenantContext } from '@bookone/auth';
import { partnerErrorText, writePartnerAudit } from '@/lib/partners';
import {
  approvePayoutRun,
  bookCommissionMonths,
  cancelPayoutRun,
  draftPayoutRun,
  markPayoutRunPaid,
  placeHold,
  recordReturnedTransfer,
  releaseHold,
  removePayoutLine,
  savePayoutSettings,
  secondApprovePayoutRun,
} from '@/lib/partner-payouts';

/**
 * Partner payout writes (docs/PARTNER_PROGRAMME_DESIGN.md 9.5-9.7; migration 104): Control Room → Partners → Payouts.
 * Only BookOne operators; the database keeps the rules (guard G26 part 4) and every step is in the partner audit.
 */
type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string };

const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();

async function operatorRun(action: string, fn: (op: { userId: string; operatorId: string }) => Promise<{ summary: string; message?: string; id?: string }>): Promise<Result> {
  try {
    const user = await requireTenantContext();
    if (user.platformRole !== 'super_admin' && user.role !== 'super_admin') throw new Error('Partner payouts are managed by BookOne operators.');
    const operatorId = (await authUserIdForEmail(user.email)) ?? `user:${user.id}`;
    const done = await fn({ userId: user.id, operatorId });
    await writePartnerAudit({ actorUserId: operatorId, action, summary: done.summary }).catch(() => undefined);
    revalidatePath('/control-room/partners', 'layout');
    revalidatePath('/hub', 'layout');
    return { ok: true, message: done.message, id: done.id };
  } catch (error) {
    return { ok: false, error: partnerErrorText(error) };
  }
}

export async function bookCommissionAction(): Promise<Result> {
  return operatorRun('partner.commission_booked', async ({ userId }) => {
    const run = await bookCommissionMonths(userId);
    const message = run.booked
      ? `${run.booked} month${run.booked === 1 ? '' : 's'} booked.${run.waiting.length ? ` Waiting: ${run.waiting.join(' ')}` : ''}`
      : run.waiting.length
        ? `Nothing booked. ${run.waiting.join(' ')}`
        : 'Every ended month is booked.';
    return { summary: `Commission booking: ${run.booked} booked, ${run.waiting.length} waiting`, message };
  });
}

export async function draftPayoutRunAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.payout_drafted', async ({ userId, operatorId }) => {
    const id = await draftPayoutRun(operatorId, field(fd, 'payDate'), userId);
    return { summary: `Payout run ${id.slice(0, 8)} drafted for ${field(fd, 'payDate')}`, id };
  });
}

export async function removePayoutLineAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.payout_line_removed', async () => {
    await removePayoutLine(field(fd, 'lineId'), field(fd, 'reason'));
    return { summary: `Payout line ${field(fd, 'lineId').slice(0, 8)} removed: ${field(fd, 'reason')}` };
  });
}

export async function approvePayoutRunAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.payout_approved', async ({ operatorId }) => {
    const { status } = await approvePayoutRun(field(fd, 'runId'), operatorId);
    return {
      summary: `Payout run ${field(fd, 'runId').slice(0, 8)} approved (${status})`,
      message: status === 'checked' ? 'Approved. The run is above the limit: a second operator approves it before it is paid.' : 'Approved. Download the bank file.',
    };
  });
}

export async function secondApprovePayoutRunAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.payout_second_approval', async ({ operatorId }) => {
    await secondApprovePayoutRun(field(fd, 'runId'), operatorId);
    return { summary: `Payout run ${field(fd, 'runId').slice(0, 8)} second approval` };
  });
}

export async function cancelPayoutRunAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.payout_cancelled', async ({ operatorId }) => {
    await cancelPayoutRun(field(fd, 'runId'), operatorId, field(fd, 'reason'));
    return { summary: `Payout run ${field(fd, 'runId').slice(0, 8)} cancelled: ${field(fd, 'reason')}` };
  });
}

export async function markPayoutRunPaidAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.payout_paid', async ({ userId, operatorId }) => {
    await markPayoutRunPaid(field(fd, 'runId'), operatorId, { bankReference: field(fd, 'bankReference'), paidOn: field(fd, 'paidOn') }, userId);
    return { summary: `Payout run ${field(fd, 'runId').slice(0, 8)} paid, bank reference ${field(fd, 'bankReference')}`, message: 'Paid. The supplier payments are in the billing company.' };
  });
}

export async function recordReturnedTransferAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.payout_returned', async ({ userId, operatorId }) => {
    await recordReturnedTransfer(field(fd, 'lineId'), operatorId, field(fd, 'reason'), userId);
    return { summary: `Payout line ${field(fd, 'lineId').slice(0, 8)} returned by the bank: ${field(fd, 'reason')}`, message: 'Recorded. The payment is reversed and payouts to this partner are on hold.' };
  });
}

export async function placeHoldAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.payout_hold', async ({ operatorId }) => {
    await placeHold(field(fd, 'partnerId'), operatorId, field(fd, 'reason'));
    return { summary: `Payouts held for partner ${field(fd, 'partnerId').slice(0, 8)}: ${field(fd, 'reason')}` };
  });
}

export async function releaseHoldAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.payout_hold_released', async ({ operatorId }) => {
    await releaseHold(field(fd, 'holdId'), operatorId, field(fd, 'note'));
    return { summary: `Payout hold ${field(fd, 'holdId').slice(0, 8)} released: ${field(fd, 'note')}` };
  });
}

export async function savePayoutSettingsAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.payout_settings', async ({ operatorId }) => {
    const s = { minimum: field(fd, 'minimum'), secondApprovalAbove: field(fd, 'secondApprovalAbove'), expenseAccountCode: field(fd, 'expenseAccountCode'), bankAccountCode: field(fd, 'bankAccountCode') };
    await savePayoutSettings(s, operatorId);
    return { summary: `Payout settings: minimum ${s.minimum}, second approval above ${s.secondApprovalAbove}, accounts ${s.expenseAccountCode}/${s.bankAccountCode}`, message: 'Saved.' };
  });
}
