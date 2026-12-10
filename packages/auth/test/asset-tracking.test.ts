import { describe, expect, it } from 'vitest';
import {
  brandMoveProblem,
  brandTransferLines,
  code128,
  depreciationBrands,
  LABEL_SIZES,
  labelPages,
  moveScope,
  qrCodeFromScan,
} from '../../../apps/web/src/lib/asset-tracking';
import type { AssetState } from '../../../apps/web/src/lib/assets';

/** Fixed assets, phase B (docs/ASSETS_MODULE_DESIGN.md sections 3, 8 and 12): moves, the brand transfer entry, tags and labels. */

const state = (over: Partial<AssetState> = {}): AssetState => ({
  cost: 120_000,
  quantity: 1,
  residual: 0,
  lifeMonths: 12,
  method: 'straight_line',
  rateBp: null,
  startMonth: '2026-02',
  openingAccumulated: 0,
  depreciatedThrough: null,
  depreciated: 0,
  disposed: { units: 0, cost: 0, accumulated: 0 },
  ...over,
});

describe('what a move is', () => {
  const at = { brandId: 'B1', locationId: 'L1', areaId: 'A1' };
  it('names the widest change: brand, then location, then area', () => {
    expect(moveScope(at, { ...at })).toBe('none');
    expect(moveScope(at, { ...at, areaId: 'A2' })).toBe('area');
    expect(moveScope(at, { ...at, locationId: 'L2', areaId: null })).toBe('location');
    expect(moveScope(at, { brandId: 'B2', locationId: 'L3', areaId: null })).toBe('brand');
    expect(moveScope({ brandId: null, locationId: null, areaId: null }, { brandId: 'B1', locationId: null, areaId: null })).toBe('brand');
  });
});

describe('the brand transfer entry (owner decision 2026-12-10)', () => {
  const accounts = { cost: '1500', accumulated: '1510' };

  it('moves cost and depreciation to date between brands on the same accounts, and nets to zero', () => {
    const lines = brandTransferLines({ cost: 120_000, accumulated: 30_000 }, accounts, 'OLD', 'NEW');
    expect(lines).toEqual([
      { account: '1500', side: 'debit', amount: 120_000, brandId: 'NEW' },
      { account: '1500', side: 'credit', amount: 120_000, brandId: 'OLD' },
      { account: '1510', side: 'debit', amount: 30_000, brandId: 'OLD' },
      { account: '1510', side: 'credit', amount: 30_000, brandId: 'NEW' },
    ]);
    const net = (side: string) => lines.filter((l) => l.side === side).reduce((s, l) => s + l.amount, 0);
    expect(net('debit')).toBe(net('credit'));
    // Each brand's book value moves: old brand loses 90,000, new brand gains 90,000.
    const bookValue = (brand: string) => lines.filter((l) => l.brandId === brand).reduce((s, l) => s + (l.side === 'debit' ? l.amount : -l.amount), 0);
    expect(bookValue('NEW')).toBe(90_000);
    expect(bookValue('OLD')).toBe(-90_000);
  });

  it('has no depreciation lines before any depreciation, and treats "no brand" as a brand', () => {
    expect(brandTransferLines({ cost: 500.5, accumulated: 0 }, accounts, null, 'NEW')).toEqual([
      { account: '1500', side: 'debit', amount: 500.5, brandId: 'NEW' },
      { account: '1500', side: 'credit', amount: 500.5, brandId: null },
    ]);
  });

  it('refuses a move inside one brand or an asset with depreciation but no account for it', () => {
    expect(() => brandTransferLines({ cost: 1, accumulated: 0 }, accounts, 'B', 'B')).toThrow(/same brand/);
    expect(() => brandTransferLines({ cost: 10, accumulated: 1 }, { cost: '1500', accumulated: null }, 'A', 'B')).toThrow(/accumulated depreciation account/);
  });

  it('a move between brands waits for earlier months, and is not dated before a month already depreciated', () => {
    const s = state();
    expect(brandMoveProblem(s, [], '2026-02-10', '2026-01-15')).toBeNull();
    expect(brandMoveProblem(s, [], '2026-04-10', '2026-01-15')).toMatch(/Run depreciation for 2026-02 first/);
    expect(brandMoveProblem(s, ['2026-02', '2026-03'], '2026-04-10', '2026-01-15')).toBeNull();
    expect(brandMoveProblem(s, ['2026-02', '2026-03'], '2026-03-31', '2026-01-15')).toBeNull();
    expect(brandMoveProblem(s, ['2026-02', '2026-03'], '2026-02-20', '2026-01-15')).toMatch(/2026-03 is already posted/);
    expect(brandMoveProblem(s, [], '2026-01-10', '2026-01-15')).toMatch(/acquired on 2026-01-15/);
  });

  it('depreciation of the move month is charged to the brand it started in; it sits where the asset now is', () => {
    expect(depreciationBrands('NEW', [{ from: 'OLD', to: 'NEW' }])).toEqual({ expense: 'OLD', accumulated: 'NEW' });
    expect(depreciationBrands('C', [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }])).toEqual({ expense: 'A', accumulated: 'C' });
    expect(depreciationBrands('NEW', [])).toEqual({ expense: 'NEW', accumulated: 'NEW' });
    expect(depreciationBrands(null, [])).toEqual({ expense: null, accumulated: null });
  });
});

