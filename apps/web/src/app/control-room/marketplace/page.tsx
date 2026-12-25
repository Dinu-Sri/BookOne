import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { MarketCategories, MarketFees, MarketListings, MarketProviders, MarketReviews, MarketSettingsPanel } from '@/components/services/control-market';
import { OrderTable } from '@/components/services/order-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { categories, listings, marketSettings, providers, reviews } from '@/lib/marketplace';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { invoiceSettings } from '@/lib/platform-invoices';
import { feeStatements } from '@/lib/service-fees';
import { listOrders } from '@/lib/service-orders';
import { orderViewerFor } from '@/lib/support-viewer';

export const metadata = { title: 'Marketplace · Control Room' };
export const dynamic = 'force-dynamic';

/** Control Room → Marketplace (docs/PARTNER_PROGRAMME_DESIGN.md section 12, 16.3): listing review, orders, disputes, providers, fees. */
export default async function ControlRoomMarketplacePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/control-room/marketplace');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  const [rows, orders, people, cats, fees, words, settings, billing] = await Promise.all([listings(), listOrders(await orderViewerFor('bookone')), providers(), categories(), feeStatements(), reviews({ all: true }), marketSettings(), invoiceSettings()]);
  const review = rows.filter((l) => l.change === 'in_review').length;
  const disputes = orders.filter((o) => o.dispute);
  const toMediate = disputes.filter((o) => o.dispute !== 'open').length;
  const late = fees.filter((f) => f.daysOverdue > 0).length;
  const { tab } = await searchParams;
  const card = (title: string, body: React.ReactNode) => (
    <section className="ux-card" aria-label={title}>
      <div className="ux-card-body">{body}</div>
    </section>
  );
  return (
    <BookOneShell active="Marketplace" tenant={tenant}>
      <div className="workspace ux-page">
        <h1 className="sr-only">Marketplace</h1>
        <ScreenTabs
          label="Marketplace"
          initial={tab}
          tabs={[
            { id: 'listings', label: 'Listings', count: review || undefined, tone: review ? 'warning' : undefined },
            { id: 'orders', label: 'Orders', count: orders.length || undefined },
            { id: 'disputes', label: 'Disputes', count: disputes.length || undefined, tone: toMediate ? 'danger' : undefined },
            { id: 'providers', label: 'Providers', count: people.gateways.length || undefined, tone: people.gateways.length ? 'warning' : undefined },
            { id: 'fees', label: 'Fee statements', count: late || undefined, tone: late ? 'danger' : undefined },
            { id: 'reviews', label: 'Reviews' },
            { id: 'categories', label: 'Categories' },
            { id: 'settings', label: 'Settings' },
          ]}
          panels={{
            listings: card('Listings', <MarketListings rows={rows} />),
            orders: card('Orders', <OrderTable rows={orders} side="bookone" none="No orders yet." />),
            disputes: card('Disputes', <OrderTable rows={disputes} side="bookone" none="No open dispute." />),
            providers: <MarketProviders rows={people.rows} gateways={people.gateways} />,
            fees: <MarketFees rows={fees} ready={Boolean(billing.billingTenantId)} />,
            reviews: card('Reviews', <MarketReviews rows={words} />),
            categories: <MarketCategories rows={cats} />,
            settings: <MarketSettingsPanel s={settings} />,
          }}
        />
      </div>
    </BookOneShell>
  );
}
