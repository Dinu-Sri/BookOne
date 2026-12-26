import { redirect } from 'next/navigation';
import { readCatalogueFilter } from '@bookone/partners';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { ServiceCatalogue } from '@/components/services/catalogue-screen';
import { marketSettings, offers, suggestions } from '@/lib/marketplace';
import { listOrders } from '@/lib/service-orders';
import { customerViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Services' };
export const dynamic = 'force-dynamic';

/** Services → Find a service (docs/PARTNER_PROGRAMME_DESIGN.md 12.2): what providers offer. The company's orders are on their own page. */
export default async function ServicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/services');
  }
  // Services are ordered by the company's own people, never by a partner in its books.
  if (tenant.externalAccess) redirect('/?denied=1');
  const params = await searchParams;
  // Links of v2.103.0: the orders were a tab of this page.
  if (params.tab === 'orders' || params.tab === 'menu') redirect(params.tab === 'menu' ? '/services/orders?tab=menu' : '/services/orders');
  const v = await customerViewer();
  if (!(await marketSettings()).open) redirect((await listOrders(v)).length ? '/services/orders' : '/');
  const [list, suggested] = await Promise.all([offers(), suggestions(v.tenantId)]);
  return (
    <BookOneShell active="Find a service" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Find a service</h1>
              <p>Accountants, agents and other businesses that BookOne checked.</p>
            </div>
          </div>
        </header>
        <ServiceCatalogue offers={list} suggested={suggested} start={readCatalogueFilter(params)} />
      </div>
    </BookOneShell>
  );
}
