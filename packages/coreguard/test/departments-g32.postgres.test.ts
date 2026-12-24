/** Guard G32 (migration 115): a department is a tag on an income or expense line, of the same company, in use, and fixed once posted. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const T = 'f3300000-0000-0000-0000-000000000001';
const OTHER = 'f3300000-0000-0000-0000-000000000002';
const U = 'f3300000-0000-0000-0000-000000000003';
const G32 = /COREGUARD G32/;
let n = 0;
const id = () => `f3310000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;

describe.skipIf(!runPostgres)('G32 departments', () => {
  let h: Harness;
  const acc = { cash: id(), capital: id(), sales: id(), rent: id() };
  const dep = { sales: id(), admin: id(), old: id(), theirs: id() };

  const entry = (o: { debit: string; credit: string; department?: string | null; on?: 'debit' | 'credit'; tx?: string; reverses?: string }) => {
    const tx = o.tx ?? id();
    const je = id();
    const line = (account: string, side: 'debit' | 'credit') =>
      `INSERT INTO journal_lines(tenant_id,journal_entry_id,account_id,side,amount,department_id) VALUES ('${T}','${je}','${account}','${side}',100,${o.department && (o.on ?? 'debit') === side ? `'${o.department}'` : 'NULL'});`;
    return `BEGIN;
      INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date,reverses_transaction_id) VALUES ('${tx}','${T}','${U}',100,'${acc.cash}','2026-04-15',${o.reverses ? `'${o.reverses}'` : 'NULL'});
      INSERT INTO journal_entries(id,tenant_id,user_id,transaction_id,entry_date) VALUES ('${je}','${T}','${U}','${tx}','2026-04-15');
      ${line(o.debit, 'debit')}${line(o.credit, 'credit')}
      COMMIT;`;
  };

  beforeAll(async () => {
    h = await createHarness('departments115', ['sentinel_tables.sql']);
    await must(
      h,
      'admin',
      `INSERT INTO tenants(id,name) VALUES ('${T}','T'),('${OTHER}','O'); INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role) VALUES
         ('${acc.cash}','${T}','1000','Cash','asset','debit','cash'),('${acc.capital}','${T}','3000','Capital','equity','credit','equity'),
         ('${acc.sales}','${T}','4000','Sales','revenue','credit','sales'),('${acc.rent}','${T}','6100','Rent','expense','debit','none');
       INSERT INTO departments(id,tenant_id,name) VALUES ('${dep.sales}','${T}','Sales'),('${dep.admin}','${T}','Administration'),('${dep.old}','${T}','Old unit'),('${dep.theirs}','${OTHER}','Theirs');`,
    );
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('takes a department on an expense line and on an income line, and none at all', async () => {
    expect(await h.exec('app', entry({ debit: acc.rent, credit: acc.cash, department: dep.admin }))).toBeNull();
    expect(await h.exec('app', entry({ debit: acc.cash, credit: acc.sales, department: dep.sales, on: 'credit' }))).toBeNull();
    expect(await h.exec('app', entry({ debit: acc.rent, credit: acc.cash }))).toBeNull();
  });

  it('refuses a department on a balance sheet line', async () => {
    expect(await h.exec('app', entry({ debit: acc.rent, credit: acc.cash, department: dep.admin, on: 'credit' }))).toMatch(G32);
    expect(await h.exec('app', entry({ debit: acc.cash, credit: acc.capital, department: dep.admin, on: 'credit' }))).toMatch(G32);
  });

  it("refuses another company's department", async () => {
    expect(await h.exec('app', entry({ debit: acc.rent, credit: acc.cash, department: dep.theirs }))).toMatch(G32);
  });

  it('refuses an archived department, but lets an entry that used it be reversed', async () => {
    const tx = id();
    expect(await h.exec('app', entry({ debit: acc.rent, credit: acc.cash, department: dep.old, tx }))).toBeNull();
    await must(h, 'admin', `UPDATE departments SET status = 'archived' WHERE id = '${dep.old}'`);
    expect(await h.exec('app', entry({ debit: acc.rent, credit: acc.cash, department: dep.old }))).toMatch(G32);
    expect(await h.exec('app', entry({ debit: acc.cash, credit: acc.rent, department: dep.old, on: 'credit', reverses: tx }))).toBeNull();
  });

  it('keeps the department of a posted line', async () => {
    const tx = id();
    await must(h, 'app', entry({ debit: acc.rent, credit: acc.cash, department: dep.admin, tx }));
    const of = `(SELECT id FROM journal_entries WHERE transaction_id = '${tx}')`;
    expect(await h.exec('app', `UPDATE journal_lines SET department_id = '${dep.sales}' WHERE journal_entry_id = ${of} AND department_id IS NOT NULL`)).toMatch(G32);
    expect(await h.exec('app', `UPDATE journal_lines SET department_id = NULL WHERE journal_entry_id = ${of} AND department_id IS NOT NULL`)).toMatch(G32);
    expect(await h.exec('app', `UPDATE journal_lines SET memo = 'Better words' WHERE journal_entry_id = ${of}`)).toBeNull();
  });

  it('keeps one level of sub-departments, inside one company', async () => {
    const child = id();
    await must(h, 'admin', `INSERT INTO departments(id,tenant_id,name,parent_id) VALUES ('${child}','${T}','Kandy sales','${dep.sales}')`);
    expect(await h.exec('admin', `INSERT INTO departments(tenant_id,name,parent_id) VALUES ('${T}','Too deep','${child}')`)).toMatch(G32);
    expect(await h.exec('admin', `UPDATE departments SET parent_id = '${dep.admin}' WHERE id = '${dep.sales}'`)).toMatch(G32);
    expect(await h.exec('admin', `UPDATE departments SET parent_id = id WHERE id = '${dep.admin}'`)).toMatch(G32);
    expect(await h.exec('admin', `INSERT INTO departments(tenant_id,name,parent_id) VALUES ('${T}','Wrong parent','${dep.theirs}')`)).toMatch(G32);
    expect(await h.exec('admin', `UPDATE departments SET status = 'archived' WHERE id = '${dep.sales}'`)).toMatch(G32);
  });

  it('uses a name and a code once among the departments in use, whatever the capitals', async () => {
    expect(await h.exec('admin', `INSERT INTO departments(tenant_id,name) VALUES ('${T}',' administration ')`)).toMatch(/departments_name_uidx/);
    expect(await h.exec('admin', `INSERT INTO departments(tenant_id,name) VALUES ('${T}','Old unit')`)).toBeNull();
    await must(h, 'admin', `UPDATE departments SET code = 'ADM' WHERE id = '${dep.admin}'`);
    expect(await h.exec('admin', `INSERT INTO departments(tenant_id,name,code) VALUES ('${T}','Another','adm')`)).toMatch(/departments_code_uidx/);
  });

  it('never deletes a department, nor moves it to another company', async () => {
    expect(await h.exec('admin', `DELETE FROM departments WHERE id = '${dep.admin}'`)).toMatch(G32);
    expect(await h.exec('admin', `UPDATE departments SET tenant_id = '${OTHER}' WHERE id = '${dep.admin}'`)).toMatch(G32);
  });

  it("takes only the same company's department as a default of a place, a person or a document", async () => {
    const place = id();
    await must(h, 'admin', `INSERT INTO locations(id,tenant_id,name) VALUES ('${place}','${T}','Kandy')`);
    expect(await h.exec('admin', `UPDATE locations SET default_department_id = '${dep.theirs}' WHERE id = '${place}'`)).toMatch(G32);
    expect(await h.exec('admin', `UPDATE locations SET default_department_id = '${dep.admin}' WHERE id = '${place}'`)).toBeNull();
    expect(await h.exec('admin', `INSERT INTO tenant_memberships(tenant_id,user_id,default_department_id) VALUES ('${T}','${U}','${dep.theirs}')`)).toMatch(G32);
    expect(await h.exec('admin', `INSERT INTO business_documents(tenant_id,document_type,department_id) VALUES ('${T}','sales','${dep.theirs}')`)).toMatch(G32);
  });

  it('knows four ways to ask for a department', async () => {
    for (const mode of ['off', 'optional', 'warn', 'required']) expect(await h.exec('admin', `INSERT INTO department_settings(tenant_id,mode) VALUES ('${T}','${mode}') ON CONFLICT (tenant_id) DO UPDATE SET mode = excluded.mode`)).toBeNull();
    expect(await h.exec('admin', `UPDATE department_settings SET mode = 'sometimes' WHERE tenant_id = '${T}'`)).toMatch(/check constraint/);
  });
});
