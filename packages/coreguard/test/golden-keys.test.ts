import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** The answer keys as delivered (guide §5 Step 9). Replaying them through BookOne comes with Step 9 itself. */
const GOLDEN = path.resolve(__dirname, '../golden');
const companies = readdirSync(GOLDEN).filter((name) => name.startsWith('gc-')).sort();
const read = (company: string, file: string) => JSON.parse(readFileSync(path.join(GOLDEN, company, file), 'utf8'));

type Line = { entry: string; debit: number; credit: number };
type Event = { id: string; outcome: string; journal?: Line[] };

describe('golden company answer keys', () => {
  it('has the 12 companies', () => expect(companies).toHaveLength(12));

  it.each(companies)('%s: draft key, same events as its scenario, every entry balances', (company) => {
    const expected = read(company, 'expected.v1.json');
    const scenario = read(company, 'scenario.v1.json');
    // Change to "signed" only with the accountant's name, membership number and date (guide §7, B1).
    expect(expected.answerKey.status).toBe('draft');
    expect(expected.events.map((e: Event) => e.id)).toEqual(scenario.events.map((e: Event) => e.id));
    const net = new Map<string, number>();
    for (const line of (expected.events as Event[]).flatMap((e) => e.journal ?? [])) {
      expect(Number.isSafeInteger(line.debit) && Number.isSafeInteger(line.credit)).toBe(true);
      net.set(line.entry, (net.get(line.entry) ?? 0) + line.debit - line.credit);
    }
    expect(net.size).toBeGreaterThan(0);
    expect([...net].filter(([, cents]) => cents !== 0)).toEqual([]);
  });
});
