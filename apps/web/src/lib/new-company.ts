import 'server-only';
import { DEFAULT_CHART_OF_ACCOUNTS, classifiedSeedValues } from '@bookone/accounting';
import { seedJobsForTenant } from '@bookone/auth';
import { accounts, companyProfiles, inventorySettings, NEW_COMPANY_INVENTORY_SETTINGS, platformDb, platformSql, taxProfiles, tenants, withTenantContext } from '@bookone/db';
import type { TenantModules } from '@/lib/platform-modules';

type Tx = Parameters<Parameters<ReturnType<typeof platformDb>['transaction']>[0]>[0];

/** A new company with its profile, tax and stock settings and chart of accounts, inside the caller's transaction. */
export async function insertNewCompany(
  tx: Tx,
  input: { name: string; slug: string; modules: TenantModules; country?: string; baseCurrency?: string },
): Promise<string> {
  const name = input.name.trim();
  const [created] = await tx
    .insert(tenants)
    .values({ name, slug: input.slug, plan: 'starter', entityKind: 'company', rbacEnforced: true, modules: input.modules })
    .returning({ id: tenants.id });
  if (!created) throw new Error('Could not create company.');
  const tenantId = created.id;
  await tx.insert(companyProfiles).values({
    tenantId,
    legalName: name,
    country: (input.country ?? 'Sri Lanka').trim(),
    baseCurrency: (input.baseCurrency ?? 'LKR').trim().toUpperCase(),
    timezone: 'Asia/Colombo',
  });
  await tx.insert(taxProfiles).values({ tenantId });
  // D1 (2026-12-21): a new company values stock by FIFO, an LKAS 2 method.
  await tx.insert(inventorySettings).values({ tenantId, ...NEW_COMPANY_INVENTORY_SETTINGS });
  await tx.insert(accounts).values(DEFAULT_CHART_OF_ACCOUNTS.map((account) => ({ tenantId, ...classifiedSeedValues(account) })));
  return tenantId;
}

/** A short name no other company has, from the company's name. */
export async function freeSlug(name: string): Promise<string> {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'company';
  for (let i = 1; i <= 30; i += 1) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const [r] = await platformSql()`SELECT public.bookone_platform_slug_exists(${slug}) AS taken`;
    if (!r?.taken) return slug;
  }
  return `${base}-${Date.now()}`;
}

/** The company's jobs, once it is saved. Returns the owner's job. */
export async function seedNewCompanyJobs(tenantId: string): Promise<string> {
  await withTenantContext(tenantId, () => seedJobsForTenant(tenantId));
  const [r] = await platformSql()`SELECT id FROM tenant_roles WHERE tenant_id = ${tenantId} AND slug = 'owner' AND voided_at IS NULL LIMIT 1`;
  if (!r) throw new Error('The owner job was not found.');
  return String(r.id);
}
