import 'server-only';
import { redirect } from 'next/navigation';
import { requireTenantContext } from '@bookone/auth';
import { getTenantInfo } from '@/app/actions/workspace';
import { jobCanWrite } from '@/lib/access';

/** Websites use the one Commerce API permission and the E-commerce module switch, like every E-commerce screen. */
export async function websitesAccess(from: string) {
  let tenant;
  let user;
  try {
    [tenant, user] = await Promise.all([getTenantInfo(), requireTenantContext()]);
  } catch {
    redirect(`/login?from=${from}`);
  }
  const level = tenant.accessByLabel?.['Commerce API'] ?? 'none';
  if (level === 'none') redirect(tenant.landingHref ?? '/?denied=1');
  if (tenant.modules?.ecommerce === false) redirect(`${tenant.landingHref ?? '/'}?denied=1`);
  return { tenant, tenantId: user.tenantId, userId: user.id, canWrite: jobCanWrite(tenant, 'Commerce API') };
}
