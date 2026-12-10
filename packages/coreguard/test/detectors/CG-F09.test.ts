import { assetBook } from '../asset-fixture';
import { corrupt, postingSql } from '../clean-company';
import { detector } from '../detector';

/**
 * CG-F09: a move between brands has its brand transfer entry, which moves exactly the cost and depreciation it records between the
 * two brands and nothing else, and the asset is in the brand its last move took it to (owner decision 2026-12-10, design section 3).
 */
detector('CG-F09', [
  {
    name: 'finds an entry that moves nothing, an undone entry, and an asset back in its old brand without a move',
    plant: async (h, c) => {
      const b = assetBook(c);
      const p = b.place;
      const one = b.asset({ tag: 'AST-000001', cost: 1000, tx: null, brand: p.brandA });
      const two = b.asset({ tag: 'AST-000002', cost: 700, tx: null, brand: p.brandA });
      const three = b.asset({ tag: 'AST-000003', cost: 500, tx: null, brand: p.brandB });
      // One: the entry debits and credits the same brand, so nothing moves (off by 1,000 on each side).
      const wrong = b.transfer({ asset: one.id, from: null, to: p.brandA, cost: 1000, lines: [['1500', 'debit', '1000', p.brandA], ['1500', 'credit', '1000', p.brandA]] });
      // Two: a right entry, but the asset was put back in brand A by hand.
      const right = b.transfer({ asset: two.id, from: p.brandA, to: p.brandB, cost: 700 });
      // Three: moved properly, then the entry was undone.
      const undone = b.transfer({ asset: three.id, from: p.brandA, to: p.brandB, cost: 500 });
      const reversal = postingSql(b.co, '2026-04-11', [['1500', 'debit', '500', p.brandA], ['1500', 'credit', '500', p.brandB]] as never, { reverses: undone.tx });
      await corrupt(
        h,
        `${b.setup} ${b.places} ${one.sql} ${two.sql} ${three.sql} ${wrong.sql} ${right.sql} ${undone.sql} ${reversal.sql}
         UPDATE transactions SET reversed_by_transaction_id = '${reversal.posting.tx}' WHERE id = '${undone.tx}';`,
      );
    },
    expect: () => [
      { subject: { rule: 'transfer_wrong', asset: 'AST-000001' }, difference: '200000', severity: 'high' },
      { subject: { rule: 'out_of_step', asset: 'AST-000002' }, difference: null, severity: 'high' },
      { subject: { rule: 'transfer_undone', asset: 'AST-000003' }, difference: '50000', severity: 'high' },
    ],
  },
  {
    name: 'finds a transfer entry that also touches another account',
    plant: async (h, c) => {
      const b = assetBook(c);
      const p = b.place;
      const one = b.asset({ tag: 'AST-000001', cost: 1000, tx: null, brand: p.brandB });
      const t = b.transfer({
        asset: one.id, from: p.brandA, to: p.brandB, cost: 1000, accumulated: 300,
        lines: [['1500', 'debit', '1000', p.brandB], ['1500', 'credit', '1000', p.brandA], ['1510', 'debit', '300', p.brandA], ['6950', 'credit', '300', p.brandB]],
      });
      await corrupt(h, `${b.setup} ${b.places} ${one.sql} ${t.sql}`);
    },
    // Accumulated depreciation of brand B was not credited (300) and depreciation expense was (300).
    expect: () => [{ subject: { rule: 'transfer_wrong', asset: 'AST-000001' }, difference: '60000', severity: 'high' }],
  },
  {
    name: 'accepts right transfers, from no brand and with depreciation, and moves inside a brand that post nothing',
    plant: async (h, c) => {
      const b = assetBook(c);
      const p = b.place;
      const one = b.asset({ tag: 'AST-000001', cost: 1000, tx: null, brand: p.brandB, location: p.locB });
      const two = b.asset({ tag: 'AST-000002', cost: 800, tx: null, brand: p.brandA, location: p.locA });
      const first = b.transfer({ asset: one.id, from: null, to: p.brandA, cost: 1000, date: '2026-03-02' });
      const second = b.transfer({ asset: one.id, from: p.brandA, to: p.brandB, cost: 1000, accumulated: 100, date: '2026-04-02', toLocation: p.locB });
      await corrupt(
        h,
        `${b.setup} ${b.places} ${one.sql} ${two.sql} ${first.sql} ${second.sql}
         INSERT INTO asset_events(tenant_id,asset_id,kind,happened_on,from_brand_id,to_brand_id,from_location_id,to_location_id)
           VALUES ('${c.tenant}','${two.id}','moved','2026-04-03','${p.brandA}','${p.brandA}',NULL,'${p.locA}');`,
      );
    },
    expect: () => [],
  },
]);
