/** Guard G26 part 8 (migration 090): the access gate (docs/PARTNER_PROGRAMME_DESIGN.md section 6.10). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, postingSql, seedCleanCompany, type Company } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const G26 = /COREGUARD G26/;
const inTenant = (tenant: string, sql: string) => `BEGIN; SET LOCAL app.current_tenant_id = '${tenant}'; ${sql}; COMMIT;`;

describe.skipIf(!runPostgres)('G26 part 8: the access gate', () => {
  let h: Harness;
  let c: Company;

  const setStatus = (status: string, reason: string | null = 'operator', actor: string | null = null) =>
    must(
      h,
      'admin',
      `UPDATE tenants SET status = '${status}', access_reason = ${reason ? `'${reason}'` : 'NULL'},
         access_changed_by = ${actor ? `'${actor}'` : 'NULL'}, access_note = 'test' WHERE id = '${c.tenant}'`,
    );
  const state = (tenant: string) => h.scalar('admin', `SELECT public.tenant_access_state('${tenant}')`);
  /** One query as the app role inside a company; the first column of the first row. */
  async function asTenant(tenant: string, query: string): Promise<string> {
    const sql = h.connect('app');
    try {
      const out = await sql.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL app.current_tenant_id = '${tenant}'`);
        return tx.unsafe(query);
      });
      const first = (out as unknown as Array<Record<string, unknown>>)[0];
      return first ? String(Object.values(first)[0]) : '';
    } finally {
      await sql.end({ timeout: 5 });
    }
  }
  const capital = () => postingSql(c, '2026-03-01', [['1100', 'debit', '10'], ['3000', 'credit', '10']]).sql;

  /** One row of each gated table that would pass every other guard in a full company. */
  const rows = () => ({
    transactions: capital(),
    inventory_movements: `INSERT INTO inventory_movements(tenant_id,movement_type,product_id,quantity,unit_cost,to_location_id,movement_date)
      VALUES ('${c.tenant}','adjustment','${c.product}',1,1,'${c.L1}','2026-03-01')`,
    settlement_allocations: `INSERT INTO settlement_allocations(tenant_id,payment_transaction_id,invoice_transaction_id,allocated_amount,
        operation_key,payer_party_id,debtor_party_id)
      VALUES ('${c.tenant}','${c.receipt.tx}','${c.invoice.tx}',1,'gate-${randomUUID()}','${c.customer}','${c.customer}')`,
    business_documents: `INSERT INTO business_documents(tenant_id,document_type,status) VALUES ('${c.tenant}','quotation','draft')`,
  });

  beforeAll(async () => {
    h = await createHarness('accessgate090', ['sentinel_tables.sql']); // runs 090 twice, as every start does
    c = await seedCleanCompany(h);
  });
  afterAll(async () => {
    await h?.drop();
  });

  describe('the one decision', () => {
    it('is full for an active company and for an archived one, as before', async () => {
      expect(await state(c.tenant)).toBe('full');
      const archived = randomUUID();
      await must(h, 'admin', `INSERT INTO tenants(id,name,status) VALUES ('${archived}','Archived','archived')`);
      expect(await state(archived)).toBe('full');
    });
    it('is suspended for a company that does not exist (fail closed)', async () => {
      expect(await state(randomUUID())).toBe('suspended');
    });
  });

  describe('status values and reasons', () => {
    it('refuses an unknown status', async () => {
      expect(await h.exec('admin', `UPDATE tenants SET status = 'frozen' WHERE id = '${c.tenant}'`)).toMatch(G26);
    });
    it('refuses read-only or suspended without a known reason', async () => {
      expect(await h.exec('admin', `UPDATE tenants SET status = 'read_only', access_reason = NULL WHERE id = '${c.tenant}'`)).toMatch(G26);
      expect(await h.exec('admin', `UPDATE tenants SET status = 'suspended', access_reason = 'because' WHERE id = '${c.tenant}'`)).toMatch(G26);
      expect(await state(c.tenant)).toBe('full');
    });
  });

  describe('a read-only company', () => {
    beforeAll(() => setStatus('read_only', 'billing'));
    afterAll(() => setStatus('active', null));

    it('is read_only', async () => {
      expect(await state(c.tenant)).toBe('read_only');
    });
    for (const table of ['transactions', 'inventory_movements', 'settlement_allocations', 'business_documents'] as const) {
      it(`refuses a new row in ${table}`, async () => {
        const error = await h.exec('app', inTenant(c.tenant, rows()[table]));
        expect(error).toMatch(G26);
        expect(error).toMatch(/read-only/);
      });
    }
    it('refuses a journal entry even on a transaction that already exists', async () => {
      const sql = `INSERT INTO journal_entries(tenant_id,user_id,transaction_id,entry_date) VALUES ('${c.tenant}','${c.user}','${c.capital.tx}','2026-03-01')`;
      expect(await h.exec('app', inTenant(c.tenant, sql))).toMatch(G26);
    });
    it('still lets the books be read', async () => {
      expect(Number(await asTenant(c.tenant, `SELECT count(*) FROM journal_entries WHERE tenant_id = '${c.tenant}'`))).toBeGreaterThan(0);
    });
    it('lets the logged maintenance path through (archive restore)', async () => {
      const sql = `BEGIN; SET LOCAL bookone.ledger_maintenance = 'archive_restore';
        INSERT INTO business_documents(tenant_id,document_type,status) VALUES ('${c.tenant}','quotation','draft'); COMMIT;`;
      expect(await h.exec('maint', sql)).toBeNull();
    });
  });

  describe('a suspended company', () => {
    beforeAll(() => setStatus('suspended', 'operator'));
    afterAll(() => setStatus('active', null));

    it('is suspended and refuses postings', async () => {
      expect(await state(c.tenant)).toBe('suspended');
      const error = await h.exec('app', inTenant(c.tenant, capital()));
      expect(error).toMatch(G26);
      expect(error).toMatch(/suspended/);
    });
  });

  describe('back to active', () => {
    it('posts again, every gated table', async () => {
      await setStatus('read_only', 'operator');
      await setStatus('active', null);
      expect(await state(c.tenant)).toBe('full');
      for (const sql of Object.values(rows())) {
        expect(await h.exec('app', inTenant(c.tenant, sql))).toBeNull();
      }
    });
  });

  describe('the access history', () => {
    it('records every change of status with its reason and who made it, and nothing else', async () => {
      const actor = randomUUID();
      const before = Number(await h.scalar('admin', `SELECT count(*) FROM tenant_access_events WHERE tenant_id = '${c.tenant}'`));
      await setStatus('suspended', 'abuse', actor);
      await must(h, 'admin', `UPDATE tenants SET name = 'Renamed' WHERE id = '${c.tenant}'`);
      await setStatus('active', null, actor);
      const after = Number(await h.scalar('admin', `SELECT count(*) FROM tenant_access_events WHERE tenant_id = '${c.tenant}'`));
      expect(after - before).toBe(2);
      expect(
        await h.scalar(
          'admin',
          `SELECT from_status || '>' || to_status || ':' || reason || ':' || actor_user_id FROM tenant_access_events
            WHERE tenant_id = '${c.tenant}' ORDER BY created_at DESC, id OFFSET 1 LIMIT 1`,
        ),
      ).toBe(`active>suspended:abuse:${actor}`);
    });
    it('records a company created already suspended', async () => {
      const t = randomUUID();
      await must(h, 'admin', `INSERT INTO tenants(id,name,status,access_reason) VALUES ('${t}','New','suspended','operator')`);
      expect(await h.scalar('admin', `SELECT to_status FROM tenant_access_events WHERE tenant_id = '${t}'`)).toBe('suspended');
    });
    it('is never changed or deleted', async () => {
      expect(await h.exec('admin', `UPDATE tenant_access_events SET reason = 'operator' WHERE tenant_id = '${c.tenant}'`)).toMatch(G26);
      expect(await h.exec('admin', `DELETE FROM tenant_access_events WHERE tenant_id = '${c.tenant}'`)).toMatch(G26);
    });
    it('shows a company only its own history', async () => {
      const other = randomUUID();
      await must(h, 'admin', `INSERT INTO tenants(id,name,status,access_reason) VALUES ('${other}','Other','read_only','billing')`);
      expect(await asTenant(c.tenant, `SELECT count(*) FROM tenant_access_events WHERE tenant_id = '${other}'`)).toBe('0');
      expect(Number(await asTenant(other, `SELECT count(*) FROM tenant_access_events WHERE tenant_id = '${other}'`))).toBe(1);
    });
  });

  describe('suspension no longer voids a company', () => {
    it('clears voided_at on an old-style suspended company when the migration runs again', async () => {
      const t = randomUUID();
      await must(h, 'admin', `INSERT INTO tenants(id,name,status,access_reason,voided_at) VALUES ('${t}','Old','suspended','operator',now())`);
      const migration = (await import('node:fs')).readFileSync(
        (await import('node:path')).resolve(__dirname, '../../db/migrations/090_access_gate.sql'),
        'utf8',
      );
      await must(h, 'admin', migration);
      expect(await h.scalar('admin', `SELECT coalesce(voided_at::text, 'none') FROM tenants WHERE id = '${t}'`)).toBe('none');
    });
  });
});
