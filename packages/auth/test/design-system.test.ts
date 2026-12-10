import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import baseline from './design-system-baseline.json';

/**
 * BookOne design system (docs/UI_DESIGN_RULEBOOK.md "BookOne design system", owner 2026-12-10).
 * A ratchet: screens written before the rule keep their count in design-system-baseline.json and may only go down;
 * a new or changed file may not add one. Lower the baseline when you fix a legacy file (the test tells you).
 */
const SRC = path.resolve(__dirname, '../../../apps/web/src');

const RULES: Record<string, { pattern: RegExp; use: string }> = {
  nativeSelect: { pattern: /<select[\s>]/g, use: 'SelectField (components/ui/select-field.tsx)' },
  nativeDate: { pattern: /type="date"/g, use: 'DateField (components/ui/date-field.tsx)' },
  submitWithoutVariant: {
    pattern: /<Button type="submit"(?![^>]*variant=)[^>]*>/g,
    use: 'variant="primary" on the main action of the screen, variant="secondary" on the others: say which, the default is not a choice',
  },
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.tsx$/.test(name) ? [full] : [];
  });
}

export function designSystemCounts() {
  const out: Record<string, Record<string, number>> = {};
  for (const [rule, { pattern }] of Object.entries(RULES)) {
    out[rule] = {};
    for (const f of files(SRC)) {
      const n = (readFileSync(f, 'utf8').match(pattern) ?? []).length;
      if (n) out[rule]![path.relative(SRC, f).replace(/\\/g, '/')] = n;
    }
  }
  return out;
}

describe('BookOne design system', () => {
  const counts = designSystemCounts();
  for (const [rule, { use }] of Object.entries(RULES)) {
    it(`${rule}: no new uses (use ${use})`, () => {
      const allowed = (baseline as Record<string, Record<string, number>>)[rule] ?? {};
      const grew = Object.entries(counts[rule]!)
        .filter(([f, n]) => n > (allowed[f] ?? 0))
        .map(([f, n]) => `${f}: ${n} (allowed ${allowed[f] ?? 0})`);
      expect(grew, `Use ${use}`).toEqual([]);
    });
    it(`${rule}: the baseline only goes down`, () => {
      const allowed = (baseline as Record<string, Record<string, number>>)[rule] ?? {};
      const stale = Object.entries(allowed)
        .filter(([f, n]) => (counts[rule]![f] ?? 0) < n)
        .map(([f, n]) => `${f}: now ${counts[rule]![f] ?? 0}, baseline ${n}`);
      expect(stale, 'Fixed a legacy screen: lower its number in packages/auth/test/design-system-baseline.json').toEqual([]);
    });
  }

  it('a page title is the screen name only: the layout adds "| BookOne"', () => {
    const doubled = files(SRC)
      .filter((f) => /title: ['`][^'`]*BookOne['`]/.test(readFileSync(f, 'utf8')) && !f.endsWith(path.join('app', 'layout.tsx')))
      .map((f) => path.relative(SRC, f).replace(/\\/g, '/'));
    expect(doubled).toEqual([]);
  });

  it('tabbed screens use the shared ScreenTabs, not their own tab bar', () => {
    const own = files(SRC)
      .filter((f) => !f.endsWith(path.join('ui', 'screen-tabs.tsx')))
      .filter((f) => /role="tablist"/.test(readFileSync(f, 'utf8')))
      .map((f) => path.relative(SRC, f).replace(/\\/g, '/'));
    const allowed = (baseline as { ownTablist?: string[] }).ownTablist ?? [];
    expect(own.filter((f) => !allowed.includes(f)), 'Use ScreenTabs (components/ui/screen-tabs.tsx)').toEqual([]);
  });
});
