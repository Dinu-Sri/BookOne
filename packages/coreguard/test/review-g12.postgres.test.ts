/** Guard G12 (migration 073): expert review records are append only (docs/EXPERT_CERTIFICATION_DESIGN.md §7.1). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/073_expert_review.sql');
const X = 'e0000000-0000-0000-0000-000000000001';
const S = 'e0000000-0000-0000-0000-000000000002';
const R = 'e0000000-0000-0000-0000-000000000003';

/** A first row for each append-only table, and a second one to show inserts stay open. */
const ROWS: Record<string, (n: number) => string> = {
  golden_event_reviews: (n) =>
    `INSERT INTO golden_event_reviews(id,expert_id,company_code,event_id,fingerprint,decision,reasoning) VALUES (${n === 1 ? `'${R}'` : 'DEFAULT'},'${X}','GC-001','E0${n}','${'a'.repeat(64)}','approved','VAT is due when the advance is received.')`,
  golden_review_citations: () => `INSERT INTO golden_review_citations(review_id,source_id,pages,section) VALUES ('${R}','${S}','12','s. 5(1)')`,
  golden_event_resolutions: (n) =>
    `INSERT INTO golden_event_resolutions(company_code,event_id,fingerprint,decision,reason) VALUES ('GC-001','E0${n}','${'a'.repeat(64)}','accept_approvals','The objection was answered.')`,
  golden_ca_answers: (n) => `INSERT INTO golden_ca_answers(expert_id,company_code,question_id,answer) VALUES ('${X}','GC-001','CA-Q${n}','Yes, at receipt.')`,
  golden_key_signoffs: (n) => `INSERT INTO golden_key_signoffs(company_code,key_version,key_hash,experts) VALUES ('GC-00${n}',1,'${'b'.repeat(64)}','[]')`,
};

describe.skipIf(!runPostgres)('G12 expert review records are append only', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('review073'); // runs 073 twice, as every start does
    await must(h, 'admin', `INSERT INTO review_experts(id,email) VALUES ('${X}','expert@example.test')`);
    await must(h, 'admin', `INSERT INTO review_sources(id,title) VALUES ('${S}','VAT Act No. 14 of 2002')`);
    for (const sql of Object.values(ROWS)) await must(h, 'admin', sql(1));
    for (const t of Object.keys(ROWS)) await must(h, 'admin', `GRANT SELECT, DELETE ON ${t} TO cg_test_maint`);
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  for (const [t, row] of Object.entries(ROWS)) {
    it(`${t}: a new row is accepted`, async () => {
      expect(await h.exec('admin', row(2))).toBeNull();
    });
    it(`${t}: changing a row is refused`, async () => {
      expect(await h.exec('admin', `UPDATE ${t} SET created_at = now() - interval '1 day'`)).toMatch(/COREGUARD G12/);
    });
    it(`${t}: deleting a row is refused`, async () => {
      expect(await h.exec('admin', `DELETE FROM ${t}`)).toMatch(/COREGUARD G12/);
    });
  }

  it('the expert and library tables stay editable (profile, archive)', async () => {
    expect(await h.exec('admin', `UPDATE review_experts SET full_name = 'Nimal Perera' WHERE id = '${X}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE review_sources SET archived_at = now() WHERE id = '${S}'`)).toBeNull();
  });

  it('the company login cannot read or add review rows (expert password hashes stay platform only)', async () => {
    expect(await h.scalar('admin', 'SELECT count(*) FROM review_experts')).toBe('1');
    expect(await h.scalar('app', 'SELECT count(*) FROM review_experts')).toBe('0');
    expect(await h.exec('app', `INSERT INTO golden_ca_answers(expert_id,company_code,question_id,answer) VALUES ('${X}','GC-001','CA-Q9','x')`)).toMatch(
      /row-level security/,
    );
  });

  it('authorised maintenance can still clean up', async () => {
    expect(
      await h.exec('maint', `BEGIN; SET LOCAL bookone.ledger_maintenance = 'coreguard_corruption'; DELETE FROM golden_ca_answers; COMMIT;`),
    ).toBeNull();
  });
});
