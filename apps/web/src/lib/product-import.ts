import { PRODUCT_UNITS, normalizeProductUnit } from '@/lib/product-units';

/** Products from a CSV or Excel sheet: which column is which, and what each row says. No database, no posting. */

export const IMPORT_MAX_ROWS = 500;

export const IMPORT_FIELDS = [
  { key: 'sku', label: 'Item code (SKU)', required: true, aliases: ['sku', 'item code', 'code', 'product code', 'item no', 'item number', 'part no', 'part number', 'stock code'] },
  { key: 'name', label: 'Name', required: true, aliases: ['name', 'product name', 'item name', 'product', 'item', 'title'] },
  { key: 'productType', label: 'Type', aliases: ['type', 'product type', 'item type'] },
  { key: 'category', label: 'Category', aliases: ['category', 'group', 'product category', 'item group'] },
  { key: 'brand', label: 'Brand', aliases: ['brand'] },
  { key: 'unit', label: 'Unit', aliases: ['unit', 'uom', 'sold as', 'unit of measure'] },
  { key: 'barcode', label: 'Barcode', aliases: ['barcode', 'bar code', 'ean', 'upc'] },
  { key: 'unitCost', label: 'Cost price', aliases: ['cost price', 'cost', 'unit cost', 'purchase price', 'buying price'] },
  { key: 'sellPrice', label: 'Selling price', aliases: ['selling price', 'sell price', 'price', 'sale price', 'sales price', 'retail price'] },
  { key: 'openingQty', label: 'Opening quantity', aliases: ['opening quantity', 'opening qty', 'quantity', 'qty', 'opening stock', 'stock', 'on hand', 'qty on hand'] },
  { key: 'reorderLevel', label: 'Reorder level', aliases: ['reorder level', 'minimum stock', 'min stock', 'low stock level'] },
  { key: 'description', label: 'Description', aliases: ['description', 'details'] },
] as const satisfies readonly { key: string; label: string; required?: boolean; aliases: readonly string[] }[];

export type ImportField = (typeof IMPORT_FIELDS)[number]['key'];
/** Field to column number; a field that is not in the file is left out. */
export type ImportColumns = Partial<Record<ImportField, number>>;

export type ImportRow = {
  /** Row number as the spreadsheet shows it. */
  row: number;
  sku: string;
  name: string;
  productType: 'physical' | 'digital' | 'service';
  category: string;
  brand: string;
  unit: string;
  barcode: string;
  unitCost: number;
  sellPrice: number;
  openingQty: number;
  reorderLevel: number | null;
  description: string;
  problems: string[];
};

const text = (v: unknown) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();
const headerKey = (v: unknown) => text(v).toLowerCase().replace(/[_\-./()*:]+/g, ' ').replace(/\b(lkr|rs)\b/g, '').replace(/\s+/g, ' ').trim();

/** Exact header words only: a wrong guess would put a price in the wrong place. */
export function matchColumns(header: unknown[]): ImportColumns {
  const keys = header.map(headerKey);
  const out: ImportColumns = {};
  const used = new Set<number>();
  for (const field of IMPORT_FIELDS) {
    for (const alias of field.aliases) {
      const at = keys.findIndex((k, i) => k === alias && !used.has(i));
      if (at < 0) continue;
      out[field.key] = at;
      used.add(at);
      break;
    }
  }
  return out;
}

/** The heading row is the one of the first ten with the most known headings (a title may stand above it). */
export function findHeaderRow(matrix: unknown[][]): number {
  let best = 0;
  let most = 0;
  matrix.slice(0, 10).forEach((row, i) => {
    const n = Object.keys(matchColumns(row)).length;
    if (n > most) [best, most] = [i, n];
  });
  return most ? best : Math.max(0, matrix.findIndex((row) => row.some((c) => text(c))));
}

/** "Rs. 1,250.00" is 1250; anything unclear is refused, never guessed. Empty is null. */
export function readNumber(value: unknown, decimals: number): number | null | 'invalid' {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 && value < 1e10 ? Number(value.toFixed(decimals)) : 'invalid';
  const raw = text(value).replace(/^(lkr|rs)\.?\s*/i, '').replace(/\s*\/[-=]?$/, '');
  if (!raw || raw === '-') return null;
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(raw)) return 'invalid';
  const n = Number(raw.replace(/,/g, ''));
  return n < 1e10 ? Number(n.toFixed(decimals)) : 'invalid';
}

const TYPES: Record<string, ImportRow['productType']> = {
  '': 'physical', physical: 'physical', stocked: 'physical', stock: 'physical', goods: 'physical', product: 'physical', inventory: 'physical',
  service: 'service', digital: 'digital', download: 'digital',
};

export function readRows(matrix: unknown[][], headerRow: number, columns: ImportColumns, firstRow = 0): ImportRow[] {
  const rows: ImportRow[] = [];
  const seen = new Map<string, number>();
  matrix.slice(headerRow + 1).forEach((cells, i) => {
    if (!cells.some((c) => text(c))) return;
    const row = firstRow + headerRow + i + 2;
    const cell = (key: ImportField) => (columns[key] == null ? '' : cells[columns[key]!]);
    const problems: string[] = [];
    const long = (key: ImportField, label: string, max: number) => {
      const value = text(cell(key));
      if (value.length > max) problems.push(`${label} is longer than ${max} characters.`);
      return value;
    };
    const number = (key: ImportField, label: string, decimals: number) => {
      const n = readNumber(cell(key), decimals);
      if (n !== 'invalid') return n;
      problems.push(`${label} "${text(cell(key)).slice(0, 30)}" is not a number BookOne can use.`);
      return null;
    };
    const sku = long('sku', 'Item code', 80);
    const name = long('name', 'Name', 255);
    if (!sku) problems.push('No item code.');
    if (!name) problems.push('No name.');
    const before = sku ? seen.get(sku.toLowerCase()) : undefined;
    if (before) problems.push(`Same item code as row ${before}.`);
    else if (sku) seen.set(sku.toLowerCase(), row);
    const typed = text(cell('productType')).toLowerCase();
    const productType = TYPES[typed];
    if (!productType) problems.push(typed === 'rental' ? 'Add rental items one by one, with their hire terms.' : `Type "${typed.slice(0, 30)}" is not physical, digital or service.`);
    const openingQty = number('openingQty', 'Opening quantity', 4) ?? 0;
    if (openingQty > 0 && productType && productType !== 'physical') problems.push('Only physical items have an opening quantity.');
    rows.push({
      row, sku, name, productType: productType ?? 'physical',
      category: long('category', 'Category', 120),
      brand: long('brand', 'Brand', 120),
      unit: normalizeProductUnit(long('unit', 'Unit', 40)),
      barcode: long('barcode', 'Barcode', 80),
      unitCost: number('unitCost', 'Cost price', 2) ?? 0,
      sellPrice: number('sellPrice', 'Selling price', 2) ?? 0,
      openingQty,
      reorderLevel: number('reorderLevel', 'Reorder level', 4),
      description: long('description', 'Description', 8000),
      problems,
    });
  });
  return rows;
}

export const isKnownUnit = (unit: string) => PRODUCT_UNITS.some((u) => u.value === unit);
