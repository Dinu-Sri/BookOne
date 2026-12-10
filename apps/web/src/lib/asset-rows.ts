import type { AssetRegisterRow } from '@/components/assets/asset-list';
import type { AssetRow } from '@/lib/assets-db';
import { METHOD_WORDS } from '@/lib/assets';

const SOURCE_WORDS = { purchase: 'From a purchase', opening: 'Owned before BookOne (posted against equity)', in_books: 'Owned before BookOne (in the opening balances)' } as const;

/** Register rows for the list and its print: units, cost, depreciation and book value as they are now. */
export function registerRows(assets: AssetRow[]): AssetRegisterRow[] {
  return assets.map((a) => ({
    id: a.id,
    tag: a.tag,
    name: a.name,
    category: a.category,
    categoryId: a.categoryId,
    acquiredOn: a.acquiredOn,
    status: a.status,
    serialNumber: a.serialNumber,
    sourceDocument: a.sourceDocument,
    where: [a.location, a.area].filter(Boolean).join(' · ') || null,
    locationId: a.locationId,
    custodian: a.custodian,
    units: a.status === 'active' ? a.now.units : a.quantity,
    cost: a.now.cost,
    accumulated: a.now.accumulated,
    bookValue: a.now.bookValue,
    method: METHOD_WORDS[a.state.method],
    lifeMonths: a.state.lifeMonths,
    startMonth: a.state.startMonth,
    residual: a.now.residual,
    lastMonth: a.postedMonths.at(-1) ?? a.state.depreciatedThrough ?? null,
    sourceWords: SOURCE_WORDS[a.source],
    canRemove: !a.hasHistory && a.source !== 'opening',
  }));
}
