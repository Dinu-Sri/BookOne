/** Guard G33 (migration 118): an entry that moves amounts between departments changes no account, location or brand. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const T = 'f3400000-0000-0000-0000-000000000001';
const U = 'f3400000-0000-0000-0000-000000000003';
const G33 = /COREGUARD G33/;
let n = 0;
const id = () => `f3410000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;

describe.skipIf(!runPostgres)('G33 moving amounts between departments', () => {
  let h: Harness;
  const acc = { cash: id(), bank: id(), rent: id(), power: id() };
  const dep = { sales: id(), office: id() };
  const place = { kandy: id(), galle: id() };
  type Line = [account: string, side: 'debit' | 'credit', amount: number, department?: string, location?: string];

  const entry = (lines: Line[], o: { tx?: string; kind?: string | null; reverses?: string; also?: string } = {}) => {
    const tx = o.tx ?? id();
    const je = id();
    const kind = o.kind === undefined ? 'department_move' : o.kind;
    const q = (v?: string) => (v ? `'${v}'` : 'NULL');
    return `BEGIN;
      INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date,source_kind,source_id,reverses_transaction_id)
        VALUES ('${tx}','${T}','${U}',100,'${acc.cash}','2026-04-15',${kind ? `'${kind}','${o.reverses ?? tx}'` : 'NULL,NULL'},${q(o.reverses)});
      INSERT INTO journal_entries(id,tenant_id,user_id,transaction_id,entry_date) VALUES ('${je}','${T}','${U}','${tx}','2026-04-15');
      ${lines.map(([a, side, amount, d, l]) => `INSERT INTO journal_lines(tenant_id,journal_entry_id,account_id,side,amount,department_id,location_id) VALUES ('${T}','${je}','${a}','${side}',${amount},${q(d)},${q(l)});`).join('\n')}
      ${o.also?.replaceAll('TX', tx) ?? ''}
      COMMIT;`;
  };

  beforeAll(async () => {
    h = await createHarness('departmentmoves118', ['sentinel_tables.sql']);
    await must(
      h,
      'admin',
      `INSERT INTO tenants(id,name) VALUES ('${T}','T'); INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role) VALUES
         ('${acc.cash}','${T}','1000','Cash','asset','debit','cash'),('${acc.bank}','${T}','1100','Bank','asset','debit','bank'),
         ('${acc.rent}','${T}','6100','Rent','expense','debit','none'),('${acc.power}','${T}','6200','Electricity','expense','debit','none');
       INSERT INTO locations(id,tenant_id,name) VALUES ('${place.kandy}','${T}','Kandy'),('${place.galle}','${T}','Galle');
       INSERT INTO departments(id,tenant_id,name) VALUES ('${dep.sales}','${T}','Sales'),('${dep.office}','${T}','Office');`,
    );
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('takes a move out of one department into another, out of none, and into several', async () => {
    expect(await h.exec('app', entry([[acc.rent, 'credit', 100, dep.sales], [acc.rent, 'debit', 100, dep.office]]))).toBeNull();
    expect(await h.exec('app', entry([[acc.rent, 'credit', 100], [acc.rent, 'debit', 60, dep.office], [acc.rent, 'debit', 40, dep.sales]]))).toBeNull();
  });

  it('refuses a move that changes an account', async () => {
    expect(await h.exec('app', entry([[acc.rent, 'credit', 100, dep.sales], [acc.power, 'debit', 100, dep.office]]))).toMatch(G33);
  });

  it('refuses a move that changes a location', async () => {
    expect(await h.exec('app', entry([[acc.rent, 'credit', 100, dep.sales, place.kandy], [acc.rent, 'debit', 100, dep.office, place.galle]]))).toMatch(G33);
    expect(await h.exec('app', entry([[acc.rent, 'credit', 100, dep.sales, place.kandy], [acc.rent, 'debit', 100, dep.office, place.kandy]]))).toBeNull();
  });

  it('refuses a balance sheet account, also when it nets to zero', async () => {
    expect(await h.exec('app', entry([[acc.bank, 'credit', 100], [acc.bank, 'debit', 100]]))).toMatch(G33);
  });

  it('lets a move be reversed, and leaves every other entry alone', async () => {
    const tx = id();
    expect(await h.exec('app', entry([[acc.rent, 'credit', 100, dep.sales], [acc.rent, 'debit', 100, dep.office]], { tx }))).toBeNull();
    expect(await h.exec('app', entry([[acc.rent, 'debit', 100, dep.sales], [acc.rent, 'credit', 100, dep.office]], { reverses: tx }))).toBeNull();
    expect(await h.exec('app', entry([[acc.rent, 'debit', 100, dep.sales], [acc.cash, 'credit', 100]], { kind: null }))).toBeNull();
  });
});
