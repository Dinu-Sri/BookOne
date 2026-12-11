/** Guard G22 (migration 085): the loyalty points register (docs/LOYALTY_POINTS_DESIGN.md section 7). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/085_loyalty_points.sql');
const T = 'f9a00000-0000-0000-0000-000000000001';
const OTHER = 'f9a00000-0000-0000-0000-000000000002';
const U = 'f9a00000-0000-0000-0000-000000000003';
const CUST = 'f9a00000-0000-0000-0000-000000000004';
const CUST2 = 'f9a00000-0000-0000-0000-000000000005';
const VENDOR = 'f9a00000-0000-0000-0000-000000000006';
const THEIRS = 'f9a00000-0000-0000-0000-000000000007'; // another company's customer
const DOC_X = 'f9a00000-0000-0000-0000-000000000008'; // another company's document

let n = 0;
const id = () => `f9a10000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;

const entrySql = (e: { id: string; kind: string; points: number; value: number; party?: string; date?: string; expires?: string | null; extra?: string }) =>
  `INSERT INTO loyalty_entries(id,tenant_id,party_id,kind,points,value,entry_date,expires_on,operation_key,base_amount,earn_unit,points_per_unit,reason)
   VALUES ('${e.id}','${T}','${e.party ?? CUST}','${e.kind}',${e.points},${e.value},'${e.date ?? '2026-04-05'}',${e.expires === undefined ? `'2027-04-05'` : e.expires === null ? 'NULL' : `'${e.expires}'`},
     'op-${e.id}',${e.kind === 'earn' ? '4672.80,100,1' : 'NULL,NULL,NULL'},${e.kind === 'adjust' ? `'Correction'` : 'NULL'})${e.extra ?? ''}`;

async function earn(h: Harness, points: number, opts: { party?: string; expires?: string | null } = {}): Promise<string> {
  const e = id();
  await must(h, 'admin', entrySql({ id: e, kind: 'earn', points, value: points, ...opts }));
  return e;
}

const use = (consumer: string, lot: string, points: number) =>
  `INSERT INTO loyalty_consumptions(tenant_id,consumer_entry_id,lot_entry_id,points,value) VALUES ('${T}','${consumer}','${lot}',${points},${points})`;

describe.skipIf(!runPostgres)('G22 loyalty points register', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('loyalty085'); // runs 085 twice, as every start does
    await must(
      h,
      'admin',
      `ALTER TABLE parties ADD COLUMN IF NOT EXISTS kind varchar(20) NOT NULL DEFAULT 'customer';
       ALTER TABLE parties ADD COLUMN IF NOT EXISTS is_customer varchar(1) NOT NULL DEFAULT '0';
       INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Lanka Fresh'),('${OTHER}','Someone else');
       INSERT INTO parties(id,tenant_id,name,kind,is_customer) VALUES ('${CUST}','${T}','Nimal','customer','1'),('${CUST2}','${T}','Kumari','customer','1'),
         ('${VENDOR}','${T}','Rice mill','vendor','0'),('${THEIRS}','${OTHER}','Theirs','customer','1');
       INSERT INTO business_documents(id,tenant_id,document_type) VALUES ('${DOC_X}','${OTHER}','pos_sale');`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  it('points rows are never changed or deleted', async () => {
    const e = await earn(h, 46);
    expect(await h.exec('admin', `UPDATE loyalty_entries SET points = 460 WHERE id = '${e}'`)).toMatch(/COREGUARD G22/);
    expect(await h.exec('admin', `DELETE FROM loyalty_entries WHERE id = '${e}'`)).toMatch(/COREGUARD G22/);
  });

  it('kind, sign and value agree; points are never zero', async () => {
    expect(await h.exec('admin', entrySql({ id: id(), kind: 'earn', points: -5, value: -5 }))).toMatch(/COREGUARD G22/);
    expect(await h.exec('admin', entrySql({ id: id(), kind: 'redeem', points: 5, value: 5 }))).toMatch(/COREGUARD G22/);
    expect(await h.exec('admin', entrySql({ id: id(), kind: 'expire', points: 3, value: 3 }))).toMatch(/COREGUARD G22/);
    expect(await h.exec('admin', entrySql({ id: id(), kind: 'earn', points: 0, value: 0 }))).toMatch(/COREGUARD G22/);
    expect(await h.exec('admin', entrySql({ id: id(), kind: 'earn', points: 5, value: -5 }))).toMatch(/COREGUARD G22/);
    expect(await h.exec('admin', entrySql({ id: id(), kind: 'adjust', points: -2, value: -2 }))).toBeNull();
  });

  it("points belong to this company's customers and documents", async () => {
    expect(await h.exec('admin', entrySql({ id: id(), kind: 'earn', points: 5, value: 5, party: VENDOR }))).toMatch(/COREGUARD G22/);
    expect(await h.exec('admin', entrySql({ id: id(), kind: 'earn', points: 5, value: 5, party: THEIRS }))).toMatch(/COREGUARD G22/);
    const e = id();
    expect(
      await h.exec(
        'admin',
        `INSERT INTO loyalty_entries(id,tenant_id,party_id,kind,points,value,entry_date,operation_key,base_amount,earn_unit,points_per_unit,document_id)
         VALUES ('${e}','${T}','${CUST}','earn',5,5,'2026-04-05','op-${e}',500,100,1,'${DOC_X}')`,
      ),
    ).toMatch(/COREGUARD G22/);
  });

  it('earned points record the amount and rate the rule used', async () => {
    const e = id();
    expect(
      await h.exec('admin', `INSERT INTO loyalty_entries(id,tenant_id,party_id,kind,points,value,entry_date,operation_key) VALUES ('${e}','${T}','${CUST}','earn',5,5,'2026-04-05','op-${e}')`),
    ).toMatch(/COREGUARD G22/);
  });

  it('a spend uses no more than the lot has left or the row takes, from the same customer', async () => {
    const lot = await earn(h, 46);
    const spend = id();
    await must(h, 'admin', entrySql({ id: spend, kind: 'redeem', points: -40, value: -40 }));
    expect(await h.exec('admin', use(spend, lot, 41))).toMatch(/COREGUARD G22/); // more than the row takes
    expect(await h.exec('admin', use(spend, lot, 40))).toBeNull();
    const spend2 = id();
    await must(h, 'admin', entrySql({ id: spend2, kind: 'redeem', points: -10, value: -10 }));
    expect(await h.exec('admin', use(spend2, lot, 7))).toMatch(/COREGUARD G22/); // only 6 left on the lot
    const other = await earn(h, 20, { party: CUST2 });
    expect(await h.exec('admin', use(spend2, other, 5))).toMatch(/COREGUARD G22/); // another customer's points
    expect(await h.exec('admin', use(spend2, spend, 5))).toMatch(/COREGUARD G22/); // a spend is not a lot
    expect(await h.exec('admin', `UPDATE loyalty_consumptions SET points = 1 WHERE consumer_entry_id = '${spend}'`)).toMatch(/COREGUARD G22/);
  });

  it('points expire only on or after their expiry date', async () => {
    const lot = await earn(h, 30, { expires: '2027-04-05' });
    const early = id();
    await must(h, 'admin', entrySql({ id: early, kind: 'expire', points: -30, value: -30, date: '2027-04-04', expires: null }));
    expect(await h.exec('admin', use(early, lot, 30))).toMatch(/COREGUARD G22/);
    const due = id();
    await must(h, 'admin', entrySql({ id: due, kind: 'expire', points: -30, value: -30, date: '2027-04-05', expires: null }));
    expect(await h.exec('admin', use(due, lot, 30))).toBeNull();
    const never = await earn(h, 10, { expires: null });
    const exp = id();
    await must(h, 'admin', entrySql({ id: exp, kind: 'expire', points: -10, value: -10, date: '2030-01-01', expires: null }));
    expect(await h.exec('admin', use(exp, never, 10))).toMatch(/COREGUARD G22/);
  });

  it('maintenance may correct a row; the app login only sees its own company', async () => {
    const e = await earn(h, 5);
    expect(await h.exec('maint', `SET LOCAL bookone.ledger_maintenance = 'loyalty fix'; DELETE FROM loyalty_consumptions WHERE lot_entry_id = '${e}'`)).toBeNull();
    expect(await h.scalar('app', `SELECT count(*) FROM loyalty_entries`)).toBe('0');
  });
});
