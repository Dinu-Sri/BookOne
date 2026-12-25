import { notFound, redirect } from 'next/navigation';
import { JOB_TEMPLATES } from '@bookone/auth';
import { ListingForm } from '@/components/services/hub-services';
import { categories, listing, providerSetup } from '@/lib/marketplace';
import { hubContext } from '@/lib/partner-hub-session';

export const metadata = { title: 'Listing · Partner Hub' };
export const dynamic = 'force-dynamic';

/** Partner Hub → Services → a listing; `new` writes the first version. */
export default async function HubListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/services');
  if (!ctx.current || !ctx.user.twoFactor || !['owner', 'admin'].includes(ctx.current.hubRole)) redirect('/hub/services');
  const [detail, cats, setup] = await Promise.all([id === 'new' ? null : listing(id, ctx.current.partnerId), categories(), providerSetup(ctx.current.partnerId, ctx.user.userId)]);
  if (id !== 'new' && !detail) notFound();
  // Nobody outside gets a customer's owner or admin job through an order.
  const jobs = JOB_TEMPLATES.filter((j) => j.key !== 'owner' && j.key !== 'admin').map((j) => ({ value: String(j.key), label: j.name }));
  return (
    <div className="hub-page">
      <ListingForm key={detail?.versions[0]?.id ?? 'new'} detail={detail} categories={cats} vat={setup.ownCompany?.vat ?? false} jobs={jobs} />
    </div>
  );
}
