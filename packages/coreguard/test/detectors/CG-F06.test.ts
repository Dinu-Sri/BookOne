import { assetBook } from '../asset-fixture';
import { corrupt } from '../clean-company';
import { detector } from '../detector';

/** CG-F06: a disposed asset leaves nothing in the register, and each disposal has its entry. Planted past G17. */
detector('CG-F06', [
  {
    name: 'finds a disposal whose entry credits less than the cost removed; accepts a right one',
    plant: async (h, c) => {
      const b = assetBook(c);
      const bought = b.bill(2000);
      const good = b.asset({ tag: 'AST-000001', cost: 1000, tx: bought.posting.tx });
      const short = b.asset({ tag: 'AST-000002', cost: 1000, tx: bought.posting.tx });
      await corrupt(
        h,
        `${b.setup} ${bought.sql} ${good.sql} ${short.sql} ${b.writeOff(good.id, 1, 1000).sql} ${b.writeOff(short.id, 1, 1000, 900).sql}
         UPDATE assets SET status = 'disposed', disposed_on = '2026-04-10' WHERE id IN ('${good.id}','${short.id}');`,
      );
    },
    expect: () => [{ subject: { rule: 'disposal_not_posted', asset: 'AST-000002' }, difference: '10000', severity: 'high' }],
  },
  {
    name: 'finds a disposed asset that still has cost',
    plant: async (h, c) => {
      const b = assetBook(c);
      const bought = b.bill(1000);
      const a = b.asset({ tag: 'AST-000001', cost: 1000, tx: bought.posting.tx });
      await corrupt(h, `${b.setup} ${bought.sql} ${a.sql} ${b.writeOff(a.id, 1, 900).sql} UPDATE assets SET status = 'disposed', disposed_on = '2026-04-10' WHERE id = '${a.id}';`);
    },
    expect: () => [{ subject: { rule: 'still_has_value', asset: 'AST-000001' }, difference: '10000', severity: 'high' }],
  },
]);
