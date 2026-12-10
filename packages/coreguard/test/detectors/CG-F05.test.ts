import { assetBook } from '../asset-fixture';
import { corrupt, postingSql } from '../clean-company';
import { detector } from '../detector';

/** CG-F05: an asset keeps its purchase entry, and one entry is not capitalised twice. */
const ids: Record<string, string> = {};

detector('CG-F05', [
  {
    name: 'finds an asset whose bill was reversed',
    plant: async (h, c) => {
      const b = assetBook(c);
      const bought = b.bill(1000);
      const back = postingSql(b.co, '2026-02-20', [['2100', 'debit', '1000'], ['1500', 'credit', '1000']] as never, { reverses: bought.posting.tx });
      await corrupt(
        h,
        `${b.setup} ${bought.sql} ${back.sql} UPDATE transactions SET reversed_by_transaction_id = '${back.posting.tx}' WHERE id = '${bought.posting.tx}';
         ${b.asset({ tag: 'AST-000001', cost: 1000, tx: bought.posting.tx }).sql}`,
      );
    },
    expect: () => [{ subject: { rule: 'purchase_undone', id: 'AST-000001' }, difference: '100000', severity: 'high' }],
  },
  {
    name: 'finds more added to the register from a bill than it capitalised; accepts two assets that fit',
    plant: async (h, c) => {
      const b = assetBook(c);
      const fits = b.bill(1000);
      const over = b.bill(1000, '2026-02-16');
      ids.over = over.posting.tx;
      await corrupt(
        h,
        `${b.setup} ${fits.sql} ${over.sql}
         ${b.asset({ tag: 'AST-000001', cost: 600, tx: fits.posting.tx }).sql} ${b.asset({ tag: 'AST-000002', cost: 400, tx: fits.posting.tx }).sql}
         ${b.asset({ tag: 'AST-000003', cost: 700, tx: over.posting.tx }).sql} ${b.asset({ tag: 'AST-000004', cost: 600, tx: over.posting.tx }).sql}`,
      );
    },
    expect: () => [{ subject: { rule: 'more_than_purchase', id: ids.over }, difference: '30000', severity: 'high' }],
  },
]);
