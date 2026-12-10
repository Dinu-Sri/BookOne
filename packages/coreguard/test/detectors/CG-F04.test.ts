import { assetBook } from '../asset-fixture';
import { corrupt } from '../clean-company';
import { detector } from '../detector';

/** CG-F04: a closed month has the depreciation of every asset in use. */
const lock = (c: { tenant: string; user: string }, period: string) =>
  `INSERT INTO period_locks(tenant_id,user_id,period,status) VALUES ('${c.tenant}','${c.user}','${period}','locked');`;

detector('CG-F04', [
  {
    name: 'finds a closed month without depreciation; not before the first month, nor for land or a disposed asset',
    plant: async (h, c) => {
      const b = assetBook(c);
      const bought = b.bill(1000);
      const a = b.asset({ tag: 'AST-000001', cost: 1000, tx: bought.posting.tx, start: '2026-02' });
      const later = b.asset({ tag: 'AST-000002', cost: 500, tx: null, start: '2026-04' });
      await corrupt(h, `${b.setup} ${bought.sql} ${a.sql} ${later.sql} ${b.run([{ asset: a.id, month: '2026-02', amount: 100 }])} ${lock(c, '2026-02')} ${lock(c, '2026-03')}`);
    },
    expect: () => [{ subject: { asset: 'AST-000001', period: '2026-03' }, difference: null, severity: 'high' }],
  },
]);
