import { notFound, redirect } from 'next/navigation';
import { OrderView } from '@/components/services/order-view';
import { orderDetail } from '@/lib/service-orders';
import { providerViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Order · Partner Hub' };
export const dynamic = 'force-dynamic';

export default async function HubOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await providerViewer().catch(() => null);
  if (!viewer) redirect('/hub/services');
  const order = await orderDetail(id, viewer);
  if (!order) notFound();
  return (
    <div className="hub-page">
      <OrderView order={order} side="provider" />
    </div>
  );
}
