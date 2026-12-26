import Link from 'next/link';
import { redirect } from 'next/navigation';
import { orderTurn } from '@bookone/partners';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { HideServices } from '@/components/services/market-screens';
import { OrderTable } from '@/components/services/order-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { marketSettings, servicesShown } from '@/lib/marketplace';
import { listOrders } from '@/lib/service-orders';
import { customerViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Service orders' };
export const dynamic = 'force-dynamic';

/** Services → Service orders (docs/PARTNER_PROGRAMME_DESIGN.md 12.3): the company's orders, and whether Services is in its menu. */
export default async function ServiceOrdersPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/services/orders');
  }
  if (tenant.externalAccess) redirect('/?denied=1');
  const v = await customerViewer();
  const [settings, orders, shown] = await Promise.all([marketSettings(), listOrders(v), servicesShown(v.tenantId)]);
  if (!settings.open && orders.length === 0) redirect('/');
  const mine = orders.filter((o) => orderTurn(o.status) === 'customer').length;
  const { tab } = await searchParams;
  return (
    <BookOneShell active="Service orders" tenant={tenant}>
      <div className="workspace ux-page">
        <h1 className="sr-only">Service orders</h1>
        <ScreenTabs
          label="Service orders"
          initial={tab}
          actions={
            settings.open ? (
              <Link className="button primary" href="/services">
                Find a service
              </Link>
            ) : undefined
          }
          tabs={[
            { id: 'orders', label: v.manager ? 'Orders' : 'My orders', count: orders.length || undefined, tone: mine ? ('warning' as const) : undefined },
            ...(settings.open && v.manager ? [{ id: 'menu', label: 'Menu' }] : []),
          ]}
          panels={{
            orders: (
              <section className="ux-card" aria-label="Orders">
                <div className="ux-card-body">
                  <OrderTable rows={orders} side="customer" none="No orders yet." />
                </div>
              </section>
            ),
            menu: <HideServices hidden={!shown} />,
          }}
        />
      </div>
    </BookOneShell>
  );
}
