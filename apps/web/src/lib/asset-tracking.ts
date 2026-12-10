import { addMonths, monthsToRun, type AssetState } from '@/lib/assets';

/**
 * Fixed assets, phase B (docs/ASSETS_MODULE_DESIGN.md sections 3, 8 and 12), pure: what a move is, the brand transfer entry,
 * which brand a month's depreciation goes to, Code 128 barcodes, label sheets and reading a scan. No database here.
 */

export type BrandId = string | null;
export type Place = { brandId: BrandId; locationId: string | null; areaId: string | null };

/** The widest thing a move changes. Only a change of brand posts an entry. */
export function moveScope(from: Place, to: Place): 'none' | 'area' | 'location' | 'brand' {
  if ((from.brandId ?? null) !== (to.brandId ?? null)) return 'brand';
  if ((from.locationId ?? null) !== (to.locationId ?? null)) return 'location';
  if ((from.areaId ?? null) !== (to.areaId ?? null)) return 'area';
  return 'none';
}

const cents = (x: number) => Math.round(x * 100) / 100;

/**
 * The brand transfer entry (owner decision 2026-12-10): at book value, on the same accounts, Dr cost (new brand) / Cr cost
 * (old brand) and Dr accumulated depreciation (old brand) / Cr accumulated depreciation (new brand). It nets to zero.
 */
export function brandTransferLines<A extends string>(
  amounts: { cost: number; accumulated: number },
  accounts: { cost: A; accumulated: A | null },
  from: BrandId,
  to: BrandId,
): Array<{ account: A; side: 'debit' | 'credit'; amount: number; brandId: BrandId }> {
  if ((from ?? null) === (to ?? null)) throw new Error('A move inside the same brand posts no entry.');
  const cost = cents(amounts.cost);
  const acc = cents(amounts.accumulated);
  if (!(cost > 0)) throw new Error('Only an asset with cost left moves between brands.');
  if (acc > 0 && !accounts.accumulated) throw new Error('This category has no accumulated depreciation account for the depreciation to date.');
  return [
    { account: accounts.cost, side: 'debit', amount: cost, brandId: to },
    { account: accounts.cost, side: 'credit', amount: cost, brandId: from },
    ...(acc > 0
      ? [
          { account: accounts.accumulated!, side: 'debit' as const, amount: acc, brandId: from },
          { account: accounts.accumulated!, side: 'credit' as const, amount: acc, brandId: to },
        ]
      : []),
  ];
}

/**
 * Why a move between brands cannot be dated `date` yet: before the asset was bought, before a month whose depreciation is already
 * posted, or while an earlier month is still to run (so the entry moves the book value of the month before). Null when it can.
 */
export function brandMoveProblem(state: AssetState, posted: readonly string[], date: string, acquiredOn: string): string | null {
  if (date < acquiredOn) return `This asset was acquired on ${acquiredOn}; it moves on or after that day.`;
  const month = date.slice(0, 7);
  const later = posted.find((m) => m > month);
  if (later) return `Depreciation for ${later} is already posted; date the move in ${later} or later.`;
  const missing = monthsToRun(state, new Set(posted), addMonths(month, -1));
  if (missing.length) return `Run depreciation for ${missing[0]} first, so the asset moves to the other brand at its book value.`;
  return null;
}

/**
 * The brands one month's depreciation goes to. The charge (expense) stays with the brand the asset was in when the month began,
 * and from the next month goes to the new brand; the accumulated depreciation sits where the asset is now.
 */
export function depreciationBrands(current: BrandId, movesInMonth: ReadonlyArray<{ from: BrandId; to: BrandId }>): { expense: BrandId; accumulated: BrandId } {
  return { expense: movesInMonth.length ? movesInMonth[0]!.from : current, accumulated: current };
}

// ── Code 128 (set B) for the tag, read by handheld scanners ──

/** Bar and space widths of the 107 Code 128 symbols (values 0 to 105, then stop). */
const CODE128 = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112'
).split(' ');

const modules = (widths: string) => [...widths].map((w, i) => (i % 2 === 0 ? '1' : '0').repeat(Number(w))).join('');

/** The modules of `text` in Code 128 B ('1' bar, '0' space): start B, the characters, the checksum, stop. */
export function code128(text: string): string {
  if (!text) throw new Error('Nothing to put in the barcode.');
  const values = [...text].map((ch) => {
    const v = ch.charCodeAt(0) - 32;
    if (v < 0 || v > 95) throw new Error(`A Code 128 barcode cannot hold "${ch}".`);
    return v;
  });
  const check = values.reduce((sum, v, i) => sum + v * (i + 1), 104) % 103;
  return [104, ...values, check].map((v) => modules(CODE128[v]!)).join('') + modules(CODE128[106]!);
}

/** An SVG of the barcode, `height` modules tall, with a quiet zone of 10 modules each side. */
export function code128Svg(text: string, height = 40): string {
  const bars = code128(text);
  const width = bars.length + 20;
  const rects: string[] = [];
  for (let i = 0; i < bars.length; ) {
    if (bars[i] === '1') {
      let j = i;
      while (bars[j] === '1') j += 1;
      rects.push(`<rect x="${i + 10}" y="0" width="${j - i}" height="${height}"/>`);
      i = j;
    } else i += 1;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Barcode ${text.replace(/[<>&"]/g, '')}">${rects.join('')}</svg>`;
}

// ── Labels ──

export type LabelSize = '50x25' | 'a4-3x8';
export const LABEL_SIZES: Record<LabelSize, { label: string; widthMm: number; heightMm: number; columns: number; rows: number; perPage: number; pageMm: [number, number] }> = {
  '50x25': { label: 'Label printer roll, 50 × 25 mm', widthMm: 50, heightMm: 25, columns: 1, rows: 1, perPage: 1, pageMm: [50, 25] },
  'a4-3x8': { label: 'A4 sheet, 3 × 8 labels (70 × 37 mm)', widthMm: 70, heightMm: 37.125, columns: 3, rows: 8, perPage: 24, pageMm: [210, 297] },
};

/** The labels page by page; `skip` leaves the first places of the first sheet empty (a sheet already partly used). */
export function labelPages<T>(items: readonly T[], size: LabelSize, skip = 0): Array<Array<T | null>> {
  const per = LABEL_SIZES[size].perPage;
  const slots: Array<T | null> = [...Array<null>(per > 1 ? Math.max(0, Math.min(skip, per - 1)) : 0).fill(null), ...items];
  const pages: Array<Array<T | null>> = [];
  for (let i = 0; i < slots.length; i += per) {
    const page = slots.slice(i, i + per);
    while (per > 1 && page.length < per) page.push(null);
    pages.push(page);
  }
  return pages;
}

// ── Scans ──

const CODE = /^[0-9a-z]{12,24}$/;

/** The label code in a scanned QR (a link to /a/<code>) or typed on its own; null for anything else, such as a tag. */
export function qrCodeFromScan(text: string): string | null {
  const t = text.trim();
  const link = t.match(/\/a\/([0-9a-z]{12,24})(?:[?#/]|$)/);
  if (link) return link[1]!;
  return CODE.test(t) ? t : null;
}

export const EVENT_WORDS: Record<string, string> = {
  moved: 'Moved',
  assigned: 'Assigned',
  returned: 'Returned',
  accepted: 'Signed for',
  retagged: 'New label',
  photo: 'Photo added',
  file: 'File added',
  note: 'Note',
};
