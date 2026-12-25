import Link from 'next/link';
import { redirect } from 'next/navigation';
import { orderTurn } from '@bookone/partners';
import { HubListings, HubReviews, ProviderApply, ProviderSetupPanel } from '@/components/services/hub-services';
import { OrderTable } from '@/components/services/order-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { categories, listings, providerSetup, reviews } from '@/lib/marketplace';
import { hubContext } from '@/lib/partner-hub-session';
import { hubPartner, listTerms } from '@/lib/partners';
import { listOrders } from '@/lib/service-orders';
import { providerViewer } from '@/lib/support-viewer';

export const metadata = { title: 'Services · Partner Hub' };
export const dynamic = 'force-dynamic';

/** Partner Hub → Services (docs/PARTNER_PROGRAMME_DESIGN.md section 12): what the partner offers, its orders, reviews and set-up. */
export default async function HubServicesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/services');
  if (!ctx.current) redirect('/hub');
  const p = await hubPartner(ctx.current.partnerId, ctx.user.userId);
  if (!p) redirect('/hub');
  const role = p.roles.find((r) => r.role === 'provider')?.status ?? null;
  const manages = p.status === 'active' && ctx.user.twoFactor && ['owner', 'admin'].includes(p.myRole);
  if (!role || ['applied', 'refused'].includes(role)) {
    const [terms, cats] = await Promise.all([listTerms(), categories()]);
    const t = terms.find((x) => x.current && x.role === 'provider');
    return (
      <div className="hub-page">
        <h1 className="sr-only">Services</h1>
        <ProviderApply status={role} terms={t ? { id: t.id, title: t.title, version: t.version, body: t.body } : null} canEdit={manages} categories={cats} />
      </div>
    );
  }
  const viewer = await providerViewer().catch(() => null);
  const [mine, orders, words, setup] = await Promise.all([listings(p.id), viewer ? listOrders(viewer) : [], reviews({ partnerId: p.id }), providerSetup(p.id, ctx.user.userId)]);
  const waiting = orders.filter((o) => orderTurn(o.status) === 'provider' || o.cancelAsked || o.dispute === 'open').length;
  const missing = [
    !setup.ownCompany && 'choose the company that issues your invoices',
    !setup.bankVerified && !setup.gateway && 'connect a way to be paid',
  ].filter(Boolean);
  const { tab } = await searchParams;
  return (
    <div className="hub-page">
      <h1 className="sr-only">Services</h1>
      {missing.length ? (
        <div className="hub-notice warning" role="status">
          Before a listing goes live: {missing.join(' and ')} (Set-up).
        </div>
      ) : null}
      {setup.overLimit ? (
        <div className="hub-notice warning" role="status">
          Your unpaid fees are at the limit for a new provider. Companies can order again when a statement is paid (Payouts).
        </div>
      ) : null}
      <ScreenTabs
        label="Services"
        initial={tab}
        actions={
          manages && role === 'active' ? (
            <Link className="button primary" href="/hub/services/listings/new">
              New listing
            </Link>
          ) : undefined
        }
        tabs={[
          { id: 'orders', label: 'Orders', count: waiting || undefined, tone: waiting ? 'warning' : undefined },
          { id: 'listings', label: 'Listings', count: mine.length || undefined },
          { id: 'reviews', label: 'Reviews', count: words.length || undefined },
          { id: 'setup', label: 'Set-up' },
        ]}
        panels={{
          orders: (
            <section className="ux-card" aria-label="Orders">
              <div className="ux-card-body">
                <OrderTable rows={orders} side="provider" none={viewer ? 'No orders yet.' : 'Turn on two-factor sign-in to see orders (Security).'} />
              </div>
            </section>
          ),
          listings: <HubListings rows={mine} canEdit={manages} />,
          reviews: <HubReviews rows={words} canReply={ctx.user.twoFactor && p.myRole !== 'finance'} />,
          setup: <ProviderSetupPanel s={setup} canEdit={manages} />,
        }}
      />
    </div>
  );
}
