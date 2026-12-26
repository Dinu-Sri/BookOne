import { redirect } from 'next/navigation';
import { withTenantContext } from '@bookone/db';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { PayoutForm } from '@/components/settlements/payout-form';
import { listChannels, openItems, payoutDetail } from '@/lib/settlements';
import { sriLankaToday } from '@/lib/sri-lanka-day';
import { payoutAccounts, payoutsAccess } from '../access';

export const metadata = { title: 'New payout' };

/** A new payout of one channel, or a change of a draft (`?draft=`). */
export default async function NewPayoutPage({ searchParams }: { searchParams: Promise<{ channel?: string; draft?: string }> }) {
  const query = await searchParams;
  const { tenant, tenantId, canWrite } = await payoutsAccess('/ecommerce/payouts');
  if (!canWrite) redirect('/ecommerce/payouts');
  const data = await withTenantContext(tenantId, async () => {
    const detail = query.draft ? await payoutDetail(tenantId, query.draft) : null;
    if (query.draft && detail?.payout.status !== 'draft') return null;
    const channels = (await listChannels(tenantId)).filter((c) => c.active || c.id === detail?.payout.channelId);
    const channel = channels.find((c) => c.id === (detail?.payout.channelId ?? query.channel)) ?? channels[0];
    if (!channel) return null;
    return {
      channel, channels, draft: detail?.payout ?? null,
      chosen: detail?.lines.flatMap((l) => (l.transactionId ? [l.transactionId] : [])) ?? [],
      items: await openItems(tenantId, channel, detail?.payout.id ?? null),
      banks: (await payoutAccounts(tenantId)).bank,
    };
  });
  if (!data) redirect('/ecommerce/payouts');
  return (
    <BookOneShell active="Payouts" tenant={tenant}>
      {/* Another gateway is another form: nothing chosen for one stays for the other. */}
      <PayoutForm key={data.draft?.id ?? data.channel.id} {...data} today={sriLankaToday()} />
    </BookOneShell>
  );
}
