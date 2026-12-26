import 'server-only';
import { redirect } from 'next/navigation';
import { requireTenantContext } from '@bookone/auth';
import { getTenantInfo } from '@/app/actions/workspace';
import { jobCanWrite } from '@/lib/access';

/** Month-end screens outside the Accounting menu's own pages (deferred revenue, foreign currency) use the Accounts permission. */
export async function accountsScreenAccess(from: string) {
  let tenant;
  let user;
  try {
    [tenant, user] = await Promise.all([getTenantInfo(), requireTenantContext()]);
  } catch {
    redirect(`/login?from=${encodeURIComponent(from)}`);
  }
  if ((tenant.accessByLabel?.Accounts ?? 'none') === 'none') redirect(tenant.landingHref ?? '/?denied=1');
  return { tenant, tenantId: user.tenantId, canWrite: jobCanWrite(tenant, 'Accounts') };
}
