import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** Company backup round trip for cheques, withholding, stocktakes and fixed assets (v2.58.1): export one company, restore into an empty one. */
const runPg = process.env.COREGUARD_PILOT === '1';
vi.mock('server-only', () => ({}));

const COUNTED = [
  'cheques',
  'withholding_deductions',
  'stocktake_schedules',
  'stocktake_campaigns',
  'stocktake_sessions',
  'stocktake_lines',
  'stocktake_events',
  'asset_settings',
  'asset_categories',
  'asset_departments',
  'assets',
  'asset_acceptances',
  'asset_files',
] as const;

describe.skipIf(!runPg)('backup and restore of cheques, withholding, stocktakes and fixed assets', () => {
  let adminUrl: string;
  let sql: postgres.Sql;
  const seeds: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>[] = [];

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    adminUrl = assertPilotTargets().databaseUrl;
    (await import('../../../scripts/coreguard/archive-fixture')).useAdminForRestore(adminUrl);
    sql = postgres(adminUrl, { max: 1, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
    for (const seed of seeds) await cleanupPilotSeed(adminUrl, seed);
  }, 120_000);

  async function fill(tenantId: string, ownerId: string) {
    const acct = await sql<{ id: string }[]>`select id from accounts where tenant_id = ${tenantId} order by code limit 1`;
    const accountId = acct[0]!.id;
    const ids = { party: randomUUID(), txn: randomUUID(), doc: randomUUID(), session: randomUUID(), line: randomUUID(), schedule: randomUUID(), campaign: randomUUID(), cat: randomUUID(), asset: randomUUID(), dept: randomUUID(), acc: randomUUID() };
    const { asArchiveRestore } = await import('../../../scripts/coreguard/archive-fixture');
    await asArchiveRestore(sql, tenantId, async (tx) => {
      await tx`insert into parties (id, tenant_id, name, is_vendor) values (${ids.party}, ${tenantId}, 'ZZ-TEST Nimal Perera', '1')`;
      await tx`insert into transactions (id, tenant_id, user_id, date, description, direction, party, payment_account_id, payment_method, accounting_type, amount)
               values (${ids.txn}, ${tenantId}, ${ownerId}, '2026-12-10', 'ZZ-TEST draft payment', 'out', 'ZZ-TEST Nimal Perera', ${accountId}, 'bank', 'expense', 90000)`;
      await tx`insert into business_documents (id, tenant_id, user_id, party_id, document_type, document_number, issue_date, subtotal, total, balance_due, status)
               values (${ids.doc}, ${tenantId}, ${ownerId}, ${ids.party}, 'purchase_order', 'ZZ-TEST PO-1', '2026-12-10', 90000, 90000, 0, 'draft')`;
      await tx`insert into withholding_deductions (tenant_id, payment_transaction_id, party_id, document_id, account_id, certificate_number, deducted_on, month, gross_amount, amount, rate_bp, created_by)
               values (${tenantId}, ${ids.txn}, ${ids.party}, ${ids.doc}, ${accountId}, 'WHT-202612-0001', '2026-12-10', '2026-12', 150000, 7500, 500, ${ownerId})`;
      await tx`insert into cheques (tenant_id, party_id, cheque_number, bank_name, cheque_date, received_on, amount, created_by)
               values (${tenantId}, ${ids.party}, '000123', 'ZZ-TEST Bank', '2026-12-20', '2026-12-10', 25000, ${ownerId})`;
      await tx`insert into stocktake_schedules (id, tenant_id, name, location_ids, count_type, repeat_every, next_due, created_by)
               values (${ids.schedule}, ${tenantId}, 'ZZ-TEST Month end', '["none"]'::jsonb, 'full', 'month', '2027-01-10', ${ownerId})`;
      await tx`insert into stocktake_campaigns (id, tenant_id, reference, name, schedule_id, accounting_date, started_by)
               values (${ids.campaign}, ${tenantId}, 'CMP-20261210-01', 'ZZ-TEST Year end', ${ids.schedule}, '2026-12-10', ${ownerId})`;
      await tx`insert into stocktake_sessions (id, tenant_id, reference, count_type, costing_method, accounting_date, state, started_by, closed_by, campaign_id)
               values (${ids.session}, ${tenantId}, 'ZZ-TEST ST-1', 'full', 'fifo', '2026-12-10', 'closed', ${ownerId}, ${ownerId}, ${ids.campaign})`;
      await tx`insert into stocktake_lines (id, tenant_id, session_id, found_description) values (${ids.line}, ${tenantId}, ${ids.session}, 'ZZ-TEST found box')`;
      await tx`insert into stocktake_events (tenant_id, session_id, line_id, action, actor) values (${tenantId}, ${ids.session}, ${ids.line}, 'counted', ${ownerId})`;
      await tx`insert into asset_settings (tenant_id) values (${tenantId})`;
      await tx`insert into asset_categories (id, tenant_id, name, kind, method, cost_account_id, disposal_account_id)
               values (${ids.cat}, ${tenantId}, 'ZZ-TEST Land', 'land', 'none', ${accountId}, ${accountId})`;
      await tx`insert into asset_departments (id, tenant_id, name) values (${ids.dept}, ${tenantId}, 'ZZ-TEST Accounts')`;
      await tx`insert into assets (id, tenant_id, tag, name, category_id, method, cost, acquired_on, start_month, source, custodian_department_id, created_by)
               values (${ids.asset}, ${tenantId}, 'AST-0001', 'ZZ-TEST Plot', ${ids.cat}, 'none', 500000, '2026-12-01', '2026-12', 'in_books', ${ids.dept}, ${ownerId})`;
      await tx`insert into asset_acceptances (id, tenant_id, token, department_id, requested_by, expires_at, accepted_at, signer_name, signature_key)
               values (${ids.acc}, ${tenantId}, ${randomUUID().replace(/-/g, '')}, ${ids.dept}, ${ownerId}, now() + interval '7 days', now(), 'ZZ-TEST Signer', ${`tenants/${tenantId}/assets/signatures/s.png`})`;
      await tx`insert into asset_files (tenant_id, asset_id, kind, storage_key, file_name, content_type, size_bytes, created_by)
               values (${tenantId}, ${ids.asset}, 'photo', ${`tenants/${tenantId}/assets/photos/p.jpg`}, 'p.jpg', 'image/jpeg', 10, ${ownerId})`;
    });
    return ids;
  }

  async function backup(tenantId: string) {
    const { withTenantContext } = await import('@bookone/db');
    const { snapshotTenantTables, trialBalanceHash, buildArchiveEnvelope, collectLiveStoragePointers } = await import('../../db/src/archive/snapshot');
    const { ARCHIVE_FORMAT, ARCHIVE_SCHEMA_VERSION } = await import('../../db/src/archive/format');
    const { encryptArchivePayload, sha256Hex } = await import('../../db/src/archive/crypto');
    const { tables, rowCounts } = await withTenantContext(tenantId, () => snapshotTenantTables(tenantId));
    const pointers = await withTenantContext(tenantId, () => collectLiveStoragePointers(tenantId));
    const tb = await withTenantContext(tenantId, () => trialBalanceHash(tenantId));
    const manifest = {
      format: ARCHIVE_FORMAT,
      exportId: randomUUID(),
      schemaVersion: ARCHIVE_SCHEMA_VERSION,
      appVersion: 'test',
      appCommit: 'test',
      exportedAt: new Date().toISOString(),
      sourceTenantId: tenantId,
      sourceName: 'ZZ-TEST source',
      sourceSlug: 'zz-test-source',
      kind: 'data' as const,
      dataSha256: sha256Hex(JSON.stringify(tables)),
      filesSha256: '',
      fileCount: 0,
      rowCounts,
      integrity: { trialBalanceHash: tb },
    };
    const file = encryptArchivePayload(buildArchiveEnvelope({ kind: 'data', manifest, tables }), 'ZZ-TEST-backup-pass');
    return { file, rowCounts, pointers };
  }

  async function counts(tenantId: string) {
    const out: Record<string, number> = {};
    for (const t of COUNTED) out[t] = Number((await sql`select count(*)::int as n from ${sql(t)} where tenant_id = ${tenantId}`)[0]!.n);
    return out;
  }

  it('restores every row into an empty company; people, links and files follow; QR codes never clash', async () => {
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    const seed = await seedPilotCompanies(adminUrl);
    seeds.push(seed);
    const { alpha, beta } = seed.companies;
    await fill(alpha.tenantId, alpha.owner.id);
    const sourceCode = (await sql`select code from asset_codes where tenant_id = ${alpha.tenantId} and retired_at is null`)[0]!.code as string;

    const { file, rowCounts, pointers } = await backup(alpha.tenantId);
    for (const t of COUNTED) expect(rowCounts[t], t).toBeGreaterThan(0);
    expect(pointers).toEqual(expect.arrayContaining([`tenants/${alpha.tenantId}/assets/photos/p.jpg`, `tenants/${alpha.tenantId}/assets/signatures/s.png`]));

    const { restoreTenantDataArchive } = await import('../../db/src/archive/restore');
    const res = await restoreTenantDataArchive({ tenantId: beta.tenantId, restorerUserId: beta.owner.id, file, password: 'ZZ-TEST-backup-pass' });
    expect(res, JSON.stringify(res)).toMatchObject({ ok: true });
    expect(await counts(beta.tenantId)).toEqual(await counts(alpha.tenantId));

    const ev = await sql`select actor from stocktake_events where tenant_id = ${beta.tenantId}`;
    expect(ev[0]!.actor).toBe(beta.owner.id);
    const cmp = await sql`select c.reference, c.started_by, s.name, s.created_by from stocktake_sessions x join stocktake_campaigns c on c.id = x.campaign_id
                          join stocktake_schedules s on s.id = c.schedule_id where x.tenant_id = ${beta.tenantId}`;
    expect(cmp[0]).toMatchObject({ reference: 'CMP-20261210-01', name: 'ZZ-TEST Month end', started_by: beta.owner.id, created_by: beta.owner.id });
    const wht = await sql`select w.certificate_number, d.document_number from withholding_deductions w join business_documents d on d.id = w.document_id where w.tenant_id = ${beta.tenantId}`;
    expect(wht[0]).toMatchObject({ certificate_number: 'WHT-202612-0001', document_number: 'ZZ-TEST PO-1' });
    const acc = await sql`select token, signature_key from asset_acceptances where tenant_id = ${beta.tenantId}`;
    const srcAcc = await sql`select token from asset_acceptances where tenant_id = ${alpha.tenantId}`;
    expect(acc[0]!.token).not.toBe(srcAcc[0]!.token);
    expect(acc[0]!.signature_key).toBe(`tenants/${beta.tenantId}/assets/signatures/s.png`);
    const file2 = await sql`select storage_key from asset_files where tenant_id = ${beta.tenantId}`;
    expect(file2[0]!.storage_key).toBe(`tenants/${beta.tenantId}/assets/photos/p.jpg`);
    // The original company still holds its QR code: the restored asset gets a new one (reprint its label).
    const codes = await sql`select code from asset_codes where tenant_id = ${beta.tenantId} and retired_at is null`;
    expect(codes).toHaveLength(1);
    expect(codes[0]!.code).not.toBe(sourceCode);

    // When the code is free (the original company is gone), the restored asset keeps its label.
    const again = await seedPilotCompanies(adminUrl);
    seeds.push(again);
    const { asArchiveRestore } = await import('../../../scripts/coreguard/archive-fixture');
    await asArchiveRestore(sql, null, async (tx) => {
      await tx`delete from asset_codes where code = ${sourceCode}`;
    });
    const res2 = await restoreTenantDataArchive({ tenantId: again.companies.beta.tenantId, restorerUserId: again.companies.beta.owner.id, file, password: 'ZZ-TEST-backup-pass' });
    expect(res2, JSON.stringify(res2)).toMatchObject({ ok: true });
    const kept = await sql`select code from asset_codes where tenant_id = ${again.companies.beta.tenantId} and retired_at is null`;
    expect(kept.map((r) => r.code)).toEqual([sourceCode]);
  }, 240_000);
});
