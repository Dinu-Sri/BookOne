/** Asset register and Disposals lists (pure): one filter for the screen and its print, so a print matches the screen. */

export type AssetListRow = {
  id: string;
  tag: string;
  name: string;
  category: string;
  categoryId: string;
  acquiredOn: string;
  status: 'active' | 'disposed';
  serialNumber: string | null;
  sourceDocument: string | null;
  /** Location and area, phase B. */
  where: string | null;
  locationId: string | null;
  /** Staff member or department holding it. */
  custodian: string | null;
  units: number;
  cost: number;
  accumulated: number;
  bookValue: number;
  /** Phase C: in use and due (or overdue) for verification. */
  verifyDue?: boolean;
};

export type AssetSortKey = 'tag' | 'name' | 'category' | 'where' | 'custodian' | 'acquiredOn' | 'units' | 'cost' | 'accumulated' | 'bookValue' | 'status';
export type AssetListFilter = { q?: string; status?: string; category?: string; location?: string; from?: string; to?: string; sort?: string; dir?: string };

export const ASSET_SORT_KEYS: readonly AssetSortKey[] = ['tag', 'name', 'category', 'where', 'custodian', 'acquiredOn', 'units', 'cost', 'accumulated', 'bookValue', 'status'];
export const ASSET_STATUS_WORDS = { active: 'In use', due: 'Due for verification', disposed: 'Disposed', all: 'All' } as const;

const inRange = (date: string, from?: string, to?: string) => (!from || date >= from) && (!to || date <= to);
const cmp = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? ''), undefined, { sensitivity: 'base', numeric: true });

export function filterAssetList<T extends AssetListRow>(rows: T[], f: AssetListFilter): T[] {
  const q = (f.q ?? '').trim().toLowerCase();
  const status = f.status === 'all' || f.status === 'disposed' || f.status === 'due' ? f.status : 'active';
  const sort = (ASSET_SORT_KEYS as readonly string[]).includes(f.sort ?? '') ? (f.sort as AssetSortKey) : 'tag';
  const dir = f.dir === 'asc' || f.dir === 'desc' ? f.dir : sort === 'tag' || sort === 'acquiredOn' ? 'desc' : 'asc';
  const list = rows.filter(
    (r) =>
      (status === 'all' || (status === 'due' ? r.status === 'active' && Boolean(r.verifyDue) : r.status === status)) &&
      (!f.category || r.categoryId === f.category) &&
      (!f.location || (f.location === 'none' ? !r.locationId : r.locationId === f.location)) &&
      inRange(r.acquiredOn, f.from, f.to) &&
      (!q || [r.tag, r.name, r.category, r.serialNumber, r.sourceDocument, r.where, r.custodian].filter(Boolean).join(' ').toLowerCase().includes(q)),
  );
  return [...list].sort((a, b) => cmp(a[sort], b[sort]) * (dir === 'asc' ? 1 : -1) || cmp(b.tag, a.tag));
}

export function listTotals(rows: Pick<AssetListRow, 'cost' | 'accumulated' | 'bookValue'>[]) {
  const sum = (pick: (r: (typeof rows)[number]) => number) => Math.round(rows.reduce((s, r) => s + pick(r), 0) * 100) / 100;
  return { count: rows.length, cost: sum((r) => r.cost), accumulated: sum((r) => r.accumulated), bookValue: sum((r) => r.bookValue) };
}

export type DisposalListRow = {
  id: string;
  assetId: string;
  tag: string;
  name: string;
  date: string;
  kind: string;
  units: number;
  cost: number;
  accumulated: number;
  proceeds: number;
  gain: number;
  reason: string | null;
};
export type DisposalSortKey = 'date' | 'tag' | 'kind' | 'units' | 'cost' | 'accumulated' | 'proceeds' | 'gain';
export const DISPOSAL_SORT_KEYS: readonly DisposalSortKey[] = ['date', 'tag', 'kind', 'units', 'cost', 'accumulated', 'proceeds', 'gain'];

export function filterDisposalList<T extends DisposalListRow>(rows: T[], f: { q?: string; kind?: string; from?: string; to?: string; sort?: string; dir?: string }): T[] {
  const q = (f.q ?? '').trim().toLowerCase();
  const sort = (DISPOSAL_SORT_KEYS as readonly string[]).includes(f.sort ?? '') ? (f.sort as DisposalSortKey) : 'date';
  const dir = f.dir === 'asc' || f.dir === 'desc' ? f.dir : sort === 'date' ? 'desc' : 'asc';
  const list = rows.filter(
    (r) => (!f.kind || r.kind === f.kind) && inRange(r.date, f.from, f.to) && (!q || [r.tag, r.name, r.reason].filter(Boolean).join(' ').toLowerCase().includes(q)),
  );
  return [...list].sort((a, b) => cmp(a[sort], b[sort]) * (dir === 'asc' ? 1 : -1) || cmp(b.date, a.date));
}
