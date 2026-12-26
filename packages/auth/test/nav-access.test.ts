import { describe, expect, it } from 'vitest';
import { SCREEN_DEFS } from '../src/permissions/catalog';
import { NAV_ACCESS_ALIASES } from '../../../apps/web/src/lib/nav-access-aliases';
import { CONTROL_ROOM_NAV_LABELS } from '../../../apps/web/src/lib/nav-visibility';
import { NAV_SUITES } from '../../../apps/web/src/lib/nav-suites';

// The sidebar shows a menu item only when the person's job gives access to it, looked up by the item's label. A label
// that is neither a screen in the permission catalog nor an alias of one is hidden from everyone: Purchase → Withholding
// tax was built in v2.52.0 and never appeared in the menu until v2.58.0.
describe('every menu item has an access rule', () => {
  const screens = new Set(SCREEN_DEFS.map((s) => s.label));
  // Support partner (migration 107): the people who manage the team, set in getTenantInfo like Access.
  // Subscription (P0b): BookOne's record, not a company screen; owners and admins see it (getTenantInfo sets it).
  // Services (migration 120): everyone of the company once the marketplace is open, until an owner hides it (getTenantInfo sets it).
  const special = new Set<string>(['Documentation', 'AgentBridge', 'Subscription', 'Support partner', 'Find a service', 'Service orders', ...CONTROL_ROOM_NAV_LABELS]);

  it('each item is a catalog screen, an alias of one, or a special item', () => {
    const items = NAV_SUITES.filter((s) => !s.superAdminOnly).flatMap((s) => s.items.filter((i) => i.href).map((i) => i.label));
    expect(items.filter((l) => !screens.has(l) && !NAV_ACCESS_ALIASES[l] && !special.has(l))).toEqual([]);
  });

  it('each alias points to a catalog screen', () => {
    expect(Object.entries(NAV_ACCESS_ALIASES).filter(([, from]) => !screens.has(from))).toEqual([]);
  });

  it('Withholding tax follows Pay Vendors', () => {
    expect(NAV_ACCESS_ALIASES['Withholding tax']).toBe('Pay Vendors');
  });
});
