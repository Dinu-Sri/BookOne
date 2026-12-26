import { describe, expect, it } from 'vitest';
import { ACCOUNTING_STANDARDS } from '../src/slfrs18';
import { SCREEN_STANDARD, STANDARD_AREAS, standardNote } from '../src/standards';
import { NAV_SUITES } from '../../../apps/web/src/lib/nav-suites';

describe('the standard each part of BookOne follows', () => {
  it('names one for every area and every choice of standard', () => {
    for (const area of STANDARD_AREAS) for (const s of ACCOUNTING_STANDARDS) {
      const n = standardNote(area, s);
      expect(n.short.length && n.full.length && n.text.length && n.area.length, `${area} ${s}`).toBeTruthy();
    }
  });
  it('full SLFRS names the standard, SMEs the section, and the statements change to SLFRS 18', () => {
    expect(standardNote('inventory', 'slfrs').short).toBe('LKAS 2');
    expect(standardNote('inventory', 'slfrs_sme').short).toBe('SLFRS for SMEs, section 13');
    expect(standardNote('assets', 'slfrs_smaller').short).toBe('SLFRS for Smaller Entities');
    expect(standardNote('deferred', 'slfrs').short).toBe('SLFRS 15');
    expect(standardNote('currency', 'slfrs').short).toBe('LKAS 21');
    expect(standardNote('currency', 'slfrs_sme').short).toBe('SLFRS for SMEs, section 30');
    expect(standardNote('statements', 'slfrs').short).toBe('LKAS 1');
    expect(standardNote('statements', 'slfrs', 'slfrs18').short).toBe('SLFRS 18');
  });
  it('a law does not change with the accounting standard', () => {
    expect(new Set(ACCOUNTING_STANDARDS.map((s) => standardNote('vat', s).short)).size).toBe(1);
  });
  it('every screen in the list is a menu item', () => {
    const labels = new Set(NAV_SUITES.flatMap((s) => s.items.map((i) => i.label)));
    expect(Object.keys(SCREEN_STANDARD).filter((l) => !labels.has(l))).toEqual([]);
  });
});
