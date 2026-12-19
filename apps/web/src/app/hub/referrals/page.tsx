import { redirect } from 'next/navigation';
import { ReferralsScreen } from '@/components/hub/referrals-screen';
import { hubContext } from '@/lib/partner-hub-session';
import { hubPartner } from '@/lib/partners';
import { publicOrigin } from '@/lib/public-origin';
import { hubReferrals } from '@/lib/referrals';

export const metadata = { title: 'Referrals · Partner Hub' };
export const dynamic = 'force-dynamic';

/** Partner Hub → Referrals (docs/PARTNER_PROGRAMME_DESIGN.md 9, 16.2). */
export default async function HubReferralsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/referrals');
  if (!ctx.current) redirect('/hub');
  const p = await hubPartner(ctx.current.partnerId, ctx.user.userId);
  if (!p) redirect('/hub');
  const data = await hubReferrals(p.id, ctx.user.userId, p.tradingName ?? p.legalName);
  if (!data) redirect('/hub');
  const { tab } = await searchParams;
  return (
    <div className="hub-page">
      <ReferralsScreen partnerId={p.id} data={data} origin={await publicOrigin()} canWrite={ctx.user.twoFactor && !['refused', 'terminated', 'suspended'].includes(p.status)} initial={tab} />
    </div>
  );
}
