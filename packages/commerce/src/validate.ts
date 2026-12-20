import { CommerceError, httpStatusFor } from './errors';
import { almostEqual, parseMoney, parseQty } from './money';
import type { MappingRow, OrderEventInput, OrderInput, ProductRecord } from './types';

export type ValidationIssue = {
  code: string;
  message: string;
  field?: string;
  blocking: boolean;
  /** total_mismatch only. */
  stated?: string;
  computed?: string;
};

export type ValidationResult = {
  ok: boolean;
  issues: ValidationIssue[];
  lineTotal: string;
  computedTotal: string;
  mapped: Array<{ sku: string; productId: string | null; quantity: number; unitPrice: number }>;
  warning: string;
};

export function validateOrderInput(
  input: OrderInput,
  opts: {
    currency: string;
    mappings: MappingRow[];
    products: ProductRecord[];
  },
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const push = (code: string, message: string, field?: string, blocking = true) => {
    issues.push({ code, message, field, blocking });
  };

  if (!input.externalId?.trim()) push('missing_external_id', 'Store order ID is required.', 'externalId');
  if (input.currency !== opts.currency) {
    push('currency_mismatch', `Store currency ${input.currency} does not match the connection currency ${opts.currency}.`, 'currency');
  }
  if (!input.customer?.name?.trim()) push('missing_customer', 'Customer name is required.', 'customer.name');
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    push('missing_lines', 'At least one line is required.', 'lines');
  }

  let lineNet = 0;
  let unreadable = false;
  const mapped: ValidationResult['mapped'] = [];
  const seenLines = new Set<string>();
  const lines = Array.isArray(input.lines) ? input.lines : [];
  lines.forEach((line, index) => {
    // "Line 1 (SKU-1)": staff and the website read which line and which field (Areloo issue 2).
    const label = `Line ${index + 1}${line.sku ? ` (${line.sku})` : ''}`;
    const at = (name: string) => `lines[${index}].${name}`;
    if (!line.externalLineId?.trim()) push('missing_line_id', `Each line needs an immutable store line ID; ${label.toLowerCase()} has none.`, at('externalLineId'));
    else if (seenLines.has(line.externalLineId)) push('duplicate_line_id', `Line ${line.externalLineId} is duplicated.`, at('externalLineId'));
    else seenLines.add(line.externalLineId);
    let qty = 0;
    let price = 0;
    try {
      qty = parseQty(line.quantity, `${label}: quantity`);
    } catch (e) {
      unreadable = true;
      push(/Fractional/.test(readable(e, '')) ? 'fractional_qty' : 'invalid_quantity', readable(e, `${label}: quantity could not be read.`), at('quantity'));
    }
    try {
      price = parseMoney(line.unitPrice, `${label}: unit price`);
    } catch (e) {
      unreadable = true;
      push('invalid_price', readable(e, `${label}: unit price could not be read.`), at('unitPrice'));
    }
    const tax = line.taxAmount ? moneyOr(line.taxAmount, `${label}: tax`, at('taxAmount'), push, () => (unreadable = true)) : 0;
    const discount = line.discountAmount ? moneyOr(line.discountAmount, `${label}: discount`, at('discountAmount'), push, () => (unreadable = true)) : 0;
    lineNet += qty * price - discount + tax;
    const mapping = opts.mappings.find((m) => m.sku === line.sku || m.externalProductId === line.sku);
    const product = mapping
      ? opts.products.find((p) => p.id === mapping.bookoneProductId)
      : opts.products.find((p) => p.sku === line.sku);
    if (!product) {
      push('unmapped_sku', `SKU ${line.sku} (line ${index + 1}) is not mapped to a BookOne product.`, at('sku'));
      mapped.push({ sku: line.sku, productId: null, quantity: qty, unitPrice: price });
    } else if (product.archived || !product.isActive) {
      push('archived_sku', `SKU ${line.sku} (line ${index + 1}) is archived in BookOne.`, at('sku'));
      mapped.push({ sku: line.sku, productId: product.id, quantity: qty, unitPrice: price });
    } else {
      mapped.push({ sku: line.sku, productId: product.id, quantity: qty, unitPrice: price });
    }
  });

  const markUnreadable = () => (unreadable = true);
  const shipping = input.shippingAmount ? moneyOr(input.shippingAmount, 'Shipping', 'shippingAmount', push, markUnreadable) : 0;
  const orderDiscount = input.discountAmount ? moneyOr(input.discountAmount, 'Order discount', 'discountAmount', push, markUnreadable) : 0;
  const orderTax = input.taxAmount ? moneyOr(input.taxAmount, 'Order tax', 'taxAmount', push, markUnreadable) : 0;
  let stated = 0;
  try {
    stated = parseMoney(input.total, 'Order total');
  } catch (e) {
    unreadable = true;
    push('invalid_total', readable(e, 'Order total could not be read.'), 'total');
  }
  const computed = lineNet + shipping - orderDiscount + orderTax;
  // A total compared with lines that could not be read says nothing (Areloo issue 1: "computed 0.00").
  if (!unreadable && stated && !almostEqual(stated, computed)) {
    issues.push({
      code: 'total_mismatch',
      message: `Stated total ${stated.toFixed(2)} does not match computed ${computed.toFixed(2)}.`,
      field: 'total',
      blocking: true,
      stated: stated.toFixed(2),
      computed: computed.toFixed(2),
    } as ValidationIssue);
  }
  if (input.payment?.status === 'failed') {
    issues.push({
      code: 'payment_failed',
      message: 'Payment failed. The order is received for review and will not post.',
      field: 'payment.status',
      blocking: false,
    });
  }

  return {
    ok: issues.every((i) => !i.blocking),
    issues,
    lineTotal: lineNet.toFixed(2),
    computedTotal: computed.toFixed(2),
    mapped,
    warning: 'Preview cannot guarantee stock at checkout. BookOne remaining quantity is checked when the order is accepted.',
  };
}

