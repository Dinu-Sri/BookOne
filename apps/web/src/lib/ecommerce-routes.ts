/**
 * E-commerce menu (v2.66.0): CommerceBridge's old tabs became screens. One map, used by the screens, the
 * server actions' return addresses and the redirect from /company/commerce?tab=…, so they cannot drift.
 */
export const COMMERCE_TABS = ['overview', 'orders', 'mapping', 'prices', 'payments', 'settings', 'developer', 'activity'] as const;
export type CommerceTab = (typeof COMMERCE_TABS)[number];

export type EcommerceScreen = 'overview' | 'orders' | 'catalogue' | 'prices' | 'payments' | 'channels' | 'developer';

export const ECOMMERCE_SCREENS: Record<EcommerceScreen, { path: string; label: string; title: string; lead: string; tabs: CommerceTab[] }> = {
  overview: {
    path: '/ecommerce',
    label: 'E-commerce overview',
    title: 'E-commerce',
    lead: 'Your online stores: what is waiting for you and what to set up next.',
    tabs: ['overview'],
  },
  orders: {
    path: '/ecommerce/orders',
    label: 'Online orders',
    title: 'Online orders',
    lead: 'Orders from your online stores: review, confirm, dispatch and refund.',
    tabs: ['orders'],
  },
  catalogue: {
    path: '/ecommerce/catalogue',
    label: 'Online catalogue',
    title: 'Online catalogue',
    lead: 'Which BookOne products each store sells, and how their products link to yours.',
    tabs: ['mapping'],
  },
  prices: {
    path: '/ecommerce/prices',
    label: 'Online prices',
    title: 'Online prices',
    lead: 'The price list each store sells at, and prices for customer groups.',
    tabs: ['prices'],
  },
  payments: {
    path: '/ecommerce/payments',
    label: 'Payments and delivery',
    title: 'Payments and delivery',
    lead: 'Where paid orders are settled, and how orders are delivered.',
    tabs: ['payments'],
  },
  channels: {
    path: '/ecommerce/channels',
    label: 'Channels',
    title: 'Channels',
    lead: 'Each store BookOne is connected to: its stock location, how orders post, and what happened.',
    tabs: ['settings', 'activity'],
  },
  developer: {
    path: '/ecommerce/developer',
    label: 'Developer API',
    title: 'Developer API',
    lead: 'Commerce keys, webhooks, stock holds and the API log for your website developer.',
    tabs: ['developer'],
  },
};

export function screenForTab(tab: string | null | undefined): EcommerceScreen {
  const t = tab === 'products' ? 'mapping' : tab;
  const hit = (Object.keys(ECOMMERCE_SCREENS) as EcommerceScreen[]).find((s) => ECOMMERCE_SCREENS[s].tabs.includes(t as CommerceTab));
  return hit ?? 'overview';
}

/** Address of a CommerceBridge tab, with its query (connection, saved, err, order, list…). */
export function ecommercePath(tab: string | null | undefined, params: Record<string, string | null | undefined> = {}): string {
  const screen = screenForTab(tab);
  const q = new URLSearchParams();
  // Channels shows two tabs; the second needs saying.
  if (screen === 'channels' && tab === 'activity') q.set('tab', 'activity');
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const query = q.toString();
  return query ? `${ECOMMERCE_SCREENS[screen].path}?${query}` : ECOMMERCE_SCREENS[screen].path;
}
