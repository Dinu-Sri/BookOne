/**
 * Commerce API v1 intake fixes from the Areloo end-to-end test (2026-12-20; CHG-20261220-commerce-api-intake).
 * 1 wrong JSON types refused before storage; 2 plain review reasons; 3 events on held orders wait and apply once after posting;
 * 4 machine-readable reasons; 5 a corrected order replaces a held one.
 */
import { describe, expect, it } from 'vitest';
import { CommerceError } from '../src/errors';
import { MemoryCommerceStore } from '../src/memory-store';
import { reasonFromText, REVIEW_REASON_CODES, reviewReasonsOf } from '../src/review-reasons';
import { COMMERCE_OPENAPI } from '../src/openapi';
import { shapeIssues, ORDER_SHAPE } from '../src/request-shape';
import { CommerceService } from '../src/service';
import type { OrderInput, PostedDocument, PostingPort } from '../src/types';

const tenantId = '11111111-1111-1111-1111-111111111111';
const userId = '22222222-2222-2222-2222-222222222222';
const productId = '33333333-3333-3333-3333-333333333333';
const locationId = '44444444-4444-4444-4444-444444444444';
const operator = { tenantId, userId, canWrite: true };

function order(id: string, over: Partial<OrderInput> = {}): OrderInput {
  return {
    externalId: id,
    currency: 'LKR',
    placedAt: '2026-12-20T10:00:00.000Z',
    customer: { name: 'Areloo learner' },
    lines: [{ externalLineId: `${id}-1`, sku: 'ARELOO-COURSE', quantity: '1', unitPrice: '23900.00', description: 'Course A' }],
    total: '23900.00',
    payment: { status: 'paid', method: 'payhere', amount: '23900.00', gatewayFee: '717.00' },
    ...over,
  };
}

async function make(opts: { posting?: boolean; postError?: Error } = {}) {
  const store = new MemoryCommerceStore();
  store.seedProduct(
    { id: productId, sku: 'ARELOO-COURSE', name: 'Course', unit: 'each', productType: 'service', isActive: true, archived: false, sellPrice: '23900.00', revision: 1 },
    { productId, sku: 'ARELOO-COURSE', locationId, quantity: '100', revision: 1, asOf: new Date().toISOString(), stale: false },
  );
  const posts: PostedDocument[] = [];
  const returns: Array<PostedDocument & { amount: number }> = [];
  const posting: PostingPort = {
    async postSalesInvoice() {
      if (opts.postError) throw opts.postError;
      const doc = { documentId: `doc-${posts.length + 1}`, documentNumber: `INV-${posts.length + 1}` };
      posts.push(doc);
      return doc;
    },
    async postSalesReturn(input) {
      const doc = { documentId: `ret-${returns.length + 1}`, documentNumber: `SR-${returns.length + 1}`, amount: input.amount };
      returns.push(doc);
      return doc;
    },
  };
  const service = new CommerceService(store, 'pepper', posting);
  const connection = await service.createConnection(operator, { name: 'Areloo', kind: 'custom_website', environment: 'sandbox', locationId });
  if (opts.posting) await service.updateConnection(operator, connection.id, { postingMode: 'posting' });
  const issued = await service.issueCredential(operator, connection.id);
  const actor = await service.authenticate(`Bearer ${issued.token}`);
  return { store, service, actor, connection, posts, returns };
}

async function refusal(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(CommerceError);
    return e as CommerceError;
  }
  throw new Error('expected a refusal');
}

