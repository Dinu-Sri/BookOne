import { corrupt, postingSql } from '../clean-company';
import { detector } from '../detector';
import { paidSale, payout, payoutChannel, type Payout, type Shop } from './settlement-plant';

const seen = new Map<string, Payout>();
const amounts = { charge: '1000.00', fee: '30.00', net: '970.00' };
const plant = (after?: (h: Parameters<typeof payout>[0], c: Shop, p: Payout, sale: string) => Promise<void>, booked = {}) => async (h: Parameters<typeof payout>[0], base: Parameters<typeof payoutChannel>[1]) => {
  const c = await payoutChannel(h, base);
  const sale = await paidSale(h, c, '1000.00');
  const p = await payout(h, c, { source: sale.tx, ...amounts }, booked);
  seen.set(c.tenant, p);
  await after?.(h, c, p, sale.tx);
};
const found = (rule: string, difference: string | null) => (c: { tenant: string }) => [{ subject: { rule, payoutId: seen.get(c.tenant)!.id }, difference }];

detector('CG-A18', [
  { name: 'accepts a payout whose entry agrees', plant: plant(), expect: () => [] },
  { name: 'finds an entry with another fee', plant: plant(undefined, { fee: '25.00' }), expect: found('entry_differs', '500') },
  { name: 'finds a posted payout whose entry was removed', plant: plant((h, _c, p) => corrupt(h, `UPDATE transactions SET voided_at = now() WHERE id = '${p.entry.tx}';`)), expect: found('no_entry', null) },
  {
    name: 'finds a payout still posted after its entry was reversed',
    plant: plant(async (h, c, p) => {
      const back = postingSql(c, '2026-03-11', [['1210', 'debit', '1000'], ['1100', 'credit', '970'], ['6600', 'credit', '30']], { reverses: p.entry.tx });
      await corrupt(h, `${back.sql} UPDATE transactions SET reversed_by_transaction_id = '${back.posting.tx}' WHERE id = '${p.entry.tx}';`);
    }),
    expect: found('still_reversed', null),
  },
  { name: 'finds an undone payout whose entry has no reversal', plant: plant((h, c, p) => corrupt(h, `SELECT set_config('app.current_tenant_id','${c.tenant}',true); UPDATE settlement_batches SET status = 'reversed' WHERE id = '${p.id}';`)), expect: found('not_undone', null) },
  { name: 'finds a line that is not what its sale put in the clearing account', plant: plant((h, c, p) => corrupt(h, `SELECT set_config('app.current_tenant_id','${c.tenant}',true); UPDATE settlement_batch_lines SET amount = 990 WHERE batch_id = '${p.id}';`)), expect: found('line_differs', '-1000') },
]);
