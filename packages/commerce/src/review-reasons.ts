/**
 * Why an order is held (Areloo end-to-end test, 2026-12-20, issues 2 and 4).
 *
 * `commerce_orders.review_reason` keeps the reasons as text, one after another with " | " between them (QA-1126-21). Every one
 * of them is written by BookOne, so the API and the order screen read them back into a list, each with a stable code a website
 * can act on (`reviewReasons` in OrderReceipt). A text this file does not know becomes `other`. Internal errors (a TypeError from
 * a bug) never become a reason: staff see a plain sentence and the error goes to the server log.
 */

export const REVIEW_REASON_CODES = [
  'posting_preview',
  'total_mismatch',
  'invalid_quantity',
  'invalid_amount',
  'unmapped_sku',
  'archived_sku',
  'currency_mismatch',
  'missing_field',
  'duplicate_line_id',
  'tax_not_representable',
  'stock_unavailable',
  'payment_pending',
  'payment_failed',
  'payment_slip_uploaded',
  'refund_waiting',
  'fulfilment_waiting',
  'event_not_booked',
  'event_invalid',
  'posting_failed',
  'waiting_confirmation',
  'stock_released',
  'no_quote',
  'other',
] as const;

export type ReviewReasonCode = (typeof REVIEW_REASON_CODES)[number];

export type ReviewReason = {
  code: ReviewReasonCode;
  message: string;
  /** Request field the reason is about, e.g. `lines[0].quantity` (validation reasons). */
  field?: string;
  /** total_mismatch: the order's total and the total of its lines, shipping, discount and tax. */
  stated?: string;
  computed?: string;
  sku?: string;
  /** refund_waiting: the refund's amount. */
  amount?: string;
};

export const REASON_SEPARATOR = ' | ';

type Rule = { code: ReviewReasonCode; re: RegExp; extra?: (m: RegExpExecArray) => Partial<ReviewReason> };

const lineField = (m: RegExpExecArray, name: string) => (m[1] ? { field: `lines[${Number(m[1]) - 1}].${name}` } : {});

const RULES: Rule[] = [
  { code: 'posting_preview', re: /^Connection posting is in preview/ },
  { code: 'total_mismatch', re: /^Stated total (-?\d+(?:\.\d+)?) does not match computed (-?\d+(?:\.\d+)?)/, extra: (m) => ({ field: 'total', stated: m[1], computed: m[2] }) },
  { code: 'invalid_quantity', re: /^Line (\d+)\b[^:]*: quantity/, extra: (m) => lineField(m, 'quantity') },
  { code: 'invalid_quantity', re: /^Quantity for / },
  { code: 'invalid_amount', re: /^Line (\d+)\b[^:]*: (unit price|tax|discount)/, extra: (m) => ({ ...lineField(m, m[2] === 'unit price' ? 'unitPrice' : m[2] === 'tax' ? 'taxAmount' : 'discountAmount') }) },
  { code: 'invalid_amount', re: /^(Order total|Shipping|Order discount|Order tax|Unit price for|Refund amount)/ },
  { code: 'unmapped_sku', re: /^SKU (.+?) (?:\(line (\d+)\) )?is not mapped/, extra: (m) => ({ sku: m[1], ...(m[2] ? { field: `lines[${Number(m[2]) - 1}].sku` } : {}) }) },
  { code: 'archived_sku', re: /^SKU (.+?) (?:\(line (\d+)\) )?is archived/, extra: (m) => ({ sku: m[1], ...(m[2] ? { field: `lines[${Number(m[2]) - 1}].sku` } : {}) }) },
  { code: 'currency_mismatch', re: /^Store currency/, extra: () => ({ field: 'currency' }) },
  { code: 'missing_field', re: /^(Store order ID is required|Customer name is required|At least one line is required|Each line needs)/ },
  { code: 'duplicate_line_id', re: /^Line .+ is duplicated/ },
  { code: 'tax_not_representable', re: /^Store tax amounts cannot be represented/ },
  { code: 'stock_unavailable', re: /^(Oversell|Paid order cannot be accepted: stock unavailable|Not enough stock|Stock ran out)/ },
  { code: 'payment_pending', re: /^Payment is pending/ },
  { code: 'payment_failed', re: /^Payment failed/ },
  { code: 'payment_slip_uploaded', re: /^Bank slip uploaded/ },
  { code: 'refund_waiting', re: /^Refunded by the website \(([\d.]+)\)/, extra: (m) => ({ amount: m[1] }) },
  { code: 'refund_waiting', re: /^Refund arrived before its order was posted/ },
  { code: 'fulfilment_waiting', re: /^(Fulfilled by the website before|Fulfilment arrived before)/ },
  { code: 'event_not_booked', re: /^(Refund|Cancellation) was not booked in BookOne/ },
  { code: 'event_invalid', re: /^(Refund line|Physical restock requires|Unsupported lifecycle event)/ },
  { code: 'posting_failed', re: /^BookOne could not post/ },
  { code: 'waiting_confirmation', re: /^Waiting for confirmation/ },
  { code: 'stock_released', re: /^Not confirmed within/ },
  { code: 'no_quote', re: /has no price quote/ },
];

/** One reason, with its code, from its text. */
export function reasonFromText(message: string): ReviewReason {
  for (const rule of RULES) {
    const m = rule.re.exec(message);
    if (m) return { code: rule.code, message, ...(rule.extra ? rule.extra(m) : {}) };
  }
  return { code: 'other', message };
}

/** The order's reasons as a list (empty when it has none). */
export function reviewReasonsOf(reviewReason: string | null | undefined): ReviewReason[] {
  return (reviewReason ?? '')
    .split(REASON_SEPARATOR)
    .map((part) => part.trim())
    .filter(Boolean)
    .map(reasonFromText);
}

/** Several reasons as the text kept on the order. */
export function joinReasons(messages: string[]): string | null {
  const unique = [...new Set(messages.map((m) => m.trim()).filter(Boolean))];
  return unique.length ? unique.join(REASON_SEPARATOR) : null;
}

/** A bug in BookOne, not something staff or the website can fix. */
export function isInternalError(error: unknown): boolean {
  return error instanceof TypeError || error instanceof ReferenceError || error instanceof SyntaxError || error instanceof RangeError || !(error instanceof Error);
}

/**
 * What staff may read about an error: BookOne's own messages as they are; an internal error becomes `fallback` and is logged
 * with the order for support.
 */
export function staffMessage(error: unknown, fallback: string, context?: Record<string, unknown>): string {
  if (!isInternalError(error) && error instanceof Error && error.message.trim()) return error.message.trim();
  console.error('[commerce] internal error', { ...context, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
  return fallback;
}
