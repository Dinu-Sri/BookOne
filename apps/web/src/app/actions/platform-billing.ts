'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantContext } from '@bookone/auth';
import { productLabel, subscriptionReasonLabel, subscriptionStatusLabel } from '@/lib/billing-words';
import {
  addPrice,
  saveBillingSettings,
  setBillingPeriod,
  setSubscriptionStatus,
  setTrialEnd,
  startSubscription,
  writeBillingAudit,
} from '@/lib/platform-billing';

/**
 * Control Room → Billing and Companies → Subscription (P0b, docs/PARTNER_PROGRAMME_DESIGN.md 6.11). Super admin only;
 * every change is in Control Room's audit, and the database keeps the subscription history itself (guard G26).
 */
type Result = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireOperator() {
  const user = await requireTenantContext();
  if (user.platformRole !== 'super_admin' && user.role !== 'super_admin') throw new Error('Billing is restricted to BookOne operators.');
  return user;
}

const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();

function refresh(tenantId?: string | null) {
  revalidatePath('/control-room/billing');
  if (tenantId) revalidatePath(`/control-room/companies/${tenantId}`);
}

async function run(fn: () => Promise<void>): Promise<Result> {
  try {
    await fn();
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not save.';
    // A guard (G26) refusal reads as the database wrote it; keep it plain.
    return { ok: false, error: message.replace(/^COREGUARD G26:\s*/, '') };
  }
}

export async function setSubscriptionStatusAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const subscriptionId = field(fd, 'subscriptionId');
    if (!UUID.test(subscriptionId)) throw new Error('Subscription not found.');
    const status = field(fd, 'status');
    const reason = field(fd, 'reason') || null;
    const note = field(fd, 'note').slice(0, 500);
    const { tenantId, from } = await setSubscriptionStatus({ subscriptionId, status, reason, note, actorUserId: actor.id });
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId,
      action: 'subscription.status',
      summary: `Subscription ${subscriptionStatusLabel(from)} → ${subscriptionStatusLabel(status)}${reason ? ` (${subscriptionReasonLabel(reason)})` : ''}`,
      meta: { subscriptionId, from, to: status, reason, note: note || null },
    });
    refresh(tenantId);
  });
}

export async function setTrialEndAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const subscriptionId = field(fd, 'subscriptionId');
    if (!UUID.test(subscriptionId)) throw new Error('Subscription not found.');
    const endsOn = field(fd, 'endsOn');
    const { tenantId } = await setTrialEnd({ subscriptionId, endsOn });
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId,
      action: 'subscription.trial_end',
      summary: `Trial now ends on ${endsOn}`,
      meta: { subscriptionId, endsOn },
    });
    refresh(tenantId);
  });
}

export async function setBillingPeriodAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const subscriptionId = field(fd, 'subscriptionId');
    if (!UUID.test(subscriptionId)) throw new Error('Subscription not found.');
    const period = field(fd, 'period');
    const { tenantId } = await setBillingPeriod({ subscriptionId, period });
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId,
      action: 'subscription.period',
      summary: `Billed ${period === 'year' ? 'yearly' : 'monthly'}`,
      meta: { subscriptionId, period },
    });
    refresh(tenantId);
  });
}

export async function startSubscriptionAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const tenantId = field(fd, 'tenantId');
    if (!UUID.test(tenantId)) throw new Error('Company not found.');
    const kind = field(fd, 'kind') === 'complimentary' ? 'complimentary' : 'trial';
    const reason = field(fd, 'reason') || null;
    const note = field(fd, 'note').slice(0, 500);
    await startSubscription({ tenantId, kind, reason, note, actorUserId: actor.id });
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId,
      action: 'subscription.start',
      summary: kind === 'trial' ? 'Started a free trial' : `Made complimentary (${subscriptionReasonLabel(reason)})`,
      meta: { kind, reason, note: note || null },
    });
    refresh(tenantId);
  });
}

export async function addPriceAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const input = {
      productCode: field(fd, 'productCode'),
      audience: field(fd, 'audience'),
      period: field(fd, 'period'),
      amount: field(fd, 'amount'),
      effectiveFrom: field(fd, 'effectiveFrom'),
      note: field(fd, 'note').slice(0, 300),
      actorUserId: actor.id,
    };
    await addPrice(input);
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId: null,
      action: 'billing.price',
      summary: `New price: ${productLabel(input.productCode)}, ${input.audience}, ${input.period}, LKR ${input.amount} from ${input.effectiveFrom}`,
      meta: { productCode: input.productCode, audience: input.audience, period: input.period, amount: input.amount, effectiveFrom: input.effectiveFrom, note: input.note || null },
    });
    refresh();
  });
}

export async function saveBillingSettingsAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const trialDays = Number.parseInt(field(fd, 'trialDays'), 10);
    const vatPercent = field(fd, 'vatPercent');
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(vatPercent)) throw new Error('Enter the VAT rate as a percentage, for example 18.');
    const [whole, cents = ''] = vatPercent.split('.');
    const vatRateBp = Number.parseInt(whole!, 10) * 100 + Number.parseInt(cents.padEnd(2, '0'), 10);
    await saveBillingSettings({ trialDays, vatRateBp, actorUserId: actor.id });
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId: null,
      action: 'billing.settings',
      summary: `Trial ${trialDays} days; VAT ${vatPercent} %`,
      meta: { trialDays, vatRateBp },
    });
    refresh();
  });
}
