import type { Tone } from './words';

/** Words of the services marketplace (docs/PARTNER_PROGRAMME_DESIGN.md section 12), shared by the ERP, the Hub and Control Room. */
export type ServiceSide = 'customer' | 'provider' | 'bookone';

export const SERVICE_KIND: Record<string, { label: string; hint: string }> = {
  fixed: { label: 'Fixed price', hint: 'One price for the whole service' },
  from: { label: 'From a price', hint: 'A starting price, then a quote' },
  quote: { label: 'By quote', hint: 'The customer describes the need and you quote' },
  subscription: { label: 'Every month', hint: 'One price a month, until it is stopped' },
};

export const LISTING_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: 'Not live yet', tone: 'neutral' },
  live: { label: 'Live', tone: 'success' },
  paused: { label: 'Paused', tone: 'warning' },
  removed: { label: 'Removed', tone: 'neutral' },
};

export const LISTING_VERSION_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  in_review: { label: 'BookOne is reviewing it', tone: 'info' },
  changes_requested: { label: 'Changes asked', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
};

export const CANCELLATION: Record<string, { label: string; text: string }> = {
  flexible: { label: 'Flexible', text: 'A full refund before work starts. After that you pay only for the part that is done.' },
  moderate: { label: 'Moderate', text: 'A full refund before work starts. After that, half of the price is refunded until delivery.' },
  strict: { label: 'Strict', text: 'A full refund before work starts. After that there is no refund, unless the work is not delivered or is not as described.' },
  custom: { label: 'Own words', text: '' },
};

export const PROVIDER_LANGUAGES = ['English', 'Sinhala', 'Tamil'];

/** An order's status in the words of the side that reads it. */
export function orderStatus(status: string, side: ServiceSide): { label: string; tone: Tone } {
  const you = (mine: ServiceSide, label: string, other: string): { label: string; tone: Tone } => (side === mine ? { label, tone: 'warning' } : { label: other, tone: 'info' });
  switch (status) {
    case 'requested':
      return you('provider', 'Send a quote', 'Waiting for a quote');
    case 'quoted':
      return you('customer', 'Answer the quote', 'Quote sent');
    case 'awaiting_payment':
      return you('customer', 'Pay the provider', 'Waiting for payment');
    case 'paid':
      return you('provider', 'Paid: start the work', 'Paid');
    case 'in_progress':
      return { label: 'In progress', tone: 'info' };
    case 'delivered':
      return you('customer', 'Delivered: accept it', 'Delivered');
    case 'accepted':
      return { label: 'Finished', tone: 'success' };
    case 'refunded':
      return { label: 'Refunded', tone: 'neutral' };
    default:
      return { label: 'Cancelled', tone: 'neutral' };
  }
}

/** Whose turn it is on an order; null when it is finished. */
export function orderTurn(status: string): ServiceSide | null {
  if (['requested', 'paid', 'in_progress'].includes(status)) return 'provider';
  if (['quoted', 'awaiting_payment', 'delivered'].includes(status)) return 'customer';
  return null;
}

export const CHARGE_STATUS: Record<string, { label: string; tone: Tone }> = {
  due: { label: 'To pay', tone: 'warning' },
  paid: { label: 'Paid', tone: 'success' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const QUOTE_STATUS: Record<string, { label: string; tone: Tone }> = {
  sent: { label: 'Waiting for an answer', tone: 'warning' },
  accepted: { label: 'Accepted', tone: 'success' },
  declined: { label: 'Declined', tone: 'neutral' },
  replaced: { label: 'Replaced', tone: 'neutral' },
  expired: { label: 'Ran out', tone: 'neutral' },
};

export const DISPUTE_REASON: Record<string, string> = {
  not_delivered: 'It was not delivered',
  not_as_described: 'It is not as described',
  late: 'It is late',
  unprofessional: 'The work is not professional',
  other: 'Something else',
};
export const DISPUTE_STATUS: Record<string, { label: string; tone: Tone }> = {
  open: { label: 'Waiting for the provider', tone: 'warning' },
  replied: { label: 'The provider answered', tone: 'info' },
  in_mediation: { label: 'BookOne is looking at it', tone: 'info' },
  decided: { label: 'Decided', tone: 'success' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};
export const DISPUTE_OUTCOME: Record<string, string> = {
  redo: 'The provider does the work again',
  refund_full: 'The provider refunds the whole price',
  refund_part: 'The provider refunds a part',
  rejected: 'The work was done as ordered',
};

/** One line of an order's history. */
export const ORDER_EVENT: Record<string, string> = {
  placed: 'Order placed',
  requested: 'Waiting for a new quote',
  quoted: 'Quote sent',
  quote_declined: 'Quote declined',
  quote_expired: 'Quote ran out',
  awaiting_payment: 'Quote accepted',
  extra_quoted: 'Extra work quoted',
  extra_accepted: 'Extra work accepted',
  part_paid: 'Part paid',
  paid: 'Paid',
  charge_paid: 'Paid',
  paid_too_much: 'Paid too much: the provider gives it back',
  in_progress: 'Work started',
  delivered: 'Delivered',
  accepted: 'Accepted',
  cancelled: 'Cancelled',
  refund: 'Refund given',
  refunded: 'Refunded in full',
  unpaid: 'Reminder: not paid yet',
  charge_overdue: 'A payment is late',
  answer_delivery: 'Reminder: accept the delivery or ask for changes',
  no_answer: 'The provider has not answered: you can cancel for a full refund',
  month_due: 'The next month is ready to pay',
  cancel_asked: 'The customer asked to cancel',
  charge_back: 'The bank took a card payment back',
  dispute_open: 'Dispute opened',
  dispute_replied: 'The provider answered the dispute',
  dispute_no_reply: 'The provider did not answer the dispute in time',
  dispute_in_mediation: 'BookOne looks at the dispute',
  dispute_decided: 'Dispute decided',
  dispute_withdrawn: 'Dispute withdrawn',
};

export const FEE_STATUS: Record<string, { label: string; tone: Tone }> = { open: { label: 'To pay', tone: 'warning' }, paid: { label: 'Paid', tone: 'success' } };

/** The price of a listing in words. Amounts come as "1000.00". */
export function servicePrice(l: { kind: string; price: string | null; vatRateBp: number }): string {
  if (l.kind === 'quote' || !l.price) return 'By quote';
  const amount = `LKR ${Number(l.price).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const vat = l.vatRateBp > 0 ? ' + VAT' : '';
  if (l.kind === 'from') return `From ${amount}${vat}`;
  return `${amount}${vat}${l.kind === 'subscription' ? ' a month' : ''}`;
}
