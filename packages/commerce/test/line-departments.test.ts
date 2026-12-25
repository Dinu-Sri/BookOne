import { describe, expect, it } from 'vitest';
import { CommerceError } from '../src/errors';
import { MemoryCommerceStore } from '../src/memory-store';
import { COMMERCE_OPENAPI } from '../src/openapi';
import { CommerceService } from '../src/service';
import type { InvoicePostLine, OrderInput, PostingPort } from '../src/types';

/** Departments on website orders (roadmap item 14 DP3): one per line by its code; unknown or archived is refused and nothing is stored. */
const tenantId = '11111111-1111-1111-1111-111111111111';
const userId = '22222222-2222-2222-2222-222222222222';
const productId = '33333333-3333-3333-3333-333333333333';
const locationId = '44444444-4444-4444-4444-444444444444';
const operator = { tenantId, userId, canWrite: true };

const order = (id: string, lines: Partial<OrderInput['lines'][number]>[]): OrderInput => {
  const all = lines.map((l, i) => ({ externalLineId: `${id}-${i + 1}`, sku: 'LAMP', quantity: '1', unitPrice: '1000.00', ...l }));
  const total = all.reduce((sum, l) => sum + Number(l.unitPrice) - Number(l.discountAmount ?? 0), 0).toFixed(2);
  return { externalId: id, currency: 'LKR', placedAt: '2026-12-20T10:00:00.000Z', customer: { name: 'Nimal' }, lines: all, total, payment: { status: 'paid', method: 'payhere', amount: total } };
};

async function make() {
  const store = new MemoryCommerceStore();
  store.seedProduct(
    { id: productId, sku: 'LAMP', name: 'Lamp', unit: 'each', productType: 'physical', isActive: true, archived: false, sellPrice: '1000.00', revision: 1 },
    { productId, sku: 'LAMP', locationId, quantity: '100', revision: 1, asOf: new Date().toISOString(), stale: false },
  );
  const posted: InvoicePostLine[][] = [];
  const posting: PostingPort = {
    async postSalesInvoice(input) {
      posted.push(input.lines);
      return { documentId: `doc-${posted.length}`, documentNumber: `INV-${posted.length}` };
    },
    async postSalesReturn() {
      throw new Error('not used');
    },
  };
  const service = new CommerceService(store, 'pepper', posting);
  const connection = await service.createConnection(operator, { name: 'Shop', kind: 'custom_website', environment: 'sandbox', locationId });
  await service.updateConnection(operator, connection.id, { postingMode: 'posting' });
  const actor = await service.authenticate(`Bearer ${(await service.issueCredential(operator, connection.id)).token}`);
  return { store, service, actor, posted };
}

describe('departments on website orders', () => {
  it('posts each line to the department its code names, in any letter case, and leaves the others to the usual one', async () => {
    const { store, service, actor, posted } = await make();
    store.departments = new Map([['workshop', 'dep-w'], ['sales', 'dep-s']]);
    await service.submitOrder(actor, order('A1', [{ department: 'WORKSHOP' }, { department: ' Sales ' }, {}, { department: null }]), 'key-a1');
    expect(posted[0]!.map((l) => l.departmentId)).toEqual(['dep-w', 'dep-s', undefined, undefined]);
  });

  it('refuses an unknown department with 422 and one issue per line, stores nothing, and takes the corrected order', async () => {
    const { store, service, actor, posted } = await make();
    store.departments = new Map([['sales', 'dep-s']]);
    const bad = order('A2', [{ department: 'sales' }, { department: 'Kitchen' }, { department: 'Attic' }]);
    for (const attempt of [service.submitOrder(actor, bad, 'key-a2'), service.validateOrder(actor, bad)]) {
      const error = (await attempt.then(() => null, (e: unknown) => e)) as CommerceError;
      expect(error).toBeInstanceOf(CommerceError);
      expect(error.httpStatus).toBe(422);
      expect((error.details as { issues: { field: string; code: string }[] }).issues.map((i) => [i.field, i.code])).toEqual([['lines[1].department', 'unknown_department'], ['lines[2].department', 'unknown_department']]);
    }
    expect(await store.getOrderByExternalId(tenantId, actor.connectionId, 'A2')).toBeNull();
    await service.submitOrder(actor, order('A2', [{ department: 'sales' }]), 'key-a2');
    expect(posted).toHaveLength(1);
  });

  it('refuses a department while the company does not track them', async () => {
    const { service, actor } = await make();
    await expect(service.submitOrder(actor, order('A3', [{ department: 'Sales' }]), 'key-a3')).rejects.toThrow(/not a department in use/);
  });

  it('keeps the discount and description of each line when one product is on two lines', async () => {
    const { service, actor, posted } = await make();
    await service.submitOrder(actor, order('A4', [{ discountAmount: '100.00', description: 'Red' }, { description: 'Blue' }]), 'key-a4');
    expect(posted[0]!.map((l) => [l.description, l.discountAmount])).toEqual([['Red', 100], ['Blue', 0]]);
  });

  it('is in openapi.json', () => {
    expect(JSON.stringify(COMMERCE_OPENAPI)).toContain('"department":{"type":["string","null"]');
  });
});
