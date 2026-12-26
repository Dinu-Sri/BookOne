import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCREEN_DEFS, navHrefToPermissionPrefix, screenKeyFromHref } from '../src/permissions/catalog';
import { NAV_ACCESS_ALIASES } from '../../../apps/web/src/lib/nav-access-aliases';
import { NAV_SUITES } from '../../../apps/web/src/lib/nav-suites';
import { filterVisibleSuites } from '../../../apps/web/src/lib/nav-visibility';
import { MODULE_KEYS, modulesForPlan, normalizeModules, suiteModuleKey } from '../../../apps/web/src/lib/platform-modules';
import { ECOMMERCE_SCREENS, COMMERCE_TABS, ecommercePath, screenForTab } from '../../../apps/web/src/lib/ecommerce-routes';

/** Tax and E-commerce menus, docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md release R1 (v2.66.0). */
const ROOT = path.resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(path.join(ROOT, p), 'utf8');
const suite = (id: string) => NAV_SUITES.find((s) => s.id === id)!;
const labels = (id: string) => suite(id).items.map((i) => i.label);

describe('Tax menu', () => {
  it('holds the tax screens, which left Purchase and Company', () => {
    expect(suite('tax').items.map((i) => [i.label, i.href])).toEqual([
      ['Tax overview', '/tax'],
      ['VAT settings', '/tax/vat'],
      ['Input VAT', '/tax/input-vat'],
      ['Withholding tax', '/tax/withholding'],
      ['Tax numbers', '/tax/registrations'],
    ]);
    expect(labels('purchase')).not.toContain('Input VAT');
    expect(labels('purchase')).not.toContain('Withholding tax');
    expect(read('apps/web/src/components/layout/company-tabs.tsx')).not.toMatch(/\/company\/tax/);
  });

  it('every screen keeps the permission it had before the move', () => {
    expect(screenKeyFromHref('/tax/withholding')).toBe('purchase.payments');
    expect(screenKeyFromHref('/tax/withholding/schedule')).toBe('purchase.payments');
    expect(screenKeyFromHref('/tax/input-vat')).toBe('purchase.bills');
    expect(screenKeyFromHref('/tax/vat')).toBe('company.sales_settings');
    expect(screenKeyFromHref('/tax/registrations')).toBe('company.tax');
    expect(screenKeyFromHref('/tax')).toBe('company.tax');
    expect(NAV_ACCESS_ALIASES['VAT settings']).toBe('Sales Settings');
    expect(NAV_ACCESS_ALIASES['Tax numbers']).toBe('Tax Info');
    expect(NAV_ACCESS_ALIASES['Withholding tax']).toBe('Pay Vendors');
    expect(navHrefToPermissionPrefix('/tax/vat', 'VAT settings')).toBe('company.sales_settings');
    expect(SCREEN_DEFS.find((s) => s.keyPrefix === 'company.tax')!.href).toBe('/tax/registrations');
  });

  it('the moved pages live under /tax and the old addresses redirect permanently', () => {
    for (const p of ['tax/page.tsx', 'tax/vat/page.tsx', 'tax/input-vat/page.tsx', 'tax/withholding/page.tsx', 'tax/withholding/[id]/page.tsx', 'tax/withholding/schedule/page.tsx', 'tax/registrations/page.tsx']) {
      expect(existsSync(path.join(ROOT, 'apps/web/src/app', p)), p).toBe(true);
    }
    for (const p of ['purchase/input-vat', 'purchase/withholding', 'company/tax']) {
      expect(existsSync(path.join(ROOT, 'apps/web/src/app', p)), p).toBe(false);
    }
    const config = read('apps/web/next.config.mjs');
    for (const [from, to] of [
      ['/purchase/input-vat', '/tax/input-vat'],
      ['/purchase/withholding', '/tax/withholding'],
      ['/purchase/withholding/:path*', '/tax/withholding/:path*'],
      ['/company/tax', '/tax/registrations'],
      ['/company/commerce/packing-slip', '/ecommerce/orders/packing-slip'],
    ]) {
      expect(config).toContain(`{ source: '${from}', destination: '${to}', permanent: true }`);
    }
  });

  it('Input VAT and Withholding tax hide with the Purchase module, as in its menu', () => {
    const modules = { ...modulesForPlan('pro'), purchase: false };
    const visible = filterVisibleSuites({
      suites: NAV_SUITES,
      isSuperAdmin: false,
      modules,
      entityKind: 'company',
      soleNeedsCashbook: false,
      cashbookItem: { label: 'Cashbook', icon: suite('tax').icon, href: '/cashbook' },
    });
    expect(visible.find((s) => s.id === 'tax')!.items.map((i) => i.label)).toEqual(['Tax overview', 'VAT settings', 'Tax numbers']);
  });
});

