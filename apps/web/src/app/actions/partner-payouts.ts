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
import { approveAdjustment, clearFraudFinding, confirmFraudFinding, proposeAdjustment, rejectAdjustment, runFraudScan } from '@/lib/partner-review';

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
    const s = { minimum: field(fd, 'minimum'), secondApprovalAbove: field(fd, 'secondApprovalAbove'), expenseAccountCode: field(fd, 'expenseAccountCode'), supportAccountCode: field(fd, 'supportAccountCode'), bankAccountCode: field(fd, 'bankAccountCode') };
    await savePayoutSettings(s, operatorId);
    return { summary: `Payout settings: minimum ${s.minimum}, second approval above ${s.secondApprovalAbove}, accounts ${s.expenseAccountCode}/${s.supportAccountCode}/${s.bankAccountCode}`, message: 'Saved.' };
  });
}

// ---------- Fraud review and commission adjustments (migration 105) ----------

export async function clearFraudFindingAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.fraud_cleared', async ({ operatorId }) => {
    const r = await clearFraudFinding(field(fd, 'findingId'), operatorId, field(fd, 'note'));
    return {
      summary: `Fraud finding ${field(fd, 'findingId').slice(0, 8)} cleared for partner ${r.partner.slice(0, 8)}: ${field(fd, 'note')}`,
      message: r.released ? 'Cleared. The hold is released.' : 'Cleared.',
    };
  });
}

export async function confirmFraudFindingAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.fraud_confirmed', async ({ operatorId }) => {
    const r = await confirmFraudFinding(field(fd, 'findingId'), operatorId, field(fd, 'note'));
    return {
      summary: `Fraud finding ${field(fd, 'findingId').slice(0, 8)} confirmed for partner ${r.partner.slice(0, 8)}: ${field(fd, 'note')}`,
      message: 'Confirmed. The referral ends and payouts stay on hold. Take back commission with an adjustment.',
    };
  });
}

export async function runFraudScanAction(): Promise<Result> {
  return operatorRun('partner.fraud_scan', async () => {
    const found = await runFraudScan();
    return { summary: `Fraud scan: ${found} new`, message: found ? `${found} new finding${found === 1 ? '' : 's'}.` : 'Nothing new found.' };
  });
}

export async function proposeAdjustmentAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.adjustment_proposed', async ({ operatorId }) => {
    const input = { partnerId: field(fd, 'partnerId'), attributionId: field(fd, 'attributionId') || null, amount: field(fd, 'amount'), reason: field(fd, 'reason'), programme: field(fd, 'programme') === 'support' ? ('support' as const) : ('referral' as const) };
    if (!input.partnerId) throw new Error('Choose the partner.');
    const id = await proposeAdjustment(input, operatorId);
    return { summary: `Adjustment ${id.slice(0, 8)} proposed: LKR ${input.amount} (${input.programme}) for partner ${input.partnerId.slice(0, 8)}: ${input.reason}`, message: 'Proposed. Another operator approves it.', id };
  });
}

export async function approveAdjustmentAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.adjustment_approved', async ({ operatorId }) => {
    const r = await approveAdjustment(field(fd, 'id'), operatorId);
    return { summary: `Adjustment ${field(fd, 'id').slice(0, 8)} approved: LKR ${r.amount} for partner ${r.partner.slice(0, 8)}`, message: 'Approved. It counts in this month’s commission.' };
  });
}

export async function rejectAdjustmentAction(fd: FormData): Promise<Result> {
  return operatorRun('partner.adjustment_rejected', async ({ operatorId }) => {
    await rejectAdjustment(field(fd, 'id'), operatorId, field(fd, 'note'));
    return { summary: `Adjustment ${field(fd, 'id').slice(0, 8)} rejected: ${field(fd, 'note')}`, message: 'Rejected.' };
  });
}
