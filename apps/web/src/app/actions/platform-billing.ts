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
import {
  choosePlan,
  invoiceSettings,
  issueAiCreditInvoice,
  issueSubscriptionInvoice,
  markPaymentCleared,
  recordPlatformPayment,
  saveInvoiceSettings,
  saveResellerSettings,
  voidPlatformInvoice,
} from '@/lib/platform-invoices';
import { recordResellerPayment, runResellersOnce, voidResellerInvoice } from '@/lib/reseller-invoices';
import { paymentMethodLabel } from '@/lib/billing-words';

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
  revalidatePath('/company/subscription');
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

// ---------- BookOne invoices and payments (P0c, docs/PARTNER_PROGRAMME_DESIGN.md 6.12) ----------

const wholeDays = (fd: FormData, name: string) => {
  const raw = field(fd, name);
  if (!/^\d{1,3}$/.test(raw)) throw new Error('Days are whole numbers.');
  return Number.parseInt(raw, 10);
};

export async function saveInvoiceSettingsAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const billingTenantId = field(fd, 'billingTenantId') || null;
    if (billingTenantId && !UUID.test(billingTenantId)) throw new Error('Choose the billing company.');
    const reminderText = field(fd, 'reminderDays');
    const reminderDays = reminderText
      ? reminderText.split(/[,\s]+/).filter(Boolean).map((d) => {
          if (!/^\d{1,3}$/.test(d)) throw new Error('Reminders are days, separated by commas, for example 3, 7, 14.');
          return Number.parseInt(d, 10);
        })
      : [];
    const input = {
      billingTenantId,
      paymentTermsDays: wholeDays(fd, 'paymentTermsDays'),
      reminderDays,
      pastDueAfterDays: wholeDays(fd, 'pastDueAfterDays'),
      readOnlyAfterDays: wholeDays(fd, 'readOnlyAfterDays'),
      suspendedAfterDays: wholeDays(fd, 'suspendedAfterDays'),
      incomeAccountCode: field(fd, 'incomeAccountCode').slice(0, 20),
      bankAccountCode: field(fd, 'bankAccountCode').slice(0, 20),
      aiCreditAccountCode: field(fd, 'aiCreditAccountCode').slice(0, 20),
      howToPay: field(fd, 'howToPay').slice(0, 1000),
      actorUserId: actor.id,
    };
    await saveInvoiceSettings(input);
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId: null,
      action: 'billing.invoice_settings',
      summary: `Invoicing: ${input.paymentTermsDays} days to pay; reminders ${reminderDays.join(', ') || 'none'}; past due ${input.pastDueAfterDays}, read-only ${input.readOnlyAfterDays}, suspended ${input.suspendedAfterDays}`,
      meta: { ...input, actorUserId: undefined },
    });
    refresh();
  });
}

export async function issueInvoiceAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const subscriptionId = field(fd, 'subscriptionId');
    if (!UUID.test(subscriptionId)) throw new Error('Subscription not found.');
    const periodStart = field(fd, 'periodStart') || null;
    const issued = await issueSubscriptionInvoice({ subscriptionId, periodStart, actorUserId: actor.id });
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId: issued.tenantId,
      action: 'billing.invoice',
      summary: `Issued BookOne invoice ${issued.documentNumber}`,
      meta: { subscriptionId, invoiceId: issued.invoiceId, periodStart },
    });
    refresh(issued.tenantId);
  });
}

export async function recordPaymentAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const invoiceId = field(fd, 'invoiceId');
    if (!UUID.test(invoiceId)) throw new Error('Invoice not found.');
    const input = {
      invoiceId,
      amount: field(fd, 'amount'),
      method: field(fd, 'method'),
      receivedOn: field(fd, 'receivedOn'),
      reference: field(fd, 'reference'),
      operationKey: field(fd, 'operationKey'),
      actorUserId: actor.id,
    };
    const paid = await recordPlatformPayment(input);
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId: paid.tenantId,
      action: 'billing.payment',
      summary: `Payment of LKR ${input.amount} for ${paid.documentNumber} (${paymentMethodLabel(input.method)})`,
      meta: { invoiceId, amount: input.amount, method: input.method, receivedOn: input.receivedOn, reference: input.reference || null },
    });
    refresh(paid.tenantId);
  });
}

// ---------- Resellers (design 11.9): their wholesale invoices ----------

export async function saveResellerSettingsAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const s = {
      paymentDays: wholeDays(fd, 'paymentDays'),
      directAfterDays: wholeDays(fd, 'directAfterDays'),
      moveAfterDays: wholeDays(fd, 'moveAfterDays'),
      graceDays: wholeDays(fd, 'graceDays'),
    };
    await saveResellerSettings(s, actor.id);
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId: null,
      action: 'billing.reseller_settings',
      summary: `Resellers: ${s.paymentDays} days to pay; clients may leave after ${s.directAfterDays} days overdue and move after ${s.moveAfterDays}; first invoice after ${s.graceDays} days`,
      meta: s,
    });
    refresh();
  });
}

