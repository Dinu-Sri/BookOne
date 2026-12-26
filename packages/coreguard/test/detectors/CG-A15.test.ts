import { must } from '../clean-company';
import { detector } from '../detector';
import { deferredInvoice, release, type Deferred } from './deferred-plant';
import { as } from './settlement-plant';

const seen = new Map<string, Deferred>();
const plant = (releases: number, close = '2027-02') => async (h: Parameters<typeof deferredInvoice>[0], base: Parameters<typeof deferredInvoice>[1]) => {
  const d = await deferredInvoice(h, base);
  seen.set(d.tenant, d);
  if (releases > 0) await release(h, d, '2027-01', '2027-02', '100');
  if (releases > 1) await release(h, d, '2027-02', '2027-02', '100');
  await must(h, 'app', as(d, `SELECT coreguard.lock_period('${d.tenant}','${close}','${d.user}','month end')`));
};
const missing = (c: { tenant: string }) => [{ subject: { scheduleId: seen.get(c.tenant)!.schedule, period: '2027-02' }, difference: null }];

detector('CG-A15', [
  { name: 'accepts a closed month with its release, and with the months before the invoice', plant: plant(2), expect: () => [] },
  { name: 'accepts a closed month before the invoice: nothing was due yet', plant: plant(0, '2027-01'), expect: () => [] },
  { name: 'finds a closed month without its release', plant: plant(1), expect: missing },
]);
