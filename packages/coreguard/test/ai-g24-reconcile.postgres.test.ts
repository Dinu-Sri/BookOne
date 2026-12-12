/**
 * Guard G24 (7) and (8), migration 088: the reconciliation agent only suggests (docs/AI_AGENTS_DESIGN.md sections 5 and 7).
 * Run as the owner role, as the other guard tests do: row-level security is tested with the app's own login elsewhere.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/088_ai_reconcile.sql');
const T = 'fa880000-0000-0000-0000-000000000001';
const OTHER = 'fa880000-0000-0000-0000-000000000002';
const U = 'fa880000-0000-0000-0000-000000000003';
const BANK = 'fa880000-0000-0000-0000-000000000004';
const BANK_OTHER = 'fa880000-0000-0000-0000-000000000005';
const REC = 'fa880000-0000-0000-0000-000000000006'; // a reconciliation of T
const REC_TWO = 'fa880000-0000-0000-0000-000000000007'; // another of T
const REC_OTHER = 'fa880000-0000-0000-0000-000000000008'; // OTHER's
const TX = 'fa880000-0000-0000-0000-000000000009';

let n = 0;
const id = () => `fa881000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;
const G24 = /COREGUARD G24/;

describe.skipIf(!runPostgres)('G24 reconciliation agent suggestions', () => {
  let h: Harness;

  const run = async (opts: { status?: 'running' | 'done'; session?: string; tenant?: string } = {}) => {
    const runId = id();
    await must(
      h,
      'admin',
      `INSERT INTO ai_runs(id, tenant_id, agent, trigger, principal, started_by, recon_session_id)
         VALUES ('${runId}', '${opts.tenant ?? T}', 'reconcile', 'button', 'bookone-agent:reconcile', '${U}', '${opts.session ?? REC}')`,
    );
    if (opts.status === 'done') await must(h, 'admin', `UPDATE ai_runs SET status = 'done', finished_at = now() WHERE id = '${runId}'`);
    return runId;
  };
  const suggest = (runId: string, extra = '', values = '') =>
    `INSERT INTO bank_reconciliation_cases(id, tenant_id, session_id, case_type, state, match_method, ai_run_id${extra})
       VALUES ('${id()}', '${T}', '${REC}', 'match_1_1', 'suggested', 'ai', '${runId}'${values})`;

  beforeAll(async () => {
    h = await createHarness('ai088'); // runs 088 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Lanka Fresh'),('${OTHER}','Someone else');
       INSERT INTO accounts(id, tenant_id, code, name, type, normal_side) VALUES ('${BANK}', '${T}', '1010', 'Bank', 'asset', 'debit'), ('${BANK_OTHER}', '${OTHER}', '1010', 'Bank', 'asset', 'debit');
       INSERT INTO bank_reconciliation_sessions(id, tenant_id, bank_account_id, period_from, period_to)
         VALUES ('${REC}', '${T}', '${BANK}', '2026-11-01', '2026-11-30'), ('${REC_TWO}', '${T}', '${BANK}', '2026-10-01', '2026-10-31'),
                ('${REC_OTHER}', '${OTHER}', '${BANK_OTHER}', '2026-11-01', '2026-11-30');`,
    );
    // A posted entry for the case to point at (written with the guards' test bypass: its journal does not matter here).
    await must(
      h,
      'maint',
      `BEGIN; SET LOCAL bookone.ledger_maintenance = 'coreguard_corruption';
       INSERT INTO transactions(id, tenant_id, user_id, accounting_type, direction, party, description, amount, payment_method, payment_account_id, date)
         VALUES ('${TX}', '${T}', '${U}', 'cash', 'money_out', 'HNB', 'Bank charges', 100, 'bank', '${BANK}', '2026-11-05'); COMMIT;`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  it('a reconciliation run is the reconcile agent on a reconciliation of the same company, and keeps it', async () => {
    const insert = (agent: string, session: string | null) =>
      `INSERT INTO ai_runs(tenant_id, agent, trigger, principal, started_by, recon_session_id)
         VALUES ('${T}', '${agent}', 'button', 'bookone-agent:reconcile', '${U}', ${session ? `'${session}'` : 'NULL'})`;
    expect(await h.exec('admin', insert('reconcile', REC_OTHER))).toMatch(G24);
    expect(await h.exec('admin', insert('ask_books', REC))).toMatch(G24);
    expect(await h.exec('admin', insert('reconcile', null))).toMatch(G24);
    const runId = await run();
    expect(await h.exec('admin', `UPDATE ai_runs SET recon_session_id = '${REC_TWO}' WHERE id = '${runId}'`)).toMatch(G24);
    // Progress may be written while it runs.
    expect(await h.exec('admin', `UPDATE ai_runs SET progress = '{"total": 4, "done": 2}' WHERE id = '${runId}'`)).toBeNull();
    // One run per reconciliation at a time.
    expect(await h.exec('admin', insert('reconcile', REC))).toMatch(/ai_runs_one_recon_uq/);
    await must(h, 'admin', `UPDATE ai_runs SET status = 'done', finished_at = now() WHERE id = '${runId}'`);
  });

  it('the AI writes only suggestions, from its running run, for that run’s company and reconciliation', async () => {
    const runId = await run();
    expect(await h.exec('admin', suggest(runId))).toBeNull();
    expect(await h.exec('admin', suggest(runId, '', '').replace("'suggested'", "'needs_review'"))).toBeNull();
    expect(await h.exec('admin', suggest(runId).replace("'suggested'", "'confirmed'"))).toMatch(G24);
    expect(await h.exec('admin', suggest(runId, ', confirmed_by', `, '${U}'`))).toMatch(G24);
    expect(await h.exec('admin', suggest(runId, ', created_transaction_id', `, '${TX}'`))).toMatch(G24);
    // The match method and the run go together.
    expect(await h.exec('admin', suggest(runId).replace("'ai', '", "'exact', '"))).toMatch(G24);
    expect(
      await h.exec('admin', `INSERT INTO bank_reconciliation_cases(tenant_id, session_id, case_type, match_method) VALUES ('${T}', '${REC}', 'match_1_1', 'ai')`),
    ).toMatch(G24);
    // Another reconciliation, another company, a finished run.
    expect(await h.exec('admin', suggest(runId).replace(`'${REC}'`, `'${REC_TWO}'`))).toMatch(G24);
    const other = await run({ tenant: OTHER, session: REC_OTHER });
    expect(await h.exec('admin', suggest(other))).toMatch(G24);
    const done = await run({ status: 'done', session: REC_TWO });
    expect(await h.exec('admin', suggest(done).replace(`'${REC}'`, `'${REC_TWO}'`))).toMatch(G24);
    // The rules engine's own cases are not touched.
    expect(
      await h.exec('admin', `INSERT INTO bank_reconciliation_cases(tenant_id, session_id, case_type, state, match_method) VALUES ('${T}', '${REC}', 'match_1_1', 'confirmed', 'exact')`),
    ).toBeNull();
    await must(h, 'admin', `UPDATE ai_runs SET status = 'done', finished_at = now() WHERE id = '${runId}'`);
  });

  it('a person confirms a suggestion, in a later step than the one that wrote it, and it stays the AI’s', async () => {
    const runId = await run();
    const caseId = id();
    await must(h, 'admin', suggest(runId).replace(/VALUES \('[^']+'/, `VALUES ('${caseId}'`));
    expect(await h.scalar('admin', `SELECT ai_xact IS NOT NULL FROM bank_reconciliation_cases WHERE id = '${caseId}'`)).toBe('true');

    // Written and confirmed in one transaction: refused.
    const same = id();
    expect(
      await h.exec(
        'app',
        `BEGIN; ${suggest(runId).replace(/VALUES \('[^']+'/, `VALUES ('${same}'`)};
         UPDATE bank_reconciliation_cases SET state = 'confirmed', confirmed_by = '${U}', confirmed_at = now() WHERE id = '${same}'; COMMIT;`,
      ),
    ).toMatch(G24);

    expect(await h.exec('admin', `UPDATE bank_reconciliation_cases SET state = 'confirmed', confirmed_at = now() WHERE id = '${caseId}'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE bank_reconciliation_cases SET match_method = 'manual' WHERE id = '${caseId}'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE bank_reconciliation_cases SET ai_run_id = NULL, match_method = NULL WHERE id = '${caseId}'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE bank_reconciliation_cases SET ai_xact = 1 WHERE id = '${caseId}'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE bank_reconciliation_cases SET created_transaction_id = '${TX}' WHERE id = '${caseId}'`)).toMatch(G24);
    // The person's confirmation, and an entry added with it, are fine; so is setting it aside.
    expect(
      await h.exec(
        'app',
        `UPDATE bank_reconciliation_cases SET state = 'confirmed', confirmed_by = '${U}', confirmed_at = now(), created_transaction_id = '${TX}' WHERE id = '${caseId}'`,
      ),
    ).toBeNull();
    const rejected = id();
    await must(h, 'admin', suggest(runId).replace(/VALUES \('[^']+'/, `VALUES ('${rejected}'`));
    expect(await h.exec('admin', `UPDATE bank_reconciliation_cases SET voided_at = now() WHERE id = '${rejected}'`)).toBeNull();
    // A case of the rules engine cannot become an AI one later.
    const plain = id();
    await must(h, 'admin', `INSERT INTO bank_reconciliation_cases(id, tenant_id, session_id, case_type) VALUES ('${plain}', '${T}', '${REC}', 'create_entry')`);
    expect(await h.exec('admin', `UPDATE bank_reconciliation_cases SET match_method = 'ai', ai_run_id = '${runId}' WHERE id = '${plain}'`)).toMatch(G24);
    expect(await h.exec('admin', `INSERT INTO bank_reconciliation_cases(tenant_id, session_id, case_type, ai_xact) VALUES ('${T}', '${REC}', 'create_entry', 1)`)).toMatch(G24);
    await must(h, 'admin', `UPDATE ai_runs SET status = 'done', finished_at = now() WHERE id = '${runId}'`);
  });

  it('a saved rule needs a person, and an AI proposal names its run', async () => {
    const runId = await run();
    const rule = (extra: string, values: string) =>
      `INSERT INTO bank_reconciliation_rules(tenant_id, contains, direction, account_code${extra}) VALUES ('${T}', 'SMS ALERT', 'out', '6600'${values})`;
    expect(await h.exec('admin', rule(", status", ", 'active'"))).toMatch(/bank_recon_rules_decided_ck/);
    expect(await h.exec('admin', rule(", source", ", 'ai'"))).toMatch(/bank_recon_rules_source_ck/);
    expect(await h.exec('admin', rule(', source, ai_run_id', `, 'ai', '${runId}'`))).toBeNull();
    // The same open rule twice.
    expect(await h.exec('admin', rule('', '').replace("'SMS ALERT'", "'sms alert'"))).toMatch(/bank_recon_rules_open_uq/);
    await must(h, 'admin', `UPDATE ai_runs SET status = 'done', finished_at = now() WHERE id = '${runId}'`);
  });
});