describe('E-commerce module', () => {
  it('is a module switch; Commerce API left Company', () => {
    expect(MODULE_KEYS).toContain('ecommerce');
    expect(suiteModuleKey('ecommerce')).toBe('ecommerce');
    expect(labels('company')).not.toContain('Commerce API');
    // Every CommerceBridge screen, plus Websites (R2b, its own screens) after Online orders and Payouts (v2.105.0) before the payment settings.
    const paths = Object.values(ECOMMERCE_SCREENS).map((s) => s.path);
    paths.splice(paths.indexOf('/ecommerce/orders') + 1, 0, '/ecommerce/websites');
    paths.splice(paths.indexOf('/ecommerce/payments'), 0, '/ecommerce/payouts');
    expect(suite('ecommerce').items.map((i) => i.href)).toEqual(paths);
    expect(NAV_ACCESS_ALIASES.Payouts).toBe('Receive Payments');
    expect(screenKeyFromHref('/ecommerce/payouts/new')).toBe('sales.payments');
    for (const item of suite('ecommerce').items.filter((i) => i.label !== 'Payouts')) {
      expect(NAV_ACCESS_ALIASES[item.label], item.label).toBe('Commerce API');
      expect(screenKeyFromHref(item.href!), item.href).toBe('company.commerce');
    }
  });

  it('companies saved before the module existed keep it; new starter companies start without it', () => {
    expect(normalizeModules({ sales: true, purchase: true, inventory: false, pos: false, rental: false, assets: false, hr: false, ai: false }, 'starter').ecommerce).toBe(true);
    expect(normalizeModules(null, 'starter').ecommerce).toBe(true);
    expect(normalizeModules({ sales: true, ecommerce: false }, 'pro').ecommerce).toBe(false);
    expect(modulesForPlan('starter').ecommerce).toBe(false);
    expect(modulesForPlan('growth').ecommerce).toBe(true);
    expect(modulesForPlan('pro').ecommerce).toBe(true);
  });

  it('switched off, the E-commerce menu is gone', () => {
    const visible = filterVisibleSuites({
      suites: NAV_SUITES,
      isSuperAdmin: false,
      modules: { ...modulesForPlan('pro'), ecommerce: false },
      entityKind: 'company',
      soleNeedsCashbook: false,
      cashbookItem: { label: 'Cashbook', icon: suite('tax').icon, href: '/cashbook' },
    });
    expect(visible.some((s) => s.id === 'ecommerce')).toBe(false);
    expect(read('apps/web/src/app/ecommerce/commerce-screen.tsx')).toMatch(/tenant\.modules\?\.ecommerce === false/);
  });

  it('every old CommerceBridge tab has one screen, and its address keeps the query', () => {
    for (const tab of COMMERCE_TABS) {
      expect(Object.values(ECOMMERCE_SCREENS).filter((s) => s.tabs.includes(tab)), tab).toHaveLength(1);
    }
    expect(screenForTab('products')).toBe('catalogue');
    expect(screenForTab('nonsense')).toBe('overview');
    expect(ecommercePath('overview')).toBe('/ecommerce');
    expect(ecommercePath('mapping', { connection: 'c1', saved: '1' })).toBe('/ecommerce/catalogue?connection=c1&saved=1');
    expect(ecommercePath('activity', { connection: 'c1' })).toBe('/ecommerce/channels?tab=activity&connection=c1');
    expect(ecommercePath('settings', { err: undefined, order: '' })).toBe('/ecommerce/channels');
    expect(ecommercePath('prices', { connection: 'c1', list: 'l1' })).toBe('/ecommerce/prices?connection=c1&list=l1');
  });

  it('nothing links to the old CommerceBridge address any more', () => {
    for (const p of ['apps/web/src/app/actions/commerce.ts', 'apps/web/src/components/commerce/company-commerce.tsx', 'apps/web/src/components/commerce/commerce-prices.tsx', 'apps/web/src/components/commerce/commerce-web-orders.tsx', 'apps/web/src/app/ecommerce/orders/packing-slip/page.tsx']) {
      expect(read(p), p).not.toMatch(/\/company\/commerce/);
    }
  });
});
