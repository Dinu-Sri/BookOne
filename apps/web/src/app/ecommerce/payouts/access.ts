import 'server-only';
import { redirect } from 'next/navigation';
import { requireTenantContext } from '@bookone/auth';
import { and, accounts, asc, db, eq, isNull } from '@bookone/db';
import { getTenantInfo } from '@/app/actions/workspace';
import { jobCanWrite } from '@/lib/access';

/** Payouts are money customers paid, so they use the Receive Payments permission and the E-commerce module switch. */
export async function payoutsAccess(from: string) {
  let tenant;
  let user;
  try {
    [tenant, user] = await Promise.all([getTenantInfo(), requireTenantContext()]);
  } catch {
    redirect(`/login?from=${encodeURIComponent(from)}`);
  }
  if ((tenant.accessByLabel?.['Receive Payments'] ?? 'none') === 'none') redirect(tenant.landingHref ?? '/?denied=1');
  if (tenant.modules?.ecommerce === false) redirect(`${tenant.landingHref ?? '/'}?denied=1`);
  return { tenant, tenantId: user.tenantId, canWrite: jobCanWrite(tenant, 'Receive Payments') };
}

/** Accounts a person may choose here. Callers run inside withTenantContext. */
export async function payoutAccounts(tenantId: string) {
  const rows = await db().select({ code: accounts.code, name: accounts.name }).from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.isActive, '1'), eq(accounts.isGroup, '0'), isNull(accounts.voidedAt)))
    .orderBy(asc(accounts.code));
  return {
    clearing: rows.filter((a) => /^12(0[1-9]|[1-9]\d)$/.test(a.code)),
    fee: rows.filter((a) => /^[56]\d{3}$/.test(a.code)),
    bank: rows.filter((a) => /^1[01]\d\d$/.test(a.code)),
  };
}
