import { describe, expect, it } from 'vitest';
import { navHint } from '../../../apps/web/src/lib/nav-hints';
import { CASHBOOK_NAV_ITEM, NAV_SUITES } from '../../../apps/web/src/lib/nav-suites';

// Every menu icon shows its dark tooltip (NavIconHint) only when the label has a hint. A new menu item without one
// silently loses its tooltip (Stocktakes, v2.50.0), so each suite and item must have a hint.
describe('menu icon tooltips', () => {
  it('every suite and every sub-menu item has a hint', () => {
    const labels = [...NAV_SUITES.flatMap((s) => [s.label, ...s.items.map((i) => i.label)]), CASHBOOK_NAV_ITEM.label];
    expect(labels.filter((l) => !navHint(l))).toEqual([]);
  });
});
