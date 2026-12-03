/**
 * Detector tests (guide Step 3, item 3): clean company → 0 rows; plant one defect → exactly that finding.
 * Every case has its own company, and a second untouched company must stay clean.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkById } from '../src/registry';
import { runChecks, type FindingRow } from '../src/sentinel/run-tenant';
import { must, seedCleanCompany, type Company } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

export type ExpectedFinding = {
  subject: Record<string, unknown>;
  /** Cents as text; null when the check reports no amount. */
  difference: string | null;
  severity?: string;
  message?: RegExp;
};

export type DetectorCase = {
  name: string;
  plant: (h: Harness, c: Company) => Promise<void>;
  expect: (c: Company) => ExpectedFinding[];
  /** Platform checks change the shared database, so they put it back. */
  restore?: (h: Harness) => Promise<void>;
};

export async function createSentinelHarness(suite: string): Promise<Harness> {
  const h = await createHarness(suite, ['sentinel_tables.sql']);
  // scripts/init-db.ts records this on every start; CG-L14 judges rows written after the guards were installed.
  await must(
    h,
    'admin',
    `INSERT INTO coreguard.migration_runs(boot_id,file,outcome) VALUES ('00000000-0000-0000-0000-000000000001','062_coreguard_guards.sql','applied'),
       ('00000000-0000-0000-0000-000000000001','064_coreguard_operations.sql','applied');
     INSERT INTO coreguard.app_logins(kind,login_role) VALUES ('web','cg_test_app')`,
  );
  return h;
}

export async function findingsOf(h: Harness, checkId: string, tenantId: string): Promise<FindingRow[]> {
  const check = checkById(checkId);
  if (!check) throw new Error(`${checkId} is not registered`);
  const monitor = h.connect('admin');
  try {
    const [result] = await runChecks(monitor, check.scope === 'tenant' ? tenantId : null, [check], { costingMethod: 'fifo' });
    if (result!.outcome === 'error') throw new Error(`${checkId}: ${result!.error}`);
    return result!.findings;
  } finally {
    await monitor.end({ timeout: 5 });
  }
}

const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
const byText = (a: unknown, b: unknown) => JSON.stringify(a).localeCompare(JSON.stringify(b));

export function detector(checkId: string, cases: DetectorCase[]): void {
  describe.skipIf(!runPostgres)(`${checkId} detector`, () => {
    let h: Harness;
    let bystander: Company;

    beforeAll(async () => {
      h = await createSentinelHarness(`det_${checkId.replace('-', '_').toLowerCase()}`);
      bystander = await seedCleanCompany(h);
    });
    afterAll(async () => {
      await h?.drop();
    });

    for (const c of cases) {
      it(c.name, async () => {
        const company = await seedCleanCompany(h);
        expect(await findingsOf(h, checkId, company.tenant), 'clean company').toEqual([]);
        try {
          await c.plant(h, company);
          const found = await findingsOf(h, checkId, company.tenant);
          const expected = c.expect(company);
          expect(found.map((f) => ({ subject: plain(f.subject), difference: f.difference_cents })).sort(byText)).toEqual(
            expected.map((e) => ({ subject: plain(e.subject), difference: e.difference })).sort(byText),
          );
          for (const e of expected) {
            const match = found.find((f) => JSON.stringify(f.subject) === JSON.stringify(e.subject))!;
            if (e.severity) expect(match.severity).toBe(e.severity);
            if (e.message) expect(match.message).toMatch(e.message);
          }
          if (checkById(checkId)!.scope === 'tenant') {
            expect(await findingsOf(h, checkId, bystander.tenant), 'other company').toEqual([]);
          }
        } finally {
          await c.restore?.(h);
        }
      });
    }
  });
}
