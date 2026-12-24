/** Paper invoice numbers (migration 112): the same paper invoice is entered once. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const T = 'f3100000-0000-0000-0000-000000000001';
const OTHER = 'f3100000-0000-0000-0000-000000000002';
const TWICE = /cg_original_number_uidx/;
let n = 0;
const id = () => `f3110000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;

describe.skipIf(!runPostgres)('paper invoice numbers', () => {
  let h: Harness;
  const add = (number: string | null, o: { id?: string; tenant?: string; type?: string } = {}) =>
    `INSERT INTO business_documents(id,tenant_id,document_type,status,issue_date,original_number)
     VALUES ('${o.id ?? id()}','${o.tenant ?? T}','${o.type ?? 'sales_invoice'}','open','2026-04-15',${number === null ? 'NULL' : `'${number}'`});`;

  beforeAll(async () => {
    h = await createHarness('paper112');
    await must(h, 'admin', `INSERT INTO tenants(id,name) VALUES ('${T}','T'),('${OTHER}','O')`);
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('is taken once in a company, whatever the capitals and spaces', async () => {
    await must(h, 'app', add('A-1045'));
    for (const same of ['A-1045', 'a-1045', ' A-1045 ']) expect(await h.exec('app', add(same)), same).toMatch(TWICE);
    expect(await h.exec('app', add('A-1046'))).toBeNull();
    expect(await h.exec('app', add('A-1045', { tenant: OTHER }))).toBeNull();
  });

  it('invoices without one, and other documents, are not held to it', async () => {
    for (let i = 0; i < 2; i += 1) expect(await h.exec('app', add(null))).toBeNull();
    for (let i = 0; i < 2; i += 1) expect(await h.exec('app', add('Q-1', { type: 'quotation' }))).toBeNull();
  });

  it('a voided invoice frees its number', async () => {
    const doc = id();
    await must(h, 'app', add('B-7', { id: doc }));
    await must(h, 'app', `UPDATE business_documents SET voided_at = now(), status = 'void' WHERE id = '${doc}'`);
    expect(await h.exec('app', add('B-7'))).toBeNull();
    expect(await h.exec('app', `UPDATE business_documents SET voided_at = NULL WHERE id = '${doc}'`)).toMatch(TWICE);
  });
});
