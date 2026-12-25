import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { OrderView } from '@/components/services/order-view';
import { orderDetail } from '@/lib/service-orders';
import { orderViewerFor } from '@/lib/support-viewer';
import { isPlatformAdmin } from '@/lib/platform-admin';

export const metadata = { title: 'Order · Control Room' };
export const dynamic = 'force-dynamic';

export default async function ControlRoomOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/marketplace');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const order = await orderDetail(id, await orderViewerFor('bookone'));
  if (!order) notFound();
  return (
    <BookOneShell active="Marketplace" tenant={tenant}>
      <div className="workspace ux-page">
        <OrderView order={order} side="bookone" />
      </div>
    </BookOneShell>
  );
}
