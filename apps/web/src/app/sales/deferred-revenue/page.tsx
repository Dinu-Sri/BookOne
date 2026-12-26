import { withTenantContext } from '@bookone/db';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { DeferredRevenueScreen } from '@/components/sales/deferred-revenue-screen';
import { accountsScreenAccess } from '@/lib/accounts-screen-access';
import { deferredSettings, nextRelease, releaseRuns, schedules } from '@/lib/deferred-revenue';

export const metadata = { title: 'Deferred revenue' };

/** Sales → Deferred revenue: what was billed up front, and the month-end release of what was earned. */
export default async function DeferredRevenuePage() {
  const { tenant, tenantId, canWrite } = await accountsScreenAccess('/sales/deferred-revenue');
  const data = await withTenantContext(tenantId, async () => {
    const all = await schedules(tenantId);
    return { all, next: nextRelease(all), runs: await releaseRuns(tenantId), release: (await deferredSettings(tenantId)).release };
  });
  return (
    <BookOneShell active="Deferred revenue" tenant={tenant}>
      <DeferredRevenueScreen {...data} canWrite={canWrite} />
    </BookOneShell>
  );
}
