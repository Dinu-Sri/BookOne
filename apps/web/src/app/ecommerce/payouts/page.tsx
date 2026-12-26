import { withTenantContext } from '@bookone/db';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { PayoutsScreen } from '@/components/settlements/payouts-screen';
import { jobCanWrite } from '@/lib/access';
import { channelStates, listPayouts } from '@/lib/settlements';
import { sriLankaToday } from '@/lib/sri-lanka-day';
import { payoutAccounts, payoutsAccess } from './access';

export const metadata = { title: 'Payouts' };

/** E-commerce → Payouts: what gateways and couriers still owe, and the payouts entered. */
export default async function PayoutsPage() {
  const { tenant, tenantId, canWrite } = await payoutsAccess('/ecommerce/payouts');
  const data = await withTenantContext(tenantId, async () => ({ states: await channelStates(tenantId), payouts: await listPayouts(tenantId), choices: await payoutAccounts(tenantId) }));
  return (
    <BookOneShell active="Payouts" tenant={tenant}>
      <PayoutsScreen {...data} canWrite={canWrite} canSetUp={jobCanWrite(tenant, 'Sales Settings')} today={sriLankaToday()} />
    </BookOneShell>
  );
}