describe('Code 128 barcode of the tag', () => {
  it('is start B, one 11-module symbol per character, the checksum, then stop', () => {
    const bars = code128('AB');
    expect(bars.startsWith('11010010000')).toBe(true);
    expect(bars.endsWith('1100011101011')).toBe(true);
    // 104 + 33×1 + 34×2 = 205; 205 mod 103 = 102, whose pattern is 11110101110.
    expect(bars.slice(11 * 3, 11 * 4)).toBe('11110101110');
    expect(bars).toHaveLength(11 * 4 + 13);
    expect(code128('AST-000123')).toHaveLength(11 * 12 + 13);
  });
  it('refuses characters Code 128 B cannot hold', () => {
    expect(() => code128('ÄST')).toThrow(/cannot/);
    expect(() => code128('')).toThrow();
  });
});

describe('labels', () => {
  it('has the 50×25 mm roll and the A4 sheet of 3×8', () => {
    expect(LABEL_SIZES['50x25']).toMatchObject({ widthMm: 50, heightMm: 25, perPage: 1 });
    expect(LABEL_SIZES['a4-3x8']).toMatchObject({ columns: 3, rows: 8, perPage: 24 });
  });
  it('fills A4 sheets 24 at a time, and can start lower on a used sheet', () => {
    const tags = Array.from({ length: 30 }, (_, i) => `AST-${i}`);
    const pages = labelPages(tags, 'a4-3x8');
    expect(pages.map((p) => p.length)).toEqual([24, 24]);
    expect(pages[1]!.filter(Boolean)).toHaveLength(6);
    const skipped = labelPages(['X'], 'a4-3x8', 5);
    expect(skipped[0]!.slice(0, 5)).toEqual([null, null, null, null, null]);
    expect(skipped[0]![5]).toBe('X');
    expect(labelPages(['A', 'B'], '50x25')).toEqual([['A'], ['B']]);
  });
});

describe('what a scan holds', () => {
  it('takes the code from a label link, and a bare code; a tag is not a code', () => {
    expect(qrCodeFromScan('https://bookone.example/a/3f9c0a7b12d44e10')).toBe('3f9c0a7b12d44e10');
    expect(qrCodeFromScan('/a/3f9c0a7b12d44e10?x=1')).toBe('3f9c0a7b12d44e10');
    expect(qrCodeFromScan('3f9c0a7b12d44e10')).toBe('3f9c0a7b12d44e10');
    expect(qrCodeFromScan('AST-000123')).toBeNull();
  });
});