export async function recordResellerPaymentAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const invoiceId = field(fd, 'invoiceId');
    if (!UUID.test(invoiceId)) throw new Error('Invoice not found.');
    const input = {
      invoiceId,
      amount: field(fd, 'amount'),
      method: field(fd, 'method'),
      receivedOn: field(fd, 'receivedOn'),
      reference: field(fd, 'reference'),
      operationKey: field(fd, 'operationKey'),
      actorUserId: actor.id,
    };
    const paid = await recordResellerPayment(input);
    await writeBillingAudit({
      actorUserId: actor.id,
      tenantId: null,
      action: 'billing.reseller_payment',
      summary: `Payment of LKR ${input.amount} for wholesale invoice ${paid.documentNumber} (${paymentMethodLabel(input.method)})`,
      meta: { invoiceId, amount: input.amount, method: input.method, receivedOn: input.receivedOn, reference: input.reference || null },
    });
    refresh();
  });
}

/** What the billing job does for resellers, now: after a void, a missing price or a new billing company. */
export async function issueResellerInvoicesAction(_fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    if (!(await invoiceSettings()).billingTenantId) throw new Error('Choose the billing company first (Settings).');
    const { invoices, failures } = await runResellersOnce();
    await writeBillingAudit({ actorUserId: actor.id, tenantId: null, action: 'billing.reseller_run', summary: `Wholesale invoices issued: ${invoices}${failures.length ? `; ${failures.length} not done` : ''}`, meta: { invoices, failures } });
    refresh();
    if (failures.length) throw new Error(`Not done: ${failures.map((f) => f.replace(/^[^:]*: /, '')).join('; ')}`);
  });
}

export async function voidResellerInvoiceAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const invoiceId = field(fd, 'invoiceId');
    if (!UUID.test(invoiceId)) throw new Error('Invoice not found.');
    const reason = field(fd, 'reason');
    const { documentNumber } = await voidResellerInvoice({ invoiceId, reason, actorUserId: actor.id });
    await writeBillingAudit({ actorUserId: actor.id, tenantId: null, action: 'billing.reseller_invoice_void', summary: `Wholesale invoice ${documentNumber} voided: ${reason}`, meta: { invoiceId, reason } });
    refresh();
  });
}

export async function markPaymentClearedAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const paymentId = field(fd, 'paymentId');
    if (!UUID.test(paymentId)) throw new Error('Payment not found.');
    const clearedOn = field(fd, 'clearedOn');
    const { tenantId } = await markPaymentCleared({ paymentId, clearedOn });
    await writeBillingAudit({ actorUserId: actor.id, tenantId, action: 'billing.payment_cleared', summary: `Payment cleared on ${clearedOn}`, meta: { paymentId, clearedOn } });
    refresh(tenantId);
  });
}

export async function voidInvoiceAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const actor = await requireOperator();
    const invoiceId = field(fd, 'invoiceId');
    if (!UUID.test(invoiceId)) throw new Error('Invoice not found.');
    const reason = field(fd, 'reason').slice(0, 300);
    const { tenantId } = await voidPlatformInvoice({ invoiceId, reason, actorUserId: actor.id });
    await writeBillingAudit({ actorUserId: actor.id, tenantId, action: 'billing.invoice_void', summary: `Voided a BookOne invoice: ${reason}`, meta: { invoiceId, reason } });
    refresh(tenantId);
  });
}

/**
 * Buys AI credit packs (Settings → Subscription → AI credits; design 6.7): a BookOne invoice is issued now and the credits are
 * added when it is paid. The company's owner or an admin may buy (an operator too); a partner never buys for a client. Works in
 * a read-only company, because it changes only BookOne's records and BookOne's own books.
 */
export async function buyAiCreditsAction(fd: FormData): Promise<Result & { documentNumber?: string }> {
  let documentNumber: string | undefined;
  const result = await run(async () => {
    const user = await requireTenantContext();
    const operator = user.platformRole === 'super_admin' || user.role === 'super_admin';
    if (user.externalGrantId) throw new Error("Only the company's own people buy AI credits.");
    if (!operator && user.role !== 'owner' && user.role !== 'admin') throw new Error("Only the company's owner or an admin can buy AI credits.");
    const packCode = field(fd, 'pack');
    const quantity = Number.parseInt(field(fd, 'quantity') || '1', 10);
    const issued = await issueAiCreditInvoice({ tenantId: user.tenantId, packCode, quantity, actorUserId: user.id, asOperator: false });
    documentNumber = issued.documentNumber;
    await writeBillingAudit({
      actorUserId: user.id,
      tenantId: user.tenantId,
      action: 'ai_credits.buy',
      summary: `Ordered ${quantity} × ${productLabel(packCode)}; invoice ${issued.documentNumber} issued`,
      meta: { packCode, quantity, invoiceId: issued.invoiceId },
    });
    refresh(user.tenantId);
  });
  return result.ok ? { ok: true, documentNumber } : result;
}

/**
 * The company's owner chooses monthly or yearly (Settings → Subscription): the first invoice is issued now. Works in a
 * read-only company too (an ended trial), because it changes only BookOne's records and BookOne's own books.
 */
export async function choosePlanAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const user = await requireTenantContext();
    const operator = user.platformRole === 'super_admin' || user.role === 'super_admin';
    if (!operator && user.role !== 'owner') throw new Error('Only the company\'s owner can choose the plan.');
    const period = field(fd, 'period') === 'year' ? 'year' : 'month';
    const issued = await choosePlan({ tenantId: user.tenantId, period, actorUserId: null });
    await writeBillingAudit({
      actorUserId: user.id,
      tenantId: user.tenantId,
      action: 'subscription.choose_plan',
      summary: `Chose ${period === 'year' ? 'yearly' : 'monthly'} billing; invoice ${issued.documentNumber} issued`,
      meta: { period, invoiceId: issued.invoiceId },
    });
    refresh(user.tenantId);
  });
}
