import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { BrowseServices, HideServices } from '@/components/services/market-screens';
import { OrderTable } from '@/components/services/order-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { marketSettings, offers, servicesShown, suggestions } from '@/lib/marketplace';
import { listOrders } from '@/lib/service-orders';
import { customerViewer } from '@/lib/support-viewer';
import { orderTurn } from '@bookone/partners';

export const metadata = { title: 'Services' };
export const dynamic = 'force-dynamic';

/** Services (docs/PARTNER_PROGRAMME_DESIGN.md 12.2, 12.3): what providers offer, and the company's orders. */
export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/services');
  }
  // Services are ordered by the company's own people, never by a partner in its books.
  if (tenant.externalAccess) redirect('/?denied=1');
  const v = await customerViewer();
  const [settings, orders, shown] = await Promise.all([marketSettings(), listOrders(v), servicesShown(v.tenantId)]);
  if (!settings.open && orders.length === 0) redirect('/');
  const [list, suggested] = settings.open ? await Promise.all([offers(), suggestions(v.tenantId)]) : [[], {}];
  const mine = orders.filter((o) => orderTurn(o.status) === 'customer').length;
  const { tab } = await searchParams;
  return (
    <BookOneShell active="Services" tenant={tenant}>
      <div className="workspace ux-page">
        <h1 className="sr-only">Services</h1>
        <ScreenTabs
          label="Services"
          initial={tab}
          tabs={[
            ...(settings.open ? [{ id: 'find', label: 'Find a service' }] : []),
            { id: 'orders', label: v.manager ? 'Orders' : 'My orders', count: orders.length || undefined, tone: mine ? ('warning' as const) : undefined },
            ...(settings.open && v.manager ? [{ id: 'menu', label: 'Menu' }] : []),
          ]}
          panels={{
            find: <BrowseServices offers={list} suggested={suggested} />,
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
