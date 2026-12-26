import { corrupt, postingSql } from '../clean-company';
import { detector } from '../detector';
import { revalue, usdInvoice, type Fx } from './fx-plant';

type H = Parameters<typeof usdInvoice>[0];
const seen = new Map<string, string>();
const plant = (opts: Parameters<typeof revalue>[2], after?: (h: H, d: Fx, r: { run: string; tx: string }) => Promise<string | void>) => async (h: H, base: Parameters<typeof usdInvoice>[1]) => {
  const d = await usdInvoice(h, base);
  const r = await revalue(h, d, opts);
  seen.set(d.tenant, (await after?.(h, d, r)) ?? r.run);
};
const found = (rule: string, difference: string | null) => (c: { tenant: string }) => [{ subject: { rule, id: seen.get(c.tenant)! }, difference }];

detector('CG-A21', [
  { name: 'accepts a revaluation and its take-back', plant: plant({}), expect: () => [] },
  { name: 'finds an entry with another amount than its documents', plant: plant({ booked: '2500' }), expect: found('entry_differs', '50000') },
  { name: 'finds a revaluation whose take-back was removed', plant: plant({}, (h, _d, r) => corrupt(h, `UPDATE transactions SET voided_at = now() WHERE reverses_transaction_id = '${r.tx}';`)), expect: found('not_taken_back', null) },
  {
    name: 'finds an entry made by hand on a revaluation account',
    plant: plant({}, async (h, d) => {
      const e = postingSql(d, '2026-06-10', [['1305', 'debit', '70'], ['4000', 'credit', '70']]);
      await corrupt(h, e.sql);
      return e.posting.tx;
    }),
    expect: found('other_entry', '7000'),
  },
]);
