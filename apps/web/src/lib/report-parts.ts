/** The parts of a company a report can be split or filtered by (docs/DEPARTMENTS_DESIGN.md DP2). No database here. */
export const PARTS = ['location', 'brand', 'department'] as const;
export type Part = (typeof PARTS)[number];
/** What has none of them. */
export const NONE = 'none';

export const PART_WORDS: Record<Part, { one: string; tab: string; none: string; all: string }> = {
  location: { one: 'location', tab: 'By location', none: 'No location', all: 'All locations' },
  brand: { one: 'brand', tab: 'By brand', none: 'No brand', all: 'All brands' },
  department: { one: 'department', tab: 'By department', none: 'No department', all: 'All departments' },
};

/** An id, "none" (what has none) or null (all of them). */
export type PartFilter = Record<Part, string | null>;
export type PartOption = { id: string; label: string };
export type PartOptions = Record<Part, PartOption[]>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** From the address: anything that is not an id or "none" means all. */
export function partFilter(params: Partial<Record<Part, string | string[] | undefined>>): PartFilter {
  const read = (part: Part) => {
    const v = params[part];
    return typeof v === 'string' && (v === NONE || UUID.test(v)) ? v : null;
  };
  return { location: read('location'), brand: read('brand'), department: read('department') };
}

/** The columns of the side-by-side report: what the address asks for, else the first part the company uses. */
export function splitBy(asked: string | undefined, options: PartOptions): Part {
  return PARTS.find((p) => p === asked) ?? PARTS.find((p) => options[p].length > 1) ?? 'location';
}

export const isFiltered = (f: PartFilter): boolean => PARTS.some((p) => f[p] !== null);

/** "Kandy shop · Retail sales", or an empty text for the whole company. */
export function filterWords(f: PartFilter, options: PartOptions): string {
  return PARTS.flatMap((p) => {
    const v = f[p];
    if (v === null) return [];
    return [v === NONE ? PART_WORDS[p].none : (options[p].find((o) => o.id === v)?.label ?? `Unknown ${PART_WORDS[p].one}`)];
  }).join(' · ');
}

/** The filter as address parameters, for links that must keep it. */
export const filterParams = (f: PartFilter): Record<string, string> =>
  Object.fromEntries(PARTS.flatMap((p) => (f[p] ? [[p, f[p]!] as const] : [])));
