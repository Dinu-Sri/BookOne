/**
 * Commerce API v1: JSON types of request bodies, checked before anything is stored (Areloo end-to-end test, 2026-12-20).
 *
 * openapi.json types every amount and quantity as a string ("1", "23900.00"): a JSON number is refused with 422 and one
 * `invalid_field` issue per field, never converted (a float such as 0.1 + 0.2 cannot be turned back into the amount the website
 * meant). Unknown fields are ignored and `null` counts as "not sent" for optional fields, as before. Only types are checked here;
 * amounts that are strings but not money ("12.345") and business rules (unknown SKU, totals) stay order review reasons.
 */
import { fail } from './validate';

export type ShapeIssue = {
  code: 'invalid_field';
  /** Path in the request, e.g. `lines[0].quantity`. */
  field: string;
  message: string;
  /** What openapi.json says it is. */
  expected: string;
  /** The JSON type that arrived: number, boolean, object, array, null. */
  received: string;
};

type Kind = 'string' | 'money' | 'quantity' | 'boolean' | 'integer' | 'object' | 'array';
type Field = { kind: Kind; fields?: Spec; items?: Kind; itemFields?: Spec; values?: Kind };
type Spec = Record<string, Field | Kind>;

const EXAMPLE: Partial<Record<Kind, string>> = { money: '"1500.00"', quantity: '"1"', string: '"text"' };

const ADDRESS: Spec = {
  name: 'string',
  line1: 'string',
  line2: 'string',
  city: 'string',
  district: 'string',
  province: 'string',
  postalCode: 'string',
  country: 'string',
  phone: 'string',
};
const ATTACHMENT: Spec = { kind: 'string', url: 'string', fileName: 'string' };

export const ORDER_SHAPE: Spec = {
  externalId: 'string',
  currency: 'string',
  placedAt: 'string',
  sourceTimezone: 'string',
  sourceVersion: 'string',
  customer: { kind: 'object', fields: { name: 'string', email: 'string', phone: 'string' } },
  lines: {
    kind: 'array',
    items: 'object',
    itemFields: {
      externalLineId: 'string',
      sku: 'string',
      quantity: 'quantity',
      unitPrice: 'money',
      taxAmount: 'money',
      discountAmount: 'money',
      description: 'string',
      listPrice: 'money',
      bundleParentLineId: 'string',
      department: 'string',
    },
  },
  shippingAmount: 'money',
  discountAmount: 'money',
  taxAmount: 'money',
  total: 'money',
  payment: {
    kind: 'object',
    fields: { status: 'string', method: 'string', amount: 'money', externalRef: 'string', gatewayFee: 'money' },
  },
  status: 'string',
  displayNumber: 'string',
  channelCustomerId: 'string',
  customerId: 'string',
  customerGroup: 'string',
  shippingAddress: { kind: 'object', fields: ADDRESS },
  billingAddress: { kind: 'object', fields: ADDRESS },
  delivery: {
    kind: 'object',
    fields: { method: 'string', carrier: 'string', fee: 'money', weightGrams: 'integer', notes: 'string' },
  },
  reservationId: 'string',
  discounts: { kind: 'array', items: 'object', itemFields: { code: 'string', type: 'string', amount: 'money', description: 'string' } },
  fees: { kind: 'array', items: 'object', itemFields: { kind: 'string', amount: 'money' } },
  attachments: { kind: 'array', items: 'object', itemFields: ATTACHMENT },
  customerNote: 'string',
  marketing: { kind: 'object', values: 'string' },
};

export const EVENT_SHAPE: Spec = {
  externalEventId: 'string',
  kind: 'string',
  sourceVersion: 'string',
  effectiveAt: 'string',
  amount: 'money',
  restock: 'boolean',
  externalRefundId: 'string',
  lines: { kind: 'array', items: 'object', itemFields: { externalLineId: 'string', quantity: 'quantity', amount: 'money' } },
  attachment: { kind: 'object', fields: ATTACHMENT },
  externalRef: 'string',
  reason: 'string',
  shippingAddress: { kind: 'object', fields: ADDRESS },
};

