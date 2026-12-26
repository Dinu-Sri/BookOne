/**
 * R2c: website orders through the commerce service (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.5). The in-memory store and a
 * recording posting port stand in for Postgres and `createCommercialDocumentWithUser`.
 */
import { describe, expect, it } from 'vitest';
import { MemoryCommerceStore } from '../src/memory-store';
import { CommerceService } from '../src/service';
import { emptyDelivery, type SiteDelivery } from '../src/site-builder';
import { readCheckout, sitePaymentMethods, type SiteCheckout } from '../src/storefront-checkout';
import type { Quote } from '../src/storefront-quote';
import type { PostingPort } from '../src/types';

const tenantId = '11111111-1111-1111-1111-111111111111';
const userId = '22222222-2222-2222-2222-222222222222';
const staffId = '55555555-5555-5555-5555-555555555555';
const TEA = '33333333-3333-3333-3333-333333333333';
const LOC = '44444444-4444-4444-4444-444444444444';
const operator = { tenantId, userId: staffId, canWrite: true };

const delivery: SiteDelivery = {
  ...emptyDelivery(),
  rules: [{ id: 'courier', kind: 'by_district', label: 'Courier', fees: { Kandy: '350.00' }, otherFee: '450.00' }],
  cod: true,
  bankTransfer: true,
};

type Posted = Parameters<PostingPort['postSalesInvoice']>[0];

async function make(opts: { stock?: string; postOn?: 'confirm' | 'placement'; fail?: string; vatOnDelivery?: boolean } = {}) {
  const store = new MemoryCommerceStore();
  store.seedProduct(
    { id: TEA, sku: 'TEA-1', name: 'Ceylon tea', unit: 'each', productType: 'physical', isActive: true, archived: false, sellPrice: '590.00', revision: 1 },
    { productId: TEA, sku: 'TEA-1', locationId: LOC, quantity: opts.stock ?? '5', revision: 1, asOf: new Date().toISOString(), stale: false },
  );
  store.catalog.vatRegistered = true;
  store.catalog.vatOnDelivery = opts.vatOnDelivery ?? false;
  const posts: Posted[] = [];
  const posting: PostingPort = {
    async postSalesInvoice(input) {
      if (opts.fail) throw new Error(opts.fail);
      posts.push(input);
      const level = store.stock[0]!;
      level.quantity = String(Number(level.quantity) - input.lines.reduce((s, l) => s + (l.productId ? l.quantity : 0), 0));
      return { documentId: `doc-${posts.length}`, documentNumber: `INV-${posts.length}` };
    },
    async postSalesReturn() {
      return { documentId: 'r', documentNumber: 'SR-1' };
    },
  };
  const service = new CommerceService(store, 'pepper', posting);
  const c = await service.createConnection({ tenantId, userId, canWrite: true }, { name: 'Lanka Tea', kind: 'custom_website', environment: 'live', locationId: LOC });
  const row = (await store.getConnection(tenantId, c.id))!;
  await store.updateConnection({ ...row, kind: 'bookone_site', brandId: 'brand-1' } as typeof row);
  await store.setChannelProducts(tenantId, c.id, [TEA], true);
  const actor = await service.siteActor(tenantId, c.id);
  const site = { id: 'site-1', name: 'lanka-tea', delivery: { ...delivery, postOn: opts.postOn ?? 'confirm' } };
  return { store, service, posts, connectionId: c.id, actor, site };
}

function checkout(total: string, over: Partial<SiteCheckout> = {}): SiteCheckout {
  return {
    checkoutId: 'chk_00000001',
    customer: { name: 'Nimal Perera', phone: '0771234567', email: null },
    address: { line1: '12 Temple Road', city: 'Kandy', district: 'Kandy' },
    note: null,
    deliveryRuleId: 'courier',
    payment: 'cod',
    lines: [{ productId: TEA, quantity: 2 }],
    clientTotal: total,
    ...over,
  };
}

// 2 × 590.00 = 1180.00; VAT 18% = 212.40; Kandy courier 350.00 → 1742.40
const TOTAL = '1742.40';
const NOW = new Date('2026-12-15T04:30:00.000Z');

