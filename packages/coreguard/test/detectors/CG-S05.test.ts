import { corrupt, must, postingSql, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** CG-S05: an amount on a heading, or on an account of a type the statements do not know. */
const sale = async (h: Harness, c: Company) => must(h, 'app', `BEGIN; ${postingSql(c, '2026-04-20', [['1100', 'debit', '250.00'], ['4000', 'credit', '250.00']]).sql} COMMIT;`);

detector('CG-S05', [
  { name: 'accepts ordinary accounts, and a heading without an amount', plant: async (h, c) => { await sale(h, c); await must(h, 'admin', `INSERT INTO accounts(tenant_id,code,name,type,normal_side,is_group) VALUES ('${c.tenant}','6000','Costs','expense','debit','1');`); }, expect: () => [] },
  {
    // Sales of the clean company: 1,000 less 100 returned, and 250 here.
    name: 'finds an amount on a heading',
    plant: async (h, c) => { await sale(h, c); await corrupt(h, `UPDATE accounts SET is_group = '1' WHERE id = '${c.accounts['4000']}';`); },
    expect: (c) => [{ subject: { accountId: c.accounts['4000'], account: '4000' }, difference: '-115000', message: /because it is a heading/ }],
  },
  {
    name: 'finds an amount on an account of an unknown type',
    plant: async (h, c) => { await sale(h, c); await corrupt(h, `UPDATE accounts SET type = 'income' WHERE id = '${c.accounts['4000']}';`); },
    expect: (c) => [{ subject: { accountId: c.accounts['4000'], account: '4000' }, difference: '-115000', message: /its type is "income"/ }],
  },
]);
