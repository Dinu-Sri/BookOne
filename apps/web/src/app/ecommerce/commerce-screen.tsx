import { siteHoldHoursByConnection } from '@/lib/storefront-sites';
import { redirect } from 'next/navigation';
import { getCompanySettingsData } from '@/app/actions/company-settings';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { jobCanWrite } from '@/lib/access';
import { probeModuleWriteDetail } from '@/lib/module-access';
import { listCommercePaymentAccounts } from '@/lib/commerce-payment-accounts';
import { operatorFromSession, withCommerceService } from '@/lib/commerce-runtime';
import { CompanyCommerce } from '@/components/commerce/company-commerce';
import { listProducts } from '@/app/actions/inventory';
import { startCommerceBackground } from '@/lib/commerce-background';
import { ECOMMERCE_SCREENS, type CommerceTab, type EcommerceScreen } from '@/lib/ecommerce-routes';

export type CommerceQuery = { saved?: string; err?: string; tab?: string; connection?: string; published?: string; order?: string; list?: string };

/**
 * One E-commerce screen (v2.66.0). CommerceBridge was one Company screen with eight tabs; each route now shows
 * its part of the same component and loads only what that part needs. Access is still the one Commerce API permission.
 */
export async function CommerceScreen({ screen, query }: { screen: EcommerceScreen; query: CommerceQuery }) {
  const def = ECOMMERCE_SCREENS[screen];
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect(`/login?from=${def.path}`);
  }
  const level = tenant.accessByLabel?.['Commerce API'] ?? 'none';
  if (level === 'none') redirect(tenant.landingHref ?? '/?denied=1');
  if (tenant.modules?.ecommerce === false) redirect(`${tenant.landingHref ?? '/'}?denied=1`);

  startCommerceBackground();
  const canWrite = jobCanWrite(tenant, 'Commerce API');
  const operator = await operatorFromSession();
  const needPrices = screen === 'prices';
  const needDeveloper = screen === 'developer';
  let products: Awaited<ReturnType<typeof listProducts>> = [];
  let productsError: string | null = null;
  const [viewData, company, productLoad] = await Promise.all([
    // One tenant session for the view and every connection's web orders.
    withCommerceService(operator.tenantId, async (service) => {
      const rows = await service.listOperatorView(operator);
      // R2c: orders on a BookOne website that waited too long for confirmation give their stock back.
      const holdHours = rows.some((r) => r.connection.kind === 'bookone_site') ? await siteHoldHoursByConnection(operator.tenantId).catch(() => new Map<string, number>()) : new Map<string, number>();
      for (const row of rows) {
        const hours = holdHours.get(row.connection.id);
        if (row.connection.kind !== 'bookone_site' || !hours) continue;
        await service
          .siteActor(operator.tenantId, row.connection.id)
          .then((actor) => service.releaseStaleSiteHolds(actor, hours))
          .catch(() => 0);
      }
      const orders = new Map<string, Awaited<ReturnType<typeof service.listWebOrders>>>();
      const catalogs = new Map<string, Awaited<ReturnType<typeof service.channelCatalogForOperator>> | null>();
      const priceLists = await service.listPriceListsForOperator(operator).catch(() => []);
      const dev = new Map<string, { webhooks: Awaited<ReturnType<typeof service.webhooksForOperator>>; reservations: Awaited<ReturnType<typeof service.reservationsForOperator>>; apiCalls: Awaited<ReturnType<typeof service.apiCallsForOperator>> }>();
      const prices = new Map<string, { channelPriceListId: string | null; editListId: string | null; rows: Awaited<ReturnType<typeof service.pricesForOperator>>['rows'] }>();
      for (const row of rows) {
        const channelListId = (row.connection.channelSettings?.priceListId as string | null | undefined) ?? null;
        const wanted = query.list && (!query.connection || query.connection === row.connection.id) ? query.list : channelListId;
        const editListId = priceLists.some((l) => l.id === wanted) ? wanted ?? null : null;
        const priced = needPrices ? await service.pricesForOperator(operator, row.connection.id, editListId).catch(() => null) : null;
        prices.set(row.connection.id, { channelPriceListId: channelListId, editListId, rows: priced?.rows ?? [] });
        if (needDeveloper) {
          dev.set(row.connection.id, {
            webhooks: await service.webhooksForOperator(operator, row.connection.id).catch(() => []),
            reservations: await service.reservationsForOperator(operator, row.connection.id).catch(() => []),
            apiCalls: await service.apiCallsForOperator(operator, row.connection.id, 50).catch(() => []),
          });
        }
        orders.set(row.connection.id, await service.listWebOrders(operator, row.connection.id).catch(() => []));
        catalogs.set(row.connection.id, await service.channelCatalogForOperator(operator, row.connection.id).catch(() => null));
      }
      return { rows, orders, catalogs, priceLists, prices, dev };
    }),
    getCompanySettingsData().catch(() => null),
    listProducts()
      .then((rows) => ({ ok: true as const, rows }))
      .catch(() => ({ ok: false as const })),
  ]);
  const view = viewData.rows;
  const webOrders = viewData.orders;
  const channelCatalogs = viewData.catalogs;
  if (productLoad.ok) products = productLoad.rows;
  else productsError = 'Could not load BookOne products.';
  const [inventory, paymentAccounts] = await Promise.all([
    probeModuleWriteDetail('inventory').catch(() => null),
    listCommercePaymentAccounts(tenant.id).catch(() => []),
  ]);
  const inventoryOff = inventory?.reason === 'module_off' || inventory?.reason === 'tier';
  const origin = process.env.AUTH_URL ?? process.env.BETTER_AUTH_URL ?? '';
  const wantedTab = (query.tab === 'products' ? 'mapping' : query.tab) as CommerceTab | undefined;
  const initialTab = wantedTab && def.tabs.includes(wantedTab) ? wantedTab : def.tabs[0]!;

  return (
    <BookOneShell active={def.label} tenant={tenant}>
      <CompanyCommerce
        screen={screen}
        canWrite={canWrite}
        inventoryOff={inventoryOff}
        paymentAccounts={paymentAccounts}
        saved={query.saved === '1'}
        saveError={query.err ? decodeURIComponent(query.err) : null}
        publishedCount={query.published ? Number(query.published) : null}
        initialTab={initialTab}
        initialOrderId={query.order}
        initialConnectionId={query.connection ?? ''}
        apiBase={origin ? `${origin.replace(/\/$/, '')}/api/commerce/v1` : '/api/commerce/v1'}
        productsError={productsError}
        locations={(company?.locations ?? []).map((l) => ({
          id: l.id,
          name: l.name,
          locationType: l.locationType,
        }))}
        products={products.map((p) => ({ id: p.id, sku: p.sku, name: p.name }))}
        connections={view.map((row) => ({
          id: row.connection.id,
          name: row.connection.name,
          kind: row.connection.kind,
          environment: row.connection.environment,
          postingMode: row.connection.postingMode,
          inboundPaused: row.connection.inboundPaused,
          outboundPaused: row.connection.outboundPaused,
          currency: row.connection.currency,
          locationId: row.connection.locationId,
          paymentSettings: row.connection.paymentSettings ?? { defaultAccountCode: null, methods: {}, seenMethods: [] },
          webOrders: webOrders.get(row.connection.id) ?? [],
          channelCatalog: channelCatalogs.get(row.connection.id) ?? null,
          webhooks: viewData.dev.get(row.connection.id)?.webhooks ?? [],
          reservations: viewData.dev.get(row.connection.id)?.reservations ?? [],
          apiCalls: viewData.dev.get(row.connection.id)?.apiCalls ?? [],
          prices: {
            lists: viewData.priceLists,
            channelPriceListId: viewData.prices.get(row.connection.id)?.channelPriceListId ?? null,
            editListId: viewData.prices.get(row.connection.id)?.editListId ?? null,
            timezone: tenant.timezone || 'Asia/Colombo',
            rows: viewData.prices.get(row.connection.id)?.rows ?? [],
          },
          mappingCount: row.mappingCount,
          reviewCount: row.reviewCount,
          lastCatalog: row.connection.lastCatalogSyncAt,
          lastStock: row.connection.lastStockSyncAt,
          lastOrder: row.connection.lastOrderSyncAt,
          credentials: row.credentials,
          mappings: row.mappings,
          reviews: row.reviews,
          activity: row.activity.map((a) => ({
            id: a.id,
            action: a.action,
            entity: a.entity,
            createdAt: a.createdAt,
          })),
          proposals: row.proposals.map((p) => ({
            id: p.id,
            status: p.status,
            origin: p.origin,
            items: p.items.map((item) => ({
              sku: item.sku,
              kind: item.kind,
              reason: item.reason,
              bookoneName: item.bookoneName,
              origin: item.origin,
            })),
          })),
          publishClaims: row.publishClaims.map((c) => ({
            id: c.id,
            sku: c.sku,
            status: c.status,
            issue: c.issue,
          })),
        }))}
      />
    </BookOneShell>
  );
}