/** Our own validation message; anything else (a bug) becomes `fallback` so staff never read "a.trim is not a function". */
function readable(error: unknown, fallback: string): string {
  return error instanceof Error && (error as { code?: string }).code === 'VALIDATION' ? error.message : fallback;
}

function moneyOr(value: unknown, label: string, field: string, push: (code: string, message: string, field?: string) => void, onFail: () => void): number {
  try {
    return parseMoney(value, label);
  } catch (e) {
    onFail();
    push('invalid_amount', readable(e, `${label} could not be read.`), field);
    return 0;
  }
}

export function validateEvent(input: OrderEventInput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!input.externalEventId?.trim()) issues.push({ code: 'missing_event_id', message: 'External event ID is required.', field: 'externalEventId', blocking: true });
  if (!['paid', 'cancelled', 'fulfilled', 'refunded', 'payment_pending_verification', 'payment_failed', 'address_updated'].includes(input.kind)) {
    issues.push({ code: 'unsupported_event', message: `Event ${input.kind} is not supported in v1.`, field: 'kind', blocking: true });
  }
  if (input.kind === 'refunded' && !input.externalRefundId?.trim()) {
    issues.push({ code: 'missing_refund_id', message: 'Refund events need an immutable store refund ID.', field: 'externalRefundId', blocking: true });
  }
  if (input.kind === 'refunded' && input.restock) {
    if (!input.lines?.length) {
      issues.push({
        code: 'missing_refund_lines',
        message: 'Physical restock requires original line references and quantities.',
        field: 'lines',
        blocking: true,
      });
    } else {
      for (const line of input.lines) {
        if (!line.externalLineId?.trim()) {
          issues.push({
            code: 'missing_refund_line_id',
            message: 'Each restock line needs the original store line ID.',
            field: 'lines.externalLineId',
            blocking: true,
          });
        }
      }
    }
  }
  return issues;
}

export function fail(code: ConstructorParameters<typeof CommerceError>[0]['code'], message: string, details?: Record<string, unknown>): never {
  throw new CommerceError({
    code,
    message,
    httpStatus: httpStatusFor(code),
    details,
  });
}
