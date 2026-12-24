/** Guard G31 (migration 113): a general journal entry cannot use an account that BookOne keeps itself, and moves no stock. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const T = 'f3200000-0000-0000-0000-000000000001';
const U = 'f3200000-0000-0000-0000-000000000002';
// Every line names a party, so guard G10 is satisfied and G31 is the one that answers.
const P = 'f3200000-0000-0000-0000-000000000003';
const G31 = /COREGUARD G31/;
let n = 0;
const id = () => `f3210000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;

/** Accounts a journal may use, then the ones it may not with the reason the function gives. */
const FREE = { accrued: ['2900', 'liability', 'none'], expense: ['6100', 'expense', 'none'], equity: ['3000', 'equity', 'equity'], sales: ['4000', 'income', 'sales'], blank: ['6200', 'expense', null] } as const;
const KEPT = {
  cash: ['1000', 'cash', 'money'], bank: ['1100', 'bank', 'money'], card: ['1200', 'card_clearing', 'money'], ar: ['1300', 'ar', 'customers'], ap: ['2100', 'ap', 'suppliers'],
  grni: ['2150', 'grni', 'suppliers'], custAdv: ['2410', 'customer_advance', 'advances'], suppAdv: ['1350', 'supplier_advance', 'advances'], staffAdv: ['1360', 'staff_advance', 'advances'],
  stock: ['5100', 'inventory', 'stock'], vatOut: ['2200', 'vat_output', 'vat'], vatIn: ['2300', 'vat_input', 'vat'], deposit: ['2400', 'deposit', 'deposits'],
  goods: ['5150', 'none', 'stock'], vehicles: ['1500', 'none', 'assets'], vehiclesDep: ['1590', 'none', 'assets'], wht: ['2180', 'none', 'withholding'], points: ['2430', 'none', 'loyalty'],
} as const;

describe.skipIf(!runPostgres)('G31 general journal', () => {
  let h: Harness;
  const acc: Record<string, string> = {};
  const line = (entry: string, account: string, side: string, amount = 100) =>
    `INSERT INTO journal_lines(tenant_id,journal_entry_id,account_id,side,amount,party_id) VALUES ('${T}','${entry}','${account}','${side}',${amount},'${P}');`;
  const entry = (tx: string, je: string, debit: string, credit: string, o: { kind?: string | null; reverses?: string } = {}) =>
    `BEGIN;
     INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date,source_kind,source_id,reverses_transaction_id)
     VALUES ('${tx}','${T}','${U}',100,'${debit}','2026-04-15',${o.kind === null ? 'NULL,NULL' : `'${o.kind ?? 'general_journal'}','${o.reverses ?? tx}'`},${o.reverses ? `'${o.reverses}'` : 'NULL'});
     INSERT INTO journal_entries(id,tenant_id,user_id,transaction_id,entry_date) VALUES ('${je}','${T}','${U}','${tx}','2026-04-15');
     ${line(je, debit, 'debit')}${line(je, credit, 'credit')}
     COMMIT;`;

  beforeAll(async () => {
    h = await createHarness('journal113', ['sentinel_tables.sql']);
    const rows = [...Object.entries(FREE).map(([k, [code, type, role]]) => [k, code, type, role] as const), ...Object.entries(KEPT).map(([k, [code, role]]) => [k, code, 'asset', role] as const)];
    for (const [key] of rows) acc[key] = id();
    await must(
      h,
      'admin',
      `INSERT INTO tenants(id,name) VALUES ('${T}','T'); INSERT INTO users(id) VALUES ('${U}'); INSERT INTO parties(id,tenant_id,name) VALUES ('${P}','${T}','P');
       INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role) VALUES ${rows.map(([k, code, type, role]) => `('${acc[k]}','${T}','${code}','${k}','${type}','debit',${role === null ? 'NULL' : `'${role}'`})`).join(',')};
       INSERT INTO inventory_products(tenant_id,sku,inventory_account_code) VALUES ('${T}','X','5150');
       INSERT INTO asset_categories(tenant_id,name,kind,method,life_months,cost_account_id,accumulated_account_id,expense_account_id,disposal_account_id)
       VALUES ('${T}','Vehicles','vehicle','straight_line',60,'${acc.vehicles}','${acc.vehiclesDep}','${acc.expense}','${acc.expense}');`,
    );
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('posts between accounts nobody else keeps', async () => {
    for (const [a, b] of [['expense', 'accrued'], ['blank', 'equity'], ['accrued', 'sales']] as const) expect(await h.exec('app', entry(id(), id(), acc[a]!, acc[b]!)), `${a} ${b}`).toBeNull();
  });

  it.each(Object.entries(KEPT))('refuses %s on either side, with its reason', async (key, [code, , reason]) => {
    const said = `account ${code} (${reason})`;
    expect(await h.exec('app', entry(id(), id(), acc[key]!, acc.accrued!))).toContain(said);
    expect(await h.exec('app', entry(id(), id(), acc.expense!, acc[key]!))).toContain(said);
  });

  it('refuses a heading and an account that is not in use', async () => {
    await must(h, 'admin', `UPDATE accounts SET is_active = '0' WHERE id = '${acc.blank}'; UPDATE accounts SET is_group = '1' WHERE id = '${acc.sales}'`);
    expect(await h.exec('app', entry(id(), id(), acc.blank!, acc.accrued!))).toMatch(/COREGUARD G(03|31)/);
    expect(await h.exec('app', entry(id(), id(), acc.sales!, acc.accrued!))).toMatch(/COREGUARD G(03|31)/);
    await must(h, 'admin', `UPDATE accounts SET is_active = '1' WHERE id = '${acc.blank}'; UPDATE accounts SET is_group = '0' WHERE id = '${acc.sales}'`);
  });

  it('leaves other entries alone', async () => {
    expect(await h.exec('app', entry(id(), id(), acc.expense!, acc.bank!, { kind: null }))).toBeNull();
    expect(await h.exec('app', entry(id(), id(), acc.expense!, acc.bank!, { kind: 'simple' }))).toBeNull();
  });

  it('reverses an entry even when a register has taken the account over since', async () => {
    const tx = id();
    await must(h, 'app', entry(tx, id(), acc.expense!, acc.accrued!));
    await must(h, 'admin', `UPDATE inventory_products SET inventory_account_code = '2900' WHERE tenant_id = '${T}'`);
    expect(await h.exec('app', entry(id(), id(), acc.expense!, acc.accrued!))).toMatch(G31);
    expect(await h.exec('app', entry(id(), id(), acc.accrued!, acc.expense!, { reverses: tx }))).toBeNull();
    await must(h, 'admin', `UPDATE inventory_products SET inventory_account_code = '5150' WHERE tenant_id = '${T}'`);
  });

  it('moves no stock', async () => {
    const tx = id();
    await must(h, 'app', entry(tx, id(), acc.expense!, acc.accrued!));
    const product = await h.scalar('admin', `SELECT id FROM inventory_products WHERE tenant_id = '${T}'`);
    expect(
      await h.exec('app', `INSERT INTO inventory_movements(tenant_id,movement_type,product_id,quantity,transaction_id,movement_date) VALUES ('${T}','adjustment','${product}',1,'${tx}','2026-04-15')`),
    ).toMatch(G31);
  });
});
