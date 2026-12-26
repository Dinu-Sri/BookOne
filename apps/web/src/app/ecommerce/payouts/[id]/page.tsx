import { notFound } from 'next/navigation';
import { withTenantContext } from '@bookone/db';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { PayoutPage } from '@/components/settlements/payout-page';
import { payoutDetail, payoutEntry } from '@/lib/settlements';
import { sriLankaToday } from '@/lib/sri-lanka-day';
import { payoutsAccess } from '../access';

export const metadata = { title: 'Payout' };

export default async function OnePayoutPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { tenant, tenantId, canWrite } = await payoutsAccess(`/ecommerce/payouts/${id}`);
  const data = await withTenantContext(tenantId, async () => {
    const detail = await payoutDetail(tenantId, id);
    return detail && { ...detail, entry: await payoutEntry(tenantId, detail.payout) };
  });
  if (!data) notFound();
  return (
    <BookOneShell active="Payouts" tenant={tenant}>
      <PayoutPage {...data} canWrite={canWrite} today={sriLankaToday()} />
    </BookOneShell>
  );
}
