import { must } from '../clean-company';
import { detector } from '../detector';
import { pay, revalue, usdInvoice, type Fx } from './fx-plant';
import { as } from './settlement-plant';

type H = Parameters<typeof usdInvoice>[0];
const seen = new Map<string, Fx>();
const plant = (work?: (h: H, d: Fx) => Promise<unknown>, how = 'monthly', close = '2026-05') => async (h: H, base: Parameters<typeof usdInvoice>[1]) => {
  const d = await usdInvoice(h, base, how);
  seen.set(d.tenant, d);
  await work?.(h, d);
  await must(h, 'app', as(d, `SELECT coreguard.lock_period('${d.tenant}','${close}','${d.user}','month end')`));
};
const year = (h: H, d: Fx) => must(h, 'admin', `INSERT INTO financial_years(tenant_id,label,start_date,end_date) VALUES ('${d.tenant}','2025/26','2025-06-01','2026-05-31');`);
const missing = (c: { tenant: string }) => [{ subject: { period: '2026-05', documentId: seen.get(c.tenant)!.doc }, difference: null }];

detector('CG-A22', [
  { name: 'accepts a closed month that was valued', plant: plant((h, d) => revalue(h, d)), expect: () => [] },
  { name: 'accepts a closed month at whose end nothing was open', plant: plant((h, d) => pay(h, d), 'monthly', '2026-06'), expect: () => [] },
  { name: 'accepts an ordinary month of a company that values once a year', plant: plant(undefined, 'yearly'), expect: () => [] },
  { name: 'finds a closed month that was not valued', plant: plant(), expect: missing },
  { name: 'finds a closed financial year that was not valued', plant: plant(year, 'yearly'), expect: missing },
]);