describe('issue 1: amounts and quantities must be JSON strings', () => {
  const cases: Array<[string, (o: OrderInput) => unknown]> = [
    ['lines[0].quantity', (o) => ((o.lines[0] as unknown as Record<string, unknown>).quantity = 1)],
    ['lines[0].unitPrice', (o) => ((o.lines[0] as unknown as Record<string, unknown>).unitPrice = 23900)],
    ['lines[0].taxAmount', (o) => ((o.lines[0] as unknown as Record<string, unknown>).taxAmount = 0)],
    ['total', (o) => ((o as unknown as Record<string, unknown>).total = 23900)],
    ['payment.amount', (o) => ((o.payment as unknown as Record<string, unknown>).amount = 23900)],
    ['payment.gatewayFee', (o) => ((o.payment as unknown as Record<string, unknown>).gatewayFee = 717)],
    ['shippingAmount', (o) => ((o as unknown as Record<string, unknown>).shippingAmount = 350)],
    ['fees[0].amount', (o) => ((o as unknown as Record<string, unknown>).fees = [{ kind: 'shipping', amount: 350 }])],
  ];

  for (const [field, spoil] of cases) {
    it(`refuses ${field} sent as a number with 422 on /orders and /orders/validate, storing nothing`, async () => {
      const { service, actor, store } = await make({ posting: true });
      const body = order('ARL-NUM');
      spoil(body);
      const submitted = await refusal(service.submitOrder(actor, body, 'k-num'));
      expect(submitted.httpStatus).toBe(422);
      expect(submitted.code).toBe('VALIDATION');
      const issues = (submitted.details as { issues: Array<{ code: string; field: string; message: string; received: string }> }).issues;
      expect(issues).toEqual([expect.objectContaining({ code: 'invalid_field', field, received: 'number' })]);
      expect(issues[0]!.message).toMatch(/must be a string/);
      expect(submitted.message).not.toMatch(/trim|is not a function/);
      expect(store.orders).toHaveLength(0);

      const validated = await refusal(service.validateOrder(actor, body));
      expect(validated.httpStatus).toBe(422);
      expect(validated.details).toEqual(submitted.details);
    });
  }

  it('names every wrong field at once and gives the string to send', () => {
    const body = order('ARL-2') as unknown as Record<string, unknown>;
    (body.lines as Array<Record<string, unknown>>)[0]!.quantity = 1;
    body.total = 1500;
    const issues = shapeIssues(ORDER_SHAPE, body);
    expect(issues.map((i) => i.field)).toEqual(['lines[0].quantity', 'total']);
    expect(issues[0]!.message).toContain('e.g. "1"');
    expect(issues[1]!.message).toContain('e.g. "1500.00"');
    expect(shapeIssues(ORDER_SHAPE, { ...order('ARL-3'), marketing: { utm: 'x' }, unknownField: 5 })).toEqual([]);
    expect(shapeIssues(ORDER_SHAPE, { ...order('ARL-4'), delivery: { weightGrams: 750, fee: '350.00' } })).toEqual([]);
    expect(shapeIssues(ORDER_SHAPE, { ...order('ARL-5'), taxAmount: null })).toEqual([]);
    expect(shapeIssues(ORDER_SHAPE, [])[0]).toMatchObject({ field: '(body)', received: 'array' });
  });

  it('posts an order with text values and passes the total check', async () => {
    const { service, actor, posts } = await make({ posting: true });
    const receipt = await service.submitOrder(actor, order('ARL-OK'), 'k-ok');
    expect(receipt).toMatchObject({ status: 'posted', reviewReason: null, reviewReasons: [] });
    expect(posts).toHaveLength(1);
    expect((await service.validateOrder(actor, order('ARL-OK2'))).ok).toBe(true);
  });

  it('refuses events and returns with numbers too', async () => {
    const { service, actor } = await make({ posting: true });
    await service.submitOrder(actor, order('ARL-EV'), 'k-ev');
    const e = await refusal(
      service.applyEvent(actor, 'ARL-EV', { externalEventId: 'ev-1', externalRefundId: 'rf-1', kind: 'refunded', effectiveAt: '2026-12-20T11:00:00Z', amount: 100 as unknown as string }),
    );
    expect(e.details).toMatchObject({ issues: [{ field: 'amount', code: 'invalid_field' }] });
    const r = await refusal(service.createReturn(actor, 'ARL-EV', { externalReturnId: 'r-1', lines: [{ externalLineId: 'ARL-EV-1', quantity: 1 as unknown as string }] }));
    expect(r.details).toMatchObject({ issues: [{ field: 'lines[0].quantity' }] });
  });
});

