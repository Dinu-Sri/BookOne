import { assetBook } from '../asset-fixture';
import { corrupt } from '../clean-company';
import { detector } from '../detector';

/** CG-F03: depreciation stays within the life, above the residual value, and stops at disposal. Planted past G17. */
detector('CG-F03', [
  {
    name: 'finds depreciation after the life and below the residual; accepts a full life',
    plant: async (h, c) => {
      const b = assetBook(c, 2);
      const bought = b.bill(1000);
      const over = b.asset({ tag: 'AST-000001', cost: 1000, life: 2, tx: bought.posting.tx });
      const fine = b.asset({ tag: 'AST-000002', cost: 1000, life: 2, tx: null });
      await corrupt(
        h,
        `${b.setup} ${bought.sql} ${over.sql} ${fine.sql}
         ${b.run([{ asset: over.id, month: '2026-03', amount: 500 }, { asset: fine.id, month: '2026-03', amount: 500 }])}
         ${b.run([{ asset: over.id, month: '2026-04', amount: 500 }, { asset: fine.id, month: '2026-04', amount: 500 }])}
         ${b.run([{ asset: over.id, month: '2026-05', amount: 100 }])}`,
      );
    },
    expect: () => [
      { subject: { rule: 'beyond_life', asset: 'AST-000001' }, difference: '10000', severity: 'high' },
      { subject: { rule: 'below_residual', asset: 'AST-000001' }, difference: '10000', severity: 'high' },
    ],
  },
  {
    name: 'finds depreciation for a month after the disposal',
    plant: async (h, c) => {
      const b = assetBook(c);
      const bought = b.bill(1000);
      const a = b.asset({ tag: 'AST-000001', cost: 1000, tx: bought.posting.tx });
      const off = b.writeOff(a.id, 1, 1000, 1000, '2026-04-10');
      await corrupt(
        h,
        `${b.setup} ${bought.sql} ${a.sql} ${b.run([{ asset: a.id, month: '2026-03', amount: 100 }])} ${b.run([{ asset: a.id, month: '2026-05', amount: 100 }])}
         ${off.sql} UPDATE assets SET status = 'disposed', disposed_on = '2026-04-10' WHERE id = '${a.id}';`,
      );
    },
    expect: () => [{ subject: { rule: 'after_disposal', asset: 'AST-000001' }, difference: '10000', severity: 'high' }],
  },
]);
