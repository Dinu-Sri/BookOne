import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { missingRules, readMigrations, writtenRules, type PresentRules } from '../src/lab/written-rules';

const none: PresentRules = { constraints: new Set(), checks: new Map(), uniques: new Set() };
const from = (text: string, name = '001_a.sql') => writtenRules([{ name, text }]);

describe('rules written in the migrations against the database', () => {
  it('reads named and unnamed rules inside a table, and rules added later', () => {
    const rules = from(`CREATE TABLE IF NOT EXISTS public.jobs (
      id uuid PRIMARY KEY, -- CHECK (not a rule)
      code text NOT NULL UNIQUE,
      state text NOT NULL DEFAULT 'a, (b' CHECK (state IN ('a', 'b')),
      qty numeric(12,2),
      CONSTRAINT jobs_qty_ck CHECK (qty > 0 AND (state <> 'b' OR qty < 5)),
      UNIQUE (qty, code)
    );
    ALTER TABLE jobs ADD CONSTRAINT jobs_code_ck CHECK (code <> '');`);
    expect(rules.map((r) => [r.kind, r.name, r.columns?.join(',')])).toEqual([
      ['unique', null, 'code'],
      ['check', null, undefined],
      ['check', 'jobs_qty_ck', undefined],
      ['unique', null, 'code,qty'],
      ['check', 'jobs_code_ck', undefined],
    ]);
  });

  it('names each rule the database does not have', () => {
    const rules = from(`CREATE TABLE a (x int CHECK (x > 0), y int, CONSTRAINT a_y_ck CHECK (y > 0), UNIQUE (y, x));`);
    expect(missingRules(rules, none)).toEqual([
      '001_a.sql: a UNIQUE (x, y)',
      '001_a.sql: a a_y_ck',
      '001_a.sql: a has 0 of 1 CHECKs written without a name',
    ]);
    expect(missingRules(rules, { constraints: new Set(['a|a_y_ck']), checks: new Map([['a', 2]]), uniques: new Set(['a|x,y']) })).toEqual([]);
  });

  it('leaves out a rule a later migration dropped, but not one it wrote again', () => {
    const first = { name: '001_a.sql', text: 'CREATE TABLE a (x int, CONSTRAINT a_one CHECK (x > 0), CONSTRAINT a_two CHECK (x < 9));' };
    const second = {
      name: '002_a.sql',
      text: 'ALTER TABLE a DROP CONSTRAINT IF EXISTS a_one; ALTER TABLE a DROP CONSTRAINT IF EXISTS a_two; ALTER TABLE a ADD CONSTRAINT a_two CHECK (x < 99);',
    };
    expect(new Set(writtenRules([first, second]).map((r) => r.name))).toEqual(new Set(['a_two']));
  });

  it('reads every migration of the product', () => {
    const rules = writtenRules(readMigrations(path.resolve(__dirname, '../../..')));
    expect(rules.length).toBeGreaterThan(300);
    expect(rules.some((r) => r.name === 'cheques_amount_ck')).toBe(true);
  });
});