describe('R2c: website orders', () => {
  it('quotes a cart from BookOne prices', async () => {
    const { service, actor } = await make();
    const q = await service.quoteSiteCart(actor, [{ productId: TEA, quantity: 2 }], delivery, { ruleId: 'courier', district: 'Kandy' });
    expect(q).toMatchObject({ ok: true, quote: { subtotal: '1180.00', vat: '212.40', deliveryFee: '350.00', total: TOTAL } });
  });

  it('places an order that waits for staff, holds its stock and keeps the quote', async () => {
    const { service, store, actor, site, posts, connectionId } = await make();
    const receipt = await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    expect(receipt).toMatchObject({ ok: true, orderNumber: 'LANKATEA-261215-0001', posted: false, payment: { method: 'cod', label: 'Cash on delivery' } });
    expect(posts).toHaveLength(0);
    const order = store.orders[0]!;
    expect(order).toMatchObject({ status: 'needs_review', reviewReason: 'Waiting for confirmation.', total: TOTAL, fulfilment: { stock: 'committed' } });
    expect((order.quote as unknown as Quote).total).toBe(TOTAL);
    expect(order.lines[0]).toMatchObject({ bookoneProductId: TEA, unitPrice: '590.00', quantity: '2' });
    expect(order.snapshot).toMatchObject({ shippingAmount: '350.00', taxAmount: '212.40', payment: { status: 'pending', method: 'cod' } });
    const inv = await service.inventory({ ...actor, scopes: ['inventory'] });
    expect(inv.items.find((i) => i.sku === 'TEA-1')).toMatchObject({ committed: '2', available: '3' });
    const list = await service.listWebOrders(operator, connectionId);
    expect(list[0]).toMatchObject({ externalId: 'LANKATEA-261215-0001', status: 'needs_review', stock: 'committed' });
  });

  it('numbers the next order of the day after the last', async () => {
    const { service, actor, site } = await make();
    await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    const second = await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL, { checkoutId: 'chk_00000002' }), now: NOW });
    expect(second).toMatchObject({ orderNumber: 'LANKATEA-261215-0002' });
  });

  it('makes one order from a double tap, and refuses the same checkout id with other details', async () => {
    const { service, store, actor, site } = await make();
    const first = await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    const again = await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    expect(again).toMatchObject({ orderNumber: first.orderNumber, replayed: true });
    expect(store.orders).toHaveLength(1);
    await expect(
      service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL, { customer: { name: 'Someone Else', phone: '0771234567', email: null } }), now: NOW }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('refuses a total the shopper was not shown and sends back BookOne’s price', async () => {
    const { service, store, actor, site } = await make();
    const err = await service.placeSiteOrder(actor, { site, checkout: checkout('1742.39'), now: NOW }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'PRICE_CHANGED', httpStatus: 409, details: { quote: { total: TOTAL } } });
    expect(store.orders).toHaveLength(0);
  });

  it('refuses more than is in stock, before writing anything', async () => {
    const { service, store, actor, site } = await make({ stock: '1' });
    const err = await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'INSUFFICIENT_STOCK', message: expect.stringMatching(/Ceylon tea \(1 left\)/) });
    expect(store.orders).toHaveLength(0);
  });

  it('refuses a product that is not on the website and a district it does not deliver to', async () => {
    const { service, store, actor, site, connectionId } = await make();
    await store.setChannelProducts(tenantId, connectionId, [TEA], false);
    await expect(service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW })).rejects.toMatchObject({ code: 'VALIDATION', message: /no longer sold here/ });
    await store.setChannelProducts(tenantId, connectionId, [TEA], true);
    const narrow = { ...site, delivery: { ...site.delivery, rules: [{ id: 'courier', kind: 'by_district' as const, label: 'Courier', fees: { Kandy: '350.00' }, otherFee: null }] } };
    await expect(
      service.placeSiteOrder(actor, { site: narrow, checkout: checkout(TOTAL, { address: { line1: '1 Main St', city: 'Jaffna', district: 'Jaffna' } }), now: NOW }),
    ).rejects.toMatchObject({ message: /does not deliver to Jaffna/ });
  });

  it('refuses orders while the website takes none (paused or closed)', async () => {
    const { service, store, site, connectionId } = await make();
    const row = (await store.getConnection(tenantId, connectionId))!;
    await store.updateConnection({ ...row, inboundPaused: true });
    const paused = await service.siteActor(tenantId, connectionId);
    await expect(service.placeSiteOrder(paused, { site, checkout: checkout(TOTAL), now: NOW })).rejects.toMatchObject({ code: 'INBOUND_PAUSED' });
  });

  it('posts the invoice from the quote when staff confirm, left open in receivables', async () => {
    const { service, store, actor, site, posts, connectionId } = await make();
    await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    const view = await service.confirmWebOrder(operator, connectionId, store.orders[0]!.id);
    expect(view).toMatchObject({ status: 'posted', documentNumber: 'INV-1', stock: 'consumed', reviewReason: null });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      lines: [{ productId: TEA, sku: 'TEA-1', description: 'Ceylon tea', quantity: 2, unitPrice: 590, discountAmount: 0 }],
      headerDiscount: 0,
      freightAmount: 350,
      paymentAccountCode: undefined,
      locationId: LOC,
      issueDate: '2026-12-15',
      idempotencyKey: `commerce:${connectionId}:LANKATEA-261215-0001`,
      order: { taxAmount: '212.40', total: TOTAL },
    });
    // The invoice is made by the person who confirmed it, on the website's brand.
    expect(posts[0]!.actor).toMatchObject({ userId: staffId, brandId: 'brand-1' });
    expect(store.orders[0]!.fulfilment).toMatchObject({ status: 'confirmed' });
    // Money is received in Sales → Receive payments, not here.
    await expect(service.markWebOrderPaid(operator, connectionId, store.orders[0]!.id)).rejects.toThrow(/Receive payments/);
  });

  it('posts at once when the website posts orders as they are placed', async () => {
    const { service, actor, site, posts } = await make({ postOn: 'placement' });
    const receipt = await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    expect(receipt).toMatchObject({ posted: true, status: 'Confirmed' });
    expect(posts).toHaveLength(1);
  });

  it('keeps an order waiting with the reason when posting fails, and its stock still held', async () => {
    const { service, store, actor, site, connectionId } = await make({ fail: 'Period is closed.' });
    await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    await expect(service.confirmWebOrder(operator, connectionId, store.orders[0]!.id)).rejects.toThrow(/Period is closed/);
    expect(store.orders[0]).toMatchObject({ status: 'needs_review', reviewReason: 'Period is closed.', documentId: null });
    expect(store.commitments.filter((c) => c.status === 'active')).toHaveLength(1);
  });

  it('gives back the stock of an order not confirmed in time, and holds it again on confirm', async () => {
    const { service, store, actor, site, connectionId, posts } = await make();
    await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    expect(await service.releaseStaleSiteHolds(actor, 48, NOW.getTime() + 47 * 3_600_000)).toBe(0);
    expect(await service.releaseStaleSiteHolds(actor, 48, NOW.getTime() + 48 * 3_600_000)).toBe(1);
    expect(store.orders[0]).toMatchObject({ status: 'needs_review', fulfilment: { stock: 'released' }, reviewReason: expect.stringMatching(/Not confirmed within 48 hours/) });
    expect(store.commitments.filter((c) => c.status === 'active')).toHaveLength(0);
    await service.confirmWebOrder(operator, connectionId, store.orders[0]!.id);
    expect(posts).toHaveLength(1);
    expect(store.orders[0]).toMatchObject({ status: 'posted' });
  });

  it('says what is short when a released order is confirmed after the stock sold', async () => {
    const { service, store, actor, site, connectionId } = await make({ stock: '2' });
    await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    await service.releaseStaleSiteHolds(actor, 48, NOW.getTime() + 49 * 3_600_000);
    store.stock[0]!.quantity = '1';
    await expect(service.confirmWebOrder(operator, connectionId, store.orders[0]!.id)).rejects.toThrow(/Not enough stock to confirm: Ceylon tea needs 2, 1 available/);
  });

  it('cancelling a waiting order gives its stock back', async () => {
    const { service, store, actor, site, connectionId, posts } = await make();
    await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    await service.cancelWebOrder(operator, connectionId, store.orders[0]!.id);
    expect(store.orders[0]!.status).toBe('cancelled');
    expect(store.commitments.filter((c) => c.status === 'active')).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });

  it('tracks an order only with its number and the phone it was placed with', async () => {
    const { service, actor, site } = await make();
    await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    const found = await service.trackSiteOrder(actor, 'lankatea-261215-0001', '+94 77 123 4567');
    expect(found).toMatchObject({ orderNumber: 'LANKATEA-261215-0001', stage: 'placed', total: TOTAL, payment: 'Cash on delivery', delivery: 'Courier' });
    expect(found).not.toHaveProperty('customer');
    await expect(service.trackSiteOrder(actor, 'LANKATEA-261215-0001', '0779999999')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(service.trackSiteOrder(actor, 'LANKATEA-261215-0001', '')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('acts only for website channels', async () => {
    const store = new MemoryCommerceStore();
    const service = new CommerceService(store, 'pepper', { postSalesInvoice: async () => ({ documentId: 'd', documentNumber: 'n' }), postSalesReturn: async () => ({ documentId: 'r', documentNumber: 'n' }) });
    const c = await service.createConnection({ tenantId, userId, canWrite: true }, { name: 'Woo', kind: 'woocommerce', environment: 'live', locationId: LOC });
    await expect(service.siteActor(tenantId, c.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  describe('VAT on the delivery fee (v2.70.0)', () => {
    // 2 × 590.00 + Kandy courier 350.00 = 1,530.00; VAT 18 % = 275.40; total 1,805.40.
    const WITH_VAT = '1805.40';

    it('quotes VAT on goods and fee when the company charges VAT on delivery', async () => {
      const { service, actor } = await make({ vatOnDelivery: true });
      const q = await service.quoteSiteCart(actor, [{ productId: TEA, quantity: 2 }], delivery, { ruleId: 'courier', district: 'Kandy' });
      expect(q).toMatchObject({ ok: true, quote: { vat: '275.40', total: WITH_VAT, vatOnDelivery: true } });
      expect(await service.siteShopInfo(actor)).toMatchObject({ vat: { registered: true, ratePercent: 18, onDelivery: true } });
    });

    it('posts the fee as a taxable delivery line on Delivery charges, with no freight', async () => {
      const { service, store, actor, site, posts, connectionId } = await make({ vatOnDelivery: true });
      await service.placeSiteOrder(actor, { site, checkout: checkout(WITH_VAT), now: NOW });
      const view = await service.confirmWebOrder(operator, connectionId, store.orders[0]!.id);
      expect(view).toMatchObject({ status: 'posted', stock: 'consumed' });
      expect(posts[0]).toMatchObject({
        lines: [
          { productId: TEA, quantity: 2, unitPrice: 590, discountAmount: 0 },
          { description: 'Delivery: Courier', quantity: 1, unitPrice: 350, discountAmount: 0, accountCode: '4050' },
        ],
        freightAmount: 0,
        order: { taxAmount: '275.40', total: WITH_VAT },
      });
      expect(posts[0]!.lines[1]!.productId).toBeUndefined();
      // Only the tea was held and taken out of stock.
      expect(store.stock[0]!.quantity).toBe('3');
    });

    it('keeps the fee as freight outside VAT when the setting is off', async () => {
      const { service, store, actor, site, posts, connectionId } = await make({ vatOnDelivery: false });
      await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
      await service.confirmWebOrder(operator, connectionId, store.orders[0]!.id);
      expect(posts[0]!.lines).toHaveLength(1);
      expect(posts[0]).toMatchObject({ freightAmount: 350, order: { taxAmount: '212.40' } });
    });

    it('posts an order by the quote it was placed with, even after the setting changes', async () => {
      const { service, store, actor, site, posts, connectionId } = await make({ vatOnDelivery: true });
      await service.placeSiteOrder(actor, { site, checkout: checkout(WITH_VAT), now: NOW });
      store.catalog.vatOnDelivery = false;
      await service.confirmWebOrder(operator, connectionId, store.orders[0]!.id);
      expect(posts[0]).toMatchObject({ freightAmount: 0, order: { taxAmount: '275.40', total: WITH_VAT } });
      expect(posts[0]!.lines).toHaveLength(2);
    });
  });
});

describe('R4: card payments on a website', () => {
  const CARD = { payment: 'payhere' as const, customer: { name: 'Nimal Perera', phone: '0771234567', email: 'nimal@example.com' } };
  const paid = (over: Partial<{ ref: string; amount: string; currency: string; test: boolean }> = {}) => ({ ref: 'PH-1', amount: TOTAL, currency: 'LKR', at: '2026-12-16T04:30:00.000Z', test: false, ...over });
  async function card(opts: Parameters<typeof make>[0] = {}) {
    const m = await make(opts);
    const site = { ...m.site, delivery: { ...m.site.delivery, card: true } };
    const row = (await m.store.getConnection(tenantId, m.connectionId))!;
    await m.store.updateConnection({ ...row, paymentSettings: { defaultAccountCode: null, methods: { payhere: '1210' }, seenMethods: [] } } as typeof row);
    await m.service.placeSiteOrder(m.actor, { site, checkout: checkout(TOTAL, CARD), now: NOW });
    return { ...m, site, order: () => m.store.orders[0]! };
  }

  it('is offered only while the website has a gateway, and needs an email', () => {
    const body = { checkoutId: 'chk_00000001', customer: CARD.customer, address: { line1: '1 Main St', city: 'Kandy', district: 'Kandy' }, deliveryRuleId: 'courier', payment: 'payhere', lines: [{ productId: TEA, quantity: 1 }], total: '940.00' };
    const read = (card: boolean, email: string | null) => readCheckout({ ...body, customer: { ...body.customer, email } }, { delivery: { ...delivery, card } });
    expect(read(false, 'a@b.lk')).toMatchObject({ ok: false, errors: { payment: 'Choose how to pay.' } });
    expect(read(true, null)).toMatchObject({ ok: false, errors: { email: expect.stringMatching(/card payment page/) } });
    expect(sitePaymentMethods({ ...delivery, card: true })).toContain('payhere');
    expect(sitePaymentMethods(delivery)).not.toContain('payhere');
  });
  it('waits for the money, even on a website that posts at once or when staff press Confirm', async () => {
    const m = await card({ postOn: 'placement' });
    expect(m.posts).toHaveLength(0);
    expect(m.order()).toMatchObject({ status: 'needs_review', reviewReason: expect.stringMatching(/Waiting for the card payment/), fulfilment: { stock: 'committed' } });
    await m.service.confirmWebOrder(operator, m.connectionId, m.order().id).catch(() => undefined);
    expect(m.posts).toHaveLength(0);
    expect(m.order().documentId ?? null).toBeNull();
  });
  it('posts once, into the clearing account and on the day of payment, when PayHere confirms', async () => {
    const m = await card();
    expect((await m.service.siteCardPaid(m.actor, m.order().id, paid())).outcome).toBe('booked');
    expect(m.posts).toHaveLength(1);
    expect(m.posts[0]).toMatchObject({ paymentAccountCode: '1210', issueDate: '2026-12-16' });
    expect(m.order()).toMatchObject({ settlementAccountCode: '1210', snapshot: { payment: { status: 'paid', externalRef: 'PH-1' } } });
    expect((await m.service.siteCardPaid(m.actor, m.order().id, paid())).outcome).toBe('booked');
    expect((await m.service.siteCardPaid(m.actor, m.order().id, paid({ ref: 'PH-2' }))).outcome).toBe('extra');
    expect(m.posts).toHaveLength(1);
  });
  it('never books a wrong amount, another currency or a test payment', async () => {
    for (const [over, outcome] of [[{ amount: '1742.39' }, 'wrong_amount'], [{ currency: 'USD' }, 'wrong_amount'], [{ test: true }, 'test']] as const) {
      const m = await card();
      expect((await m.service.siteCardPaid(m.actor, m.order().id, paid(over))).outcome).toBe(outcome);
      expect(m.posts).toHaveLength(0);
      expect(m.order().snapshot.payment?.status).toBe('pending');
    }
  });
  it('money for a cash order or a cancelled order is not booked', async () => {
    const { service, store, actor, site, posts } = await make();
    await service.placeSiteOrder(actor, { site, checkout: checkout(TOTAL), now: NOW });
    expect((await service.siteCardPaid(actor, store.orders[0]!.id, paid())).outcome).toBe('wrong_amount');
    const m = await card();
    await m.service.cancelWebOrder(operator, m.connectionId, m.order().id);
    expect((await m.service.siteCardPaid(m.actor, m.order().id, paid())).outcome).toBe('late');
    expect(posts.length + m.posts.length).toBe(0);
  });
  it('a paid order that cannot post waits with the reason, and staff can post it later', async () => {
    const opts = { fail: 'The period is locked.' as string | undefined };
    const m = await card(opts as { fail: string });
    expect((await m.service.siteCardPaid(m.actor, m.order().id, paid())).outcome).toBe('held');
    expect(m.order().reviewReason).toMatch(/Paid by card, but not posted\. .*period is locked/);
    opts.fail = undefined;
    await m.service.confirmWebOrder(operator, m.connectionId, m.order().id);
    expect(m.posts).toHaveLength(1);
    expect(m.posts[0]).toMatchObject({ paymentAccountCode: '1210' });
  });
  it('gives the stock of an unpaid order back after two hours, and keeps the stock of a cash order', async () => {
    const m = await card();
    await m.service.releaseStaleSiteHolds(m.actor, 48, NOW.getTime() + 119 * 60_000);
    expect(m.order().fulfilment?.stock).toBe('committed');
    await m.service.releaseStaleSiteHolds(m.actor, 48, NOW.getTime() + 121 * 60_000);
    expect(m.order().fulfilment?.stock).not.toBe('committed');
    expect(m.order().reviewReason).toMatch(/No card payment arrived within 2 hours/);
  });
});