describe('issues 2 and 4: plain reasons, each with a code', () => {
  it('a stored order from before the fix shows "Line 1: quantity", not a JavaScript error or a 0.00 total', async () => {
    const { service, actor, store, connection } = await make({ posting: true });
    // As ARL-NQ3DSNAY was stored on staging: quantity as a JSON number.
    const bad = order('ARL-OLD') as unknown as Record<string, unknown>;
    (bad.lines as Array<Record<string, unknown>>)[0]!.quantity = 1;
    await store.insertOrder({
      id: 'old-1', tenantId, connectionId: connection.id, externalId: 'ARL-OLD', status: 'needs_review',
      reviewReason: 'a.trim is not a function Stated total 23900.00 does not match computed 0.00.', currency: 'LKR', total: '23900.00',
      payloadHash: 'x', snapshot: bad as unknown as OrderInput, sourceVersion: null, sourceTimezone: null, placedAt: '2026-12-20T10:00:00.000Z',
      documentId: null, documentNumber: null, lastAppliedVersion: null, createdAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z',
      lines: [{ id: 'l1', externalLineId: 'ARL-OLD-1', sku: 'ARELOO-COURSE', bookoneProductId: productId, quantity: '1', unitPrice: '23900.00', taxAmount: '0', discountAmount: '0', restockedQty: '0', refundedAmount: '0' }],
    });
    const after = await service.retryReviewOrder(operator, connection.id, 'old-1');
    expect(after.status).toBe('needs_review');
    expect(after.reviewReason).toMatch(/^Line 1 \(ARELOO-COURSE\): quantity must be a JSON string/);
    expect(after.reviewReason).not.toMatch(/trim|computed 0\.00/);
    expect(after.reviewReasons).toEqual([expect.objectContaining({ code: 'invalid_quantity', field: 'lines[0].quantity' })]);
    expect(actor.connectionId).toBe(connection.id);
  });

  it('lists several reasons separately with codes and the numbers behind them', async () => {
    const { service, actor } = await make({ posting: true });
    const receipt = await service.submitOrder(
      actor,
      order('ARL-MIX', { currency: 'USD', lines: [{ externalLineId: 'm-1', sku: 'NOPE', quantity: '1', unitPrice: '100.00' }], total: '150.00' }),
      'k-mix',
    );
    expect(receipt.status).toBe('needs_review');
    expect(receipt.reviewReason!.split(' | ')).toHaveLength(3);
    expect(receipt.reviewReasons.map((r) => r.code)).toEqual(['currency_mismatch', 'unmapped_sku', 'total_mismatch']);
    expect(receipt.reviewReasons[1]).toMatchObject({ sku: 'NOPE', field: 'lines[0].sku' });
    expect(receipt.reviewReasons[2]).toMatchObject({ stated: '150.00', computed: '100.00', field: 'total' });
  });

  it('says posting_preview for a connection in preview, on the receipt and on GET', async () => {
    const { service, actor } = await make({ posting: false });
    const receipt = await service.submitOrder(actor, order('ARL-PREV'), 'k-prev');
    expect(receipt.reviewReasons).toEqual([expect.objectContaining({ code: 'posting_preview' })]);
    const got = await service.getOrder(actor, 'ARL-PREV');
    expect(got.reviewReasons).toEqual(receipt.reviewReasons);
  });

  it('keeps an internal posting error out of the reason', async () => {
    const { service, actor } = await make({ posting: true, postError: new TypeError("Cannot read properties of undefined (reading 'id')") });
    const receipt = await service.submitOrder(actor, order('ARL-BUG'), 'k-bug');
    expect(receipt.status).toBe('needs_review');
    expect(receipt.reviewReason).toMatch(/^BookOne could not post the invoice: an internal error/);
    expect(receipt.reviewReason).not.toMatch(/Cannot read properties/);
    expect(receipt.reviewReasons[0]!.code).toBe('posting_failed');
  });

  it('reads reasons written before the fix, and unknown texts as other', () => {
    expect(reviewReasonsOf('Oversell under async stock policy. | Refund arrived before its order was posted.').map((r) => r.code)).toEqual([
      'stock_unavailable',
      'refund_waiting',
    ]);
    expect(reasonFromText('Period is closed.').code).toBe('other');
    expect(reviewReasonsOf(null)).toEqual([]);
  });
});

