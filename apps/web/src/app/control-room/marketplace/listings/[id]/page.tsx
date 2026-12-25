import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { ListingReview } from '@/components/services/control-market';
import { listing } from '@/lib/marketplace';
import { isPlatformAdmin } from '@/lib/platform-admin';

export const metadata = { title: 'Listing · Control Room' };
export const dynamic = 'force-dynamic';

export default async function ControlRoomListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/marketplace');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const d = await listing(id);
  if (!d) notFound();
  return (
    <BookOneShell active="Marketplace" tenant={tenant}>
      <div className="workspace ux-page">
        <ListingReview d={d} />
      </div>
    </BookOneShell>
  );
}
