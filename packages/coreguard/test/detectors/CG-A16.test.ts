import { randomUUID } from 'node:crypto';
import { corrupt, must, postingSql, type Company } from '../clean-company';
import type { Harness } from '../pg-harness';
import { detector } from '../detector';

/** CG-A16: the loyalty points register agrees with the books (docs/LOYALTY_POINTS_DESIGN.md section 7). Rows are planted past G22. */
async function loyaltyAccounts(h: Harness, c: Company): Promise<void> {
  c.accounts['2430'] = randomUUID();
  c.accounts['4070'] = randomUUID();
  await must(
    h,
    'admin',
    `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${c.accounts['2430']}','${c.tenant}','2430','Loyalty points liability','liability','credit'),
       ('${c.accounts['4070']}','${c.tenant}','4070','Loyalty points deferred','revenue','debit')`,
  );
}

const rowSql = (c: Company, r: { id?: string; kind: string; points: number; value: number; tx: string | null }) => {
  const id = r.id ?? randomUUID();
  return `INSERT INTO loyalty_entries(id,tenant_id,party_id,kind,points,value,transaction_id,entry_date,expires_on,operation_key,base_amount,earn_unit,points_per_unit,reason)
    VALUES ('${id}','${c.tenant}','${c.customer}','${r.kind}',${r.points},${r.value},${r.tx ? `'${r.tx}'` : 'NULL'},'2026-02-20','2027-02-20','op-${id}',4672.80,100,1,'Correction');`;
};

const tenant = (c: Company) => `SELECT set_config('app.current_tenant_id','${c.tenant}',true);`;
const ids = { a: randomUUID(), b: randomUUID() };
let liabilityOnly = '';
let earnTx = '';
let shortTx = '';

detector('CG-A16', [
  {
    name: 'accepts an earn entry that matches its points; finds an entry on 2430 with no points rows',
    plant: async (h, c) => {
      await loyaltyAccounts(h, c);
      const earn = postingSql(c, '2026-02-20', [['4070', 'debit', '46'], ['2430', 'credit', '46']]);
      const stray = postingSql(c, '2026-02-21', [['2430', 'debit', '30'], ['1100', 'credit', '30']]);
      liabilityOnly = stray.posting.tx;
      await corrupt(h, `${tenant(c)}${earn.sql} ${stray.sql} ${rowSql(c, { kind: 'earn', points: 46, value: 46, tx: earn.posting.tx })}`);
    },
    expect: () => [{ subject: { rule: 'entry_does_not_match', id: liabilityOnly }, difference: '-3000', severity: 'high' }],
  },
  {
    name: 'finds points rows whose entry moves 2430 by less, and an earn whose entry skips 4070',
    plant: async (h, c) => {
      await loyaltyAccounts(h, c);
      const short = postingSql(c, '2026-02-20', [['4070', 'debit', '40'], ['2430', 'credit', '40']]);
      const noDeferral = postingSql(c, '2026-02-20', [['4000', 'debit', '20'], ['2430', 'credit', '20']]);
      shortTx = short.posting.tx;
      earnTx = noDeferral.posting.tx;
      await corrupt(
        h,
        `${tenant(c)}${short.sql} ${noDeferral.sql} ${rowSql(c, { kind: 'earn', points: 46, value: 46, tx: short.posting.tx })}
         ${rowSql(c, { kind: 'earn', points: 20, value: 20, tx: noDeferral.posting.tx })}`,
      );
    },
    expect: () => [
      { subject: { rule: 'entry_does_not_match', id: shortTx }, difference: '-600', severity: 'high' },
      { subject: { rule: 'deferral_does_not_match', id: shortTx }, difference: '-600', severity: 'high' },
      { subject: { rule: 'deferral_does_not_match', id: earnTx }, difference: '-2000', severity: 'high' },
    ],
  },
  {
    name: 'accepts a redemption inside a sale entry; finds points with value and no entry',
    plant: async (h, c) => {
      await loyaltyAccounts(h, c);
      const sale = postingSql(c, '2026-02-22', [['2430', 'debit', '50'], ['1100', 'debit', '68'], ['4000', 'credit', '100'], ['2200', 'credit', '18']]);
      const earn = postingSql(c, '2026-02-20', [['4070', 'debit', '50'], ['2430', 'credit', '50']]);
      await corrupt(
        h,
        `${tenant(c)}${sale.sql} ${earn.sql} ${rowSql(c, { kind: 'earn', points: 50, value: 50, tx: earn.posting.tx })}
         ${rowSql(c, { kind: 'redeem', points: -50, value: -50, tx: sale.posting.tx })}
         ${rowSql(c, { id: ids.a, kind: 'adjust', points: 5, value: 5, tx: null })}
         ${rowSql(c, { id: ids.b, kind: 'adjust', points: 5, value: 0, tx: null })}`,
      );
    },
    expect: () => [{ subject: { rule: 'row_without_entry', id: ids.a }, difference: '500', severity: 'high' }],
  },
]);
