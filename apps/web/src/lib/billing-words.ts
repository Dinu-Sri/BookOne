/**
 * Words for BookOne's own billing (docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.11), shared by Control Room, the company's
 * Subscription page and the banner, so a status always reads the same way. No server-only imports.
 */

export const SUBSCRIPTION_STATUSES = [
  'trial',
  'active',
  'past_due',
  'read_only',
  'paused',
  'suspended',
  'cancelled',
  'complimentary',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** Statuses an operator can set by hand in P0b (trial only starts once, with a new company). */
export const OPERATOR_SUBSCRIPTION_STATUSES = ['active', 'past_due', 'read_only', 'paused', 'suspended', 'cancelled', 'complimentary'] as const;

/** Reasons an operator can give; guard G26 accepts exactly these (and trial_ended, set by the billing job). */
export const SUBSCRIPTION_REASONS = [
  'billing',
  'owner_request',
  'operator',
  'abuse',
  'paused',
  'cancelled',
  'existing_customer',
  'partner_demo',
  'bookone_internal',
  'promotion',
] as const;

/** Which reasons make sense for each status the operator picks. */
export function reasonsFor(status: string): readonly string[] {
  if (status === 'complimentary') return ['partner_demo', 'existing_customer', 'bookone_internal', 'promotion'];
  if (status === 'paused') return ['paused', 'owner_request', 'operator'];
  if (status === 'cancelled') return ['cancelled', 'owner_request', 'operator', 'billing'];
  if (status === 'read_only' || status === 'suspended') return ['billing', 'owner_request', 'operator', 'abuse'];
  return [];
}

export function statusNeedsReason(status: string): boolean {
  return reasonsFor(status).length > 0;
}

const STATUS_LABELS: Record<string, string> = {
  trial: 'Free trial',
  active: 'Active',
  past_due: 'Payment due',
  read_only: 'Read-only',
  paused: 'Paused',
  suspended: 'Suspended',
  cancelled: 'Cancelled',
  complimentary: 'Complimentary',
};

export function subscriptionStatusLabel(status: string | null | undefined): string {
  if (!status) return 'No subscription';
  return STATUS_LABELS[status] ?? status.replace(/_/g, ' ');
}

/** Badge tone for a status: what the company can do, in colour as support for the words. */
export function subscriptionStatusTone(status: string | null | undefined): 'success' | 'warning' | 'danger' | 'neutral' | 'info' {
  if (status === 'active' || status === 'complimentary') return 'success';
  if (status === 'trial') return 'info';
  if (status === 'past_due' || status === 'read_only' || status === 'paused') return 'warning';
  if (status === 'suspended' || status === 'cancelled') return 'danger';
  return 'neutral';
}

/** What a status lets the company do, in one plain sentence (design 6.10). */
export function subscriptionStatusMeaning(status: string | null | undefined): string {
  switch (status) {
    case 'trial':
      return 'Everything works until the trial ends; then the company becomes read-only until it subscribes.';
    case 'active':
      return 'Everything works.';
    case 'past_due':
      return 'Everything works; a payment is due.';
    case 'read_only':
      return 'People can sign in, see, print and export, but change nothing.';
    case 'paused':
      return 'Paused: read-only until it resumes.';
    case 'suspended':
      return 'Nobody can open the books; the owner can still sign in to export.';
    case 'cancelled':
      return 'Cancelled: read-only; the data is kept.';
    case 'complimentary':
      return 'Everything works, free of charge, until BookOne changes it.';
    default:
      return 'No subscription yet: everything works.';
  }
}

const REASON_LABELS: Record<string, string> = {
  billing: 'Unpaid BookOne invoice',
  trial_ended: 'Trial ended',
  owner_request: "Owner's request",
  operator: 'BookOne decision',
  abuse: 'Breach of the terms of use',
  paused: 'Paused by the owner',
  cancelled: 'Cancelled',
  existing_customer: 'Customer before billing started',
  partner_demo: 'Partner learning or demo company',
  bookone_internal: "BookOne's own company",
  promotion: 'Promotion',
};

export function subscriptionReasonLabel(reason: string | null | undefined): string {
  if (!reason) return '';
  return REASON_LABELS[reason] ?? reason.replace(/_/g, ' ');
}

const PRODUCT_LABELS: Record<string, string> = {
  licence: 'BookOne licence',
  extra_company: 'Extra company',
  extra_website: 'Extra brand website',
  ai_pack_small: 'AI credits, small pack',
  ai_pack_medium: 'AI credits, medium pack',
  ai_pack_large: 'AI credits, large pack',
};

export function productLabel(code: string): string {
  return PRODUCT_LABELS[code] ?? code.replace(/_/g, ' ');
}

export function periodLabel(period: string): string {
  if (period === 'month') return 'a month';
  if (period === 'year') return 'a year';
  return 'once';
}

export function audienceLabel(audience: string): string {
  return audience === 'wholesale' ? 'Partner (wholesale)' : 'Public';
}

/**
 * "7500.00" → "LKR 7,500.00", from the database's numeric text (no floating point on prices).
 */
export function formatPriceText(amount: string | null | undefined): string {
  const text = String(amount ?? '').trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return text ? `LKR ${text}` : '';
  const whole = match[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = (match[3] ?? '').padEnd(2, '0');
  return `LKR ${match[1]}${whole}.${cents}`;
}

/** A price typed by an operator: digits with at most two decimals. Returns the normalised text or null. */
export function parsePriceInput(raw: string): string | null {
  const text = raw.replace(/[,\s]/g, '').replace(/^LKR/i, '');
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(text)) return null;
  return text;
}

/** Whole days from now until a moment (negative once it has passed). */
export function daysUntil(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return null;
  return Math.ceil((at - now.getTime()) / 86_400_000);
}

// ---------- BookOne invoices and payments (P0c) ----------

export const PAYMENT_METHODS = ['bank_transfer', 'cheque', 'card', 'cash'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

const METHOD_LABELS: Record<string, string> = { bank_transfer: 'Bank transfer', cheque: 'Cheque', card: 'Card', cash: 'Cash' };
export function paymentMethodLabel(method: string): string {
  return METHOD_LABELS[method] ?? method;
}

const PAYMENT_KIND_LABELS: Record<string, string> = { payment: 'Payment', refund: 'Refund', chargeback: 'Chargeback', credit: 'Credit note' };
export function paymentKindLabel(kind: string): string {
  return PAYMENT_KIND_LABELS[kind] ?? kind;
}

const INVOICE_STATUS_LABELS: Record<string, string> = { open: 'Unpaid', paid: 'Paid', void: 'Void' };
export function invoiceStatusLabel(status: string, daysOverdue = 0, paidAmount?: string): string {
  if (status === 'open' && daysOverdue > 0) return `Overdue ${daysOverdue} day${daysOverdue === 1 ? '' : 's'}`;
  if (status === 'open' && paidAmount && /[1-9]/.test(paidAmount)) return 'Part paid';
  return INVOICE_STATUS_LABELS[status] ?? status;
}
export function invoiceStatusTone(status: string, daysOverdue = 0): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'paid') return 'success';
  if (status === 'void') return 'neutral';
  return daysOverdue > 0 ? 'danger' : 'warning';
}

/** What dunning last did: "Reminder (7 days)", "Made past due", ... */
export function dunningStepLabel(step: string | null | undefined): string {
  if (!step) return '';
  const reminder = /^reminder_(\d+)$/.exec(step);
  if (reminder) return `Reminder sent (${reminder[1]} days)`;
  return { past_due: 'Made past due', read_only: 'Made read-only', suspended: 'Suspended', direct_open: 'Clients may leave', moved: 'Clients moved' }[step] ?? step;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-01" → "1 Dec 2026" (no time zone involved). */
export function longDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  if (!m) return String(iso ?? '');
  return `${String(parseInt(m[3]!, 10))} ${MONTHS[parseInt(m[2]!, 10) - 1] ?? m[2]} ${m[1]}`;
}

/** "1 Dec 2026 to 31 Dec 2026" for a period whose end is the first day after it. */
export function periodSpan(start: string | null, endExclusive: string | null): string {
  if (!start || !endExclusive) return '';
  const end = new Date(`${endExclusive}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() - 1);
  return `${longDate(start)} to ${longDate(end.toISOString().slice(0, 10))}`;
}
