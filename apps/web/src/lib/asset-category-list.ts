/** Asset categories list: search, kind filter and sorting (LIST_TABLE_UX_GUIDE). Pure. */
export type CategoryListRow = { id: string; name: string; kind: string; method: string; lifeMonths: number | null; costCode: string; assets: number };

export const CATEGORY_KIND_WORDS: Record<string, string> = {
  equipment: 'Equipment and furniture',
  vehicle: 'Vehicles',
  building: 'Buildings',
  land: 'Land',
  software: 'Software',
  intangible: 'Website, domain or trademark',
};

export function filterCategoryList<T extends CategoryListRow>(rows: T[], f: { q?: string; kind?: string; sort?: string; dir?: string }): T[] {
  const q = (f.q ?? '').trim().toLowerCase();
  const sort = f.sort === 'assets' || f.sort === 'lifeMonths' || f.sort === 'costCode' || f.sort === 'kind' ? f.sort : 'name';
  const sign = f.dir === 'desc' ? -1 : 1;
  return rows
    .filter((r) => (!f.kind || r.kind === f.kind) && (!q || r.name.toLowerCase().includes(q) || r.costCode.includes(q)))
    .sort((a, b) => {
      const x = a[sort] ?? 0;
      const y = b[sort] ?? 0;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return c * sign || a.name.localeCompare(b.name);
    });
}

/** "60 months = 5 years", for the useful life hint. */
export function lifeWords(months: number | null | undefined): string {
  if (!months || months <= 0) return '';
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (!y) return `${months} months`;
  const years = `${y} year${y === 1 ? '' : 's'}`;
  return `${months} months = ${years}${m ? ` ${m} month${m === 1 ? '' : 's'}` : ''}`;
}
