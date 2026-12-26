import { corrupt } from '../clean-company';
import { detector } from '../detector';
import { FULL, pay, paySql, usdInvoice, type Fx } from './fx-plant';

type H = Parameters<typeof usdInvoice>[0];
const seen = new Map<string, Fx>();
const plant = (work: (h: H, d: Fx) => Promise<unknown>) => async (h: H, base: Parameters<typeof usdInvoice>[1]) => {
  const d = await usdInvoice(h, base);
  seen.set(d.tenant, d);
  await work(h, d);
};
const found = (rule: string, difference: string) => (c: { tenant: string }) => [{ subject: { rule, documentId: seen.get(c.tenant)!.doc }, difference }];

detector('CG-A20', [
  { name: 'accepts a payment at another rate with its loss', plant: plant((h, d) => pay(h, d)), expect: () => [] },
  { name: 'accepts a part payment', plant: plant((h, d) => pay(h, d, { fx: '500', rate: '304', carrying: '151500', cash: '152000', gain: '500', left: '303000' })), expect: () => [] },
  { name: 'finds a loss booked with another amount', plant: plant((h, d) => pay(h, d, { ...FULL, booked: '-2900' })), expect: found('entry_differs', '10000') },
  { name: 'finds a payment without its foreign amount', plant: plant((h, d) => corrupt(h, paySql(d, { ...FULL, carrying: '200000', gain: '0', left: '254500' }, false).sql)), expect: found('no_record', '20000000') },
  { name: 'finds a document paid in USD and still open in LKR', plant: plant(async (h, d) => { await pay(h, d); await corrupt(h, `UPDATE business_documents SET balance_due = 5, paid_amount = total - 5 WHERE id = '${d.doc}';`); }), expect: found('half_open', '500') },
]);