export const RETURN_SHAPE: Spec = {
  externalReturnId: 'string',
  restock: 'boolean',
  effectiveAt: 'string',
  lines: {
    kind: 'array',
    items: 'object',
    itemFields: { externalLineId: 'string', quantity: 'quantity', reason: 'string', condition: 'string' },
  },
};

function jsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function fits(kind: Kind, value: unknown): boolean {
  switch (kind) {
    case 'string':
    case 'money':
    case 'quantity':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'object':
      return jsonType(value) === 'object';
    case 'array':
      return Array.isArray(value);
  }
}

function describe(kind: Kind): string {
  if (kind === 'money') return 'a string amount';
  if (kind === 'quantity') return 'a string quantity';
  if (kind === 'integer') return 'a whole number';
  if (kind === 'object') return 'an object';
  if (kind === 'array') return 'an array';
  return `a ${kind}`;
}

function issue(field: string, kind: Kind, value: unknown): ShapeIssue {
  const name = field.replace(/^.*\./, '').replace(/\[\d+\]$/, '');
  const example = EXAMPLE[kind];
  const hint =
    example && typeof value === 'number' ? `, e.g. ${kind === 'money' ? JSON.stringify(Number(value).toFixed(2)) : JSON.stringify(String(value))}` : example ? `, e.g. ${example}` : '';
  return {
    code: 'invalid_field',
    field,
    message: `${name} must be ${describe(kind)}${hint}. All amounts and quantities are JSON strings in v1.`,
    expected: kind === 'money' || kind === 'quantity' ? 'string' : kind,
    received: jsonType(value),
  };
}

function walk(spec: Spec, value: Record<string, unknown>, path: string, out: ShapeIssue[]) {
  for (const [key, raw] of Object.entries(spec)) {
    const field: Field = typeof raw === 'string' ? { kind: raw } : raw;
    const v = value[key];
    if (v === undefined || v === null) continue;
    const at = path ? `${path}.${key}` : key;
    if (!fits(field.kind, v)) {
      out.push(issue(at, field.kind, v));
      continue;
    }
    if (field.kind === 'object' && field.fields) walk(field.fields, v as Record<string, unknown>, at, out);
    if (field.kind === 'object' && field.values) {
      for (const [k, item] of Object.entries(v as Record<string, unknown>)) {
        if (item !== null && item !== undefined && !fits(field.values, item)) out.push(issue(`${at}.${k}`, field.values, item));
      }
    }
    if (field.kind === 'array') {
      (v as unknown[]).forEach((item, i) => {
        const itemAt = `${at}[${i}]`;
        if (field.items && !fits(field.items, item)) {
          out.push(issue(itemAt, field.items, item));
          return;
        }
        if (field.itemFields) walk(field.itemFields, item as Record<string, unknown>, itemAt, out);
      });
    }
  }
}

/** Every field whose JSON type differs from openapi.json (empty when the body is fine). */
export function shapeIssues(spec: Spec, body: unknown): ShapeIssue[] {
  if (jsonType(body) !== 'object') {
    return [{ code: 'invalid_field', field: '(body)', message: 'The request body must be a JSON object.', expected: 'object', received: jsonType(body) }];
  }
  const out: ShapeIssue[] = [];
  walk(spec, body as Record<string, unknown>, '', out);
  return out;
}

/** Refuse a body with the wrong JSON types: 422 VALIDATION, `details.issues` lists each field. Nothing is stored. */
export function assertShape(spec: Spec, body: unknown): void {
  const issues = shapeIssues(spec, body);
  if (!issues.length) return;
  const first = issues[0]!;
  fail('VALIDATION', issues.length === 1 ? `${first.field}: ${first.message}` : `${issues.length} fields have the wrong type; the first is ${first.field}: ${first.message}`, {
    issues,
  });
}
