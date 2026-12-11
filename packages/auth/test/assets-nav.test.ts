import { describe, expect, it } from 'vitest';
import { NAV_SUITES } from '../../../apps/web/src/lib/nav-suites';
import { filterVisibleSuites } from '../../../apps/web/src/lib/nav-visibility';
import { ASSET_NAV_LABELS, modulesForPlan } from '../../../apps/web/src/lib/platform-modules';
import { navHrefToPermissionPrefix, screenKeyFromHref } from '../src/permissions/catalog';

/** Fixed assets is its own main menu (v2.53.1), shown only when the module is on; every item uses `assets.register`. */

const base = {
  suites: NAV_SUITES,
  isSuperAdmin: false,
  entityKind: 'company' as const,
  soleNeedsCashbook: false,
  cashbookItem: { label: 'Cashbook', icon: (() => null) as never, href: '/cashbook' },
  agentBridgeEnabled: true,
};
const labels = (suites: ReturnType<typeof filterVisibleSuites>, id: string) => suites.find((s) => s.id === id)?.items.map((i) => i.label);

describe('Fixed assets menu', () => {
  it('is a main menu with its own items when the module is on', () => {
    const shown = filterVisibleSuites({ ...base, modules: { ...modulesForPlan('business'), assets: true } });
    expect(labels(shown, 'assets')).toEqual(['Asset register', 'Add asset', 'Depreciation', 'Disposals', 'Asset verification', 'Asset categories', 'Areas and departments', 'Scan asset']);
    expect(labels(shown, 'company')).toContain('Asset Settings');
    expect(labels(shown, 'accounting')).not.toContain('Fixed assets');
  });

  it('is hidden with its company settings when the module is off', () => {
    const shown = filterVisibleSuites({ ...base, modules: { ...modulesForPlan('business'), assets: false } });
    expect(shown.find((s) => s.id === 'assets')).toBeUndefined();
    expect(labels(shown, 'company')).not.toContain('Asset Settings');
  });

  it('follows the one Fixed assets permission for every item', () => {
    const access = { 'Fixed assets': 'none' as const, ...Object.fromEntries(ASSET_NAV_LABELS.map((l) => [l, 'none' as const])) };
    const shown = filterVisibleSuites({ ...base, modules: { ...modulesForPlan('business'), assets: true }, accessByLabel: access });
    expect(shown.find((s) => s.id === 'assets')).toBeUndefined();
    for (const l of ASSET_NAV_LABELS) expect(navHrefToPermissionPrefix('/x', l)).toBe('assets.register');
    for (const href of ['/assets', '/assets/new', '/assets/depreciation', '/assets/disposals', '/assets/categories', '/assets/places', '/assets/scan', '/assets/labels', '/company/assets']) {
      expect(screenKeyFromHref(href)).toBe('assets.register');
    }
  });
});
