import { redirect } from 'next/navigation';
import { ClientWork } from '@/components/resellers/client-work';
import { hubContext } from '@/lib/partner-hub-session';
import { clientWork } from '@/lib/reseller-work';
import { wholesalePrices } from '@/lib/resellers';

export const metadata = { title: 'Client · Partner Hub' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One client of a reseller: its package, add-ons, people and what the reseller changed. Never its books. */
export default async function HubClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/clients');
  const p = ctx.current;
  // People and packages are for the reseller's owners and admins, with two-factor sign-in on.
  if (!p || !ctx.user.twoFactor || !['owner', 'admin'].includes(p.hubRole) || !UUID.test(id)) redirect('/hub/clients');
  const data = await clientWork(p.partnerId, id);
  if (!data) redirect('/hub/clients');
  return (
    <div className="hub-page">
      <ClientWork data={data} prices={await wholesalePrices()} canDecide={p.status === 'active'} />
    </div>
  );
}
