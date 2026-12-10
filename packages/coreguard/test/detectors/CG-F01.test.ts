import { assetBook } from '../asset-fixture';
import { corrupt } from '../clean-company';
import { detector } from '../detector';

/** CG-F01: the cost of the assets in the register equals the asset cost accounts (docs/ASSETS_MODULE_DESIGN.md section 10). */
detector('CG-F01', [
  {
    name: 'finds a bill on the cost account whose asset is not in the register; accepts one that is',
    plant: async (h, c) => {
      const b = assetBook(c);
      const added = b.bill(1000);
      const missing = b.bill(400, '2026-02-16');
      await corrupt(h, `${b.setup} ${added.sql} ${missing.sql} ${b.asset({ tag: 'AST-000001', cost: 1000, tx: added.posting.tx }).sql}`);
    },
    expect: () => [{ subject: { account: '1500' }, difference: '40000', severity: 'critical' }],
  },
  {
    name: 'a partly disposed asset counts what is left; an asset already in the books counts too',
    plant: async (h, c) => {
      const b = assetBook(c);
      const bought = b.bill(1000);
      const chairs = b.asset({ tag: 'AST-000001', cost: 1000, quantity: 10, tx: bought.posting.tx });
      const opening = b.asset({ tag: 'AST-000002', cost: 300, tx: null });
      const old = b.bill(300, '2026-01-31');
      await corrupt(h, `${b.setup} ${bought.sql} ${old.sql} ${chairs.sql} ${opening.sql} ${b.writeOff(chairs.id, 3, 300).sql}`);
    },
    expect: () => [],
  },
]);
