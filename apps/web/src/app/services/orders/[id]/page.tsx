import { notFound, redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { OrderView } from '@/components/services/order-view';
import { orderDetail } from '@/lib/service-orders';
import { customerViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Order' };
export const dynamic = 'force-dynamic';

export default async function ServiceOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ paid?: string }> }) {
  const { id } = await params;
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/services');
  }
  if (tenant.externalAccess) redirect('/?denied=1');
  const order = await orderDetail(id, await customerViewer());
  if (!order) notFound();
  const { paid } = await searchParams;
  return (
    <BookOneShell active="Service orders" tenant={tenant}>
      <div className="workspace ux-page">
        {paid && order.status === 'awaiting_payment' ? (
          <div className="hub-notice" role="status">
            Thank you. The order moves on as soon as the bank confirms the payment. That takes a minute; do not pay again. <a href={`/services/orders/${id}?paid=1`}>Look again</a>
          </div>
        ) : null}
        <OrderView order={order} side="customer" />
      </div>
    </BookOneShell>
  );
}
