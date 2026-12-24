import { redirect } from 'next/navigation';
import { NewClientForm } from '@/components/resellers/client-work';
import { formatPriceText } from '@/lib/billing-words';
import { hubContext } from '@/lib/partner-hub-session';
import { hubPartner } from '@/lib/partners';
import { wholesalePrices } from '@/lib/resellers';

export const metadata = { title: 'New client · Partner Hub' };
export const dynamic = 'force-dynamic';

export default async function HubNewClientPage() {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/clients/new');
  const p = ctx.current;
  if (!p || !ctx.user.twoFactor || !['owner', 'admin'].includes(p.hubRole)) redirect('/hub/clients');
  const me = await hubPartner(p.partnerId, ctx.user.userId);
  if (p.status !== 'active' || !me?.roles.some((r) => r.role === 'reseller' && r.status === 'active')) redirect('/hub/clients');
  const licence = (await wholesalePrices()).find((x) => x.code === 'licence');
  return (
    <div className="hub-page">
      <NewClientForm price={licence ? formatPriceText(licence.amount) : null} />
    </div>
  );
}
