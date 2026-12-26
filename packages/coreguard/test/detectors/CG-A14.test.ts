import { corrupt, postingSql } from '../clean-company';
import { detector } from '../detector';
import { deferredInvoice, release, type Deferred } from './deferred-plant';

const seen = new Map<string, { d: Deferred; tx: string }>();
const plant =
  (opts: Parameters<typeof deferredInvoice>[2] = {}, booked?: string, after?: (h: Parameters<typeof deferredInvoice>[0], d: Deferred, tx: string) => Promise<string | void>) =>
  async (h: Parameters<typeof deferredInvoice>[0], base: Parameters<typeof deferredInvoice>[1]) => {
    const d = await deferredInvoice(h, base, opts);
    const { tx } = await release(h, d, '2027-01', '2027-02', '100', booked);
    seen.set(d.tenant, { d, tx: (await after?.(h, d, tx)) ?? tx });
  };
const found = (rule: string, difference: string | null, of: 'tx' | 'invoice' = 'tx') => (c: { tenant: string }) => {
  const s = seen.get(c.tenant)!;
  return [{ subject: { rule, transactionId: of === 'invoice' ? s.d.billed.tx : s.tx }, difference }];
};

detector('CG-A14', [
  { name: 'accepts an invoice, its schedule and a release that agree', plant: plant(), expect: () => [] },
  { name: 'finds an invoice that credits less than its schedule', plant: plant({ booked: '1150' }), expect: found('invoice_differs', '-5000', 'invoice') },
  { name: 'finds a release whose entry moves another amount', plant: plant({}, '90'), expect: found('release_differs', '-1000') },
  {
    name: 'finds a month still released after its entry was reversed',
    plant: plant({}, undefined, async (h, d, tx) => {
      const back = postingSql(d, '2027-02-28', [['4010', 'debit', '100'], ['2420', 'credit', '100']], { reverses: tx });
      await corrupt(h, `${back.sql} UPDATE transactions SET reversed_by_transaction_id = '${back.posting.tx}' WHERE id = '${tx}';`);
    }),
    expect: found('still_live', null),
  },
  {
    name: 'finds an entry made by hand on the account',
    plant: plant({}, undefined, async (h, d) => {
      const e = postingSql(d, '2027-02-20', [['2420', 'debit', '40'], ['4000', 'credit', '40']]);
      await corrupt(h, e.sql);
      return e.posting.tx;
    }),
    expect: found('other_entry', '-4000'),
  },
]);
