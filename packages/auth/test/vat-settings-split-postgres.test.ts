import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Tax menu (v2.66.0, docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md R1): the VAT fields left Sales settings for Tax → VAT settings.
 * Each form now saves only its own columns. Before the split one save wrote every column with defaults for missing
 * fields, so a Sales settings form without the VAT fields would have switched VAT registration off.
 */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({ assertPermission: async () => undefined, requireWriteOrRedirect: async () => undefined }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
}));

const actions = () => import('../../../apps/web/src/app/actions/sales-settings') as Promise<Record<string, (form: FormData) => Promise<void>>>;
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
/** Server actions end in a redirect; the test wants the address it went to. */
const redirectOf = async (run: Promise<void>) => {
  try {
    await run;
    return null;
  } catch (error) {
    const digest = String((error as { digest?: string }).digest ?? '');
    if (!digest.startsWith('NEXT_REDIRECT;')) throw error;
    return digest.slice('NEXT_REDIRECT;'.length);
  }
};

describe.skipIf(!runPg)('VAT settings and Sales settings save apart', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const row = async () =>
    (
      await sql`SELECT vat_registered, vat_rate_percent::text AS rate, export_vat_rate_percent::text AS export_rate,
        tax_invoice_dept_code AS dept, invoice_prefix, edit_lock_days FROM sales_settings WHERE tenant_id = ${who.tenantId}`
    )[0];

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    who.id = seed.companies.alpha.owner.id;
    who.tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1 });
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
    await sql`DELETE FROM sales_settings WHERE tenant_id = ${who.tenantId}`;
  }, 120_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) {
      const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
      await cleanupPilotSeed(databaseUrl, seed);
    }
  }, 120_000);

  it('VAT settings saves the four VAT columns, first time included', async () => {
    const to = await redirectOf(
      (await actions()).saveVatSettingsFromForm!(form({ vatRegistered: 'on', vatRatePercent: '18', exportVatRatePercent: '0', taxInvoiceDeptCode: '07' })),
    );
    expect(to).toBe('/tax/vat?flash=saved');
    expect(await row()).toMatchObject({ vat_registered: '1', rate: '18.00', export_rate: '0.00', dept: '07', invoice_prefix: 'INV' });
  });

  it('Sales settings, saved without any VAT field, leaves VAT registration and rates alone', async () => {
    const to = await redirectOf(
      (await actions()).saveSalesSettingsFromForm!(
        form({ defaultSaleChannel: 'local', defaultInvoiceKind: 'commercial', invoicePrefix: 'ZZINV', editLockDays: '3', allowThirdPartyPayments: 'on' }),
      ),
    );
    expect(to).toBe('/company/sales?flash=saved');
    expect(await row()).toMatchObject({ vat_registered: '1', rate: '18.00', dept: '07', invoice_prefix: 'ZZINV', edit_lock_days: 3 });
  });

  it('Sales settings ignores VAT fields an old open form still sends', async () => {
    await redirectOf(
      (await actions()).saveSalesSettingsFromForm!(
        form({ vatRatePercent: '5', taxInvoiceDeptCode: '99', defaultSaleChannel: 'local', defaultInvoiceKind: 'commercial', invoicePrefix: 'ZZINV', editLockDays: '3' }),
      ),
    );
    expect(await row()).toMatchObject({ vat_registered: '1', rate: '18.00', dept: '07' });
  });

  it('VAT settings leaves the invoice numbering alone, and turning VAT off is the VAT form only', async () => {
    await redirectOf((await actions()).saveVatSettingsFromForm!(form({ vatRatePercent: '18', exportVatRatePercent: '0', taxInvoiceDeptCode: '07' })));
    expect(await row()).toMatchObject({ vat_registered: '0', invoice_prefix: 'ZZINV', edit_lock_days: 3 });
  });

  it('a first Sales settings save, before any VAT save, starts with VAT off at the default rate', async () => {
    await sql`DELETE FROM sales_settings WHERE tenant_id = ${who.tenantId}`;
    await redirectOf((await actions()).saveSalesSettingsFromForm!(form({ defaultSaleChannel: 'local', defaultInvoiceKind: 'commercial' })));
    expect(await row()).toMatchObject({ vat_registered: '0', rate: '18.00', export_rate: '0.00', dept: '01' });
  });
});
