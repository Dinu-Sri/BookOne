import { assetBook } from '../asset-fixture';
import { corrupt, postingSql } from '../clean-company';
import { detector } from '../detector';

/** CG-F02: accumulated depreciation in the register equals the accumulated depreciation accounts. */
detector('CG-F02', [
  {
    name: 'finds depreciation posted by hand; accepts a run with its lines',
    plant: async (h, c) => {
      const b = assetBook(c);
      const bought = b.bill(1000);
      const a = b.asset({ tag: 'AST-000001', cost: 1000, tx: bought.posting.tx });
      const byHand = postingSql(b.co, '2026-04-30', [['6950', 'debit', '50'], ['1510', 'credit', '50']] as never);
      await corrupt(h, `${b.setup} ${bought.sql} ${a.sql} ${b.run([{ asset: a.id, month: '2026-03', amount: 100 }])} ${byHand.sql}`);
    },
    expect: () => [{ subject: { account: '1510' }, difference: '5000', severity: 'critical' }],
  },
  {
    name: 'finds a run whose entry posted less than its lines',
    plant: async (h, c) => {
      const b = assetBook(c);
      const bought = b.bill(1000);
      const a = b.asset({ tag: 'AST-000001', cost: 1000, tx: bought.posting.tx });
      await corrupt(h, `${b.setup} ${bought.sql} ${a.sql} ${b.run([{ asset: a.id, month: '2026-03', amount: 100 }], 90)}`);
    },
    expect: () => [{ subject: { account: '1510' }, difference: '-1000', severity: 'critical' }],
  },
]);