describe('issue 3: events on an order that is not posted', () => {
  const refund = { externalEventId: 'ARL-LEU-refund', externalRefundId: 'ARL-LEU-refund', kind: 'refunded' as const, effectiveAt: '2026-12-20T12:00:00Z', amount: '23900.00', reason: 'Refund: learner asked' };

  it('shows a refund on a held order as waiting, books nothing, then books it once after the order posts', async () => {
    const { service, actor, connection, posts, returns } = await make({ posting: false });
    await service.submitOrder(actor, order('ARL-LEU'), 'k-leu');
    const receipt = await service.applyEvent(actor, 'ARL-LEU', refund);
    expect(receipt.status).toBe('needs_review');
    expect(receipt.reviewReasons.map((r) => r.code)).toEqual(['posting_preview', 'refund_waiting']);
    expect(receipt.reviewReasons[1]).toMatchObject({ amount: '23900.00' });
    expect(returns).toHaveLength(0);

    const staff = (await service.listWebOrders(operator, connection.id))[0]!;
    expect(staff.events).toEqual([
      expect.objectContaining({ externalEventId: 'ARL-LEU-refund', kind: 'refunded', status: 'waiting', amount: '23900.00', reason: 'Refund: learner asked', receivedAt: expect.any(String) }),
    ]);
    expect((await service.getOrder(actor, 'ARL-LEU')).events[0]).toMatchObject({ status: 'waiting' });

    // The same event again changes nothing.
    await service.applyEvent(actor, 'ARL-LEU', refund);
    expect(returns).toHaveLength(0);

    // Staff turn posting on and retry: the invoice, then the refund, exactly once.
    await service.updateConnection(operator, connection.id, { postingMode: 'posting' });
    const posted = await service.retryReviewOrder(operator, connection.id, staff.id);
    expect(posts).toHaveLength(1);
    expect(returns).toHaveLength(1);
    expect(returns[0]!.amount).toBe(23900);
    expect(posted).toMatchObject({ status: 'refunded', reviewReasons: [] });
    expect((await service.getOrder(actor, 'ARL-LEU')).events[0]).toMatchObject({ status: 'applied' });

    const again = await service.applyEvent({ ...actor, postingMode: 'posting' }, 'ARL-LEU', refund);
    expect(again.status).toBe('refunded');
    expect(returns).toHaveLength(1);
  });

  it('drops a waiting refund when staff cancel the held order', async () => {
    const { service, actor, connection, posts, returns } = await make({ posting: false });
    await service.submitOrder(actor, order('ARL-CAN'), 'k-can');
    await service.applyEvent(actor, 'ARL-CAN', { ...refund, externalEventId: 'c-rf', externalRefundId: 'c-rf' });
    const staff = (await service.listWebOrders(operator, connection.id))[0]!;
    await service.cancelWebOrder(operator, connection.id, staff.id);
    const view = (await service.listWebOrders(operator, connection.id))[0]!;
    expect(view.status).toBe('cancelled');
    expect(view.events.find((e) => e.externalEventId === 'c-rf')).toMatchObject({ status: 'superseded' });
    expect(posts).toHaveLength(0);
    expect(returns).toHaveLength(0);
  });

  it('refuses a refund larger than the order and keeps the order as it was', async () => {
    const { service, actor, returns } = await make({ posting: false });
    await service.submitOrder(actor, order('ARL-BIG'), 'k-big');
    const e = await refusal(service.applyEvent(actor, 'ARL-BIG', { ...refund, externalEventId: 'b-rf', externalRefundId: 'b-rf', amount: '99999.00' }));
    expect(e.httpStatus).toBe(422);
    const got = await service.getOrder(actor, 'ARL-BIG');
    expect(got.reviewReasons.map((r) => r.code)).toEqual(['posting_preview']);
    expect(returns).toHaveLength(0);
  });
});

describe('issue 5: a corrected order', () => {
  it('replaces a held order sent again with the same externalId and a new Idempotency-Key', async () => {
    const { service, actor, store } = await make({ posting: true });
    const wrong = order('ARL-FIX', { total: '25000.00' });
    const held = await service.submitOrder(actor, wrong, 'k-fix-1');
    expect(held.reviewReasons.map((r) => r.code)).toEqual(['total_mismatch']);
    const id = store.orders[0]!.id;

    // Same key with another body: refused, as before.
    const reused = await refusal(service.submitOrder(actor, order('ARL-FIX'), 'k-fix-1'));
    expect(reused.httpStatus).toBe(409);

    const fixed = await service.submitOrder(actor, order('ARL-FIX'), 'k-fix-2');
    expect(fixed).toMatchObject({ status: 'posted', replaced: true, reviewReasons: [] });
    expect(store.orders).toHaveLength(1);
    expect(store.orders[0]).toMatchObject({ id, total: '23900.00', status: 'posted' });
  });

  it('refuses to replace a posted order with 409 and says why', async () => {
    const { service, actor } = await make({ posting: true });
    await service.submitOrder(actor, order('ARL-DONE'), 'k-done-1');
    const e = await refusal(service.submitOrder(actor, order('ARL-DONE', { customer: { name: 'Someone else' } }), 'k-done-2'));
    expect(e.httpStatus).toBe(409);
    expect(e.details).toMatchObject({ reason: 'order_posted', status: 'posted', documentNumber: 'INV-1' });
  });
});

describe('openapi.json (1.5.0) matches what the API sends', () => {
  it('lists every review reason code and the INTERNAL error', () => {
    const schemas = COMMERCE_OPENAPI.components.schemas as unknown as Record<string, { properties: Record<string, { enum?: string[] }> }>;
    expect(schemas.ReviewReason!.properties.code!.enum).toEqual([...REVIEW_REASON_CODES]);
    expect(schemas.Error!.properties.code!.enum).toEqual(expect.arrayContaining(['INTERNAL', 'ACCOUNT_BLOCKED', 'PRICE_CHANGED']));
    expect(schemas.OrderReceipt!.properties.reviewReasons).toBeDefined();
    expect(schemas.OrderView!.properties.events).toBeDefined();
  });
});
