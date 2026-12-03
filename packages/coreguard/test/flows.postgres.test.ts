/**
 * CoreGuard flows — Appendix B Part 2: C1, C2, C3, C4, G10, G11 and the five A5 cases,
 * the hash chain (G08), ported from coreguard-implementation-pack/test/run_flows.sh.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const T = '11111111-1111-1111-1111-111111111111';
const U = '33333333-3333-3333-3333-333333333333';
const BANK = 'a0000000-0000-0000-0000-000000001100';
const SALES = 'a0000000-0000-0000-0000-000000004000';
const AR = 'a0000000-0000-0000-0000-000000001300';
const P1 = 'd0000000-0000-0000-0000-000000000001';
const P2 = 'd0000000-0000-0000-0000-000000000002';
const b = 'b0000000-0000-0000-0000-0000000001';
const R1 = 'a5000000-0000-0000-0000-000000000001';
const R2 = 'a5000000-0000-0000-0000-000000000002';
const R3 = 'a5000000-0000-0000-0000-000000000003';

const post = (n: string, date: string, amount: number, doc?: string) =>
  `INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date,source_kind,source_id) VALUES ('b0000000-0000-0000-0000-0000000001${n}','${T}','${U}',${amount},'${BANK}','${date}',${doc ? `'sales_invoice','${doc}'` : 'NULL,NULL'});
   INSERT INTO journal_entries(id,tenant_id,user_id,transaction_id,entry_date) VALUES ('c0000000-0000-0000-0000-0000000001${n}','${T}','${U}','b0000000-0000-0000-0000-0000000001${n}','${date}');
   INSERT INTO journal_lines(tenant_id,journal_entry_id,account_id,side,amount) VALUES ('${T}','c0000000-0000-0000-0000-0000000001${n}','${BANK}','debit',${amount}),('${T}','c0000000-0000-0000-0000-0000000001${n}','${SALES}','credit',${amount});`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!runPostgres)('CoreGuard flows on 060–069 (C1–C4, G08, G10, G11, A5)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('flows');
    const err = await h.exec(
      'admin',
      `INSERT INTO users VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','T1');
       INSERT INTO parties(id,tenant_id,name) VALUES ('${P1}','${T}','P1'),('${P2}','${T}','P2');
       INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role,is_group,is_active) VALUES
        ('${BANK}','${T}','1100','Bank','asset','debit','bank','0','1'),
        ('${AR}','${T}','1300','AR','asset','debit','ar','0','1'),
        ('${SALES}','${T}','4000','Sales','income','credit',NULL,'0','1');
       INSERT INTO coreguard.runs(id,kind,trigger,product_version,product_sha,coreguard_version,ruleset_hash)
         SELECT x,'sentinel_full','schedule','t','t','2.0.0','h' FROM unnest(array['${R1}','${R2}','${R3}']::uuid[]) x;`,
    );
    if (err) throw new Error(`fixture failed: ${err}`);
  });

  afterAll(async () => {
    await h?.drop();
  });

  it('C1 posting in flight while April is closed: close waits, fingerprint matches the ledger', async () => {
    // Connection 1 posts into April and holds its transaction for 3 s (shared tenant-month lock from G05).
    const poster = h.connect('app');
    const closer = h.connect('app');
    try {
      // postgres.js queries are lazy: execute() sends it now.
      const inFlight = poster.unsafe(`BEGIN; ${post('01', '2026-04-30', 999)} SELECT pg_sleep(3); COMMIT;`).execute();
      await sleep(1000);
      // Connection 2 closes April: lock_period takes the exclusive lock, so it must wait for connection 1.
      const started = Date.now();
      await closer.unsafe(
        `BEGIN; SELECT set_config('app.current_tenant_id','${T}',true); SELECT coreguard.lock_period('${T}','2026-04','${U}','month end'); COMMIT;`,
      );
      const waitedSeconds = (Date.now() - started) / 1000;
      await inFlight;
      const fingerprint = await h.scalar(
        'admin',
        `select tb_json->'4000'->>'credit_cents' from coreguard.period_fingerprints where period='2026-04' and superseded_at is null`,
      );
      const ledger = await h.scalar(
        'admin',
        `select sum((amount*100)::bigint) from journal_lines jl join journal_entries je on je.id=jl.journal_entry_id
          join accounts a on a.id=jl.account_id where a.code='4000' and jl.side='credit' and je.entry_date<='2026-04-30'`,
      );
      expect(waitedSeconds).toBeGreaterThan(1.5);
      expect(ledger).toBe('99900');
      expect(fingerprint).toBe(ledger);
    } finally {
      await poster.end({ timeout: 5 });
      await closer.end({ timeout: 5 });
    }
  });

  describe('C2/C3 operation keys (two connections)', () => {
    const KEY = 'op-2026-receipt-000001';
    const call = (key: string, hash: string) => `SELECT test_post_receipt('${key}','${hash}')`;

    it('C2 identical retry from two connections: one receipt, the second returns the first result', async () => {
      const err = await h.exec(
        'admin',
        `CREATE OR REPLACE FUNCTION public.test_post_receipt(k text, h text) RETURNS jsonb LANGUAGE plpgsql AS $$
         DECLARE prior jsonb; t uuid; e uuid;
         BEGIN
           PERFORM set_config('app.current_tenant_id', '${T}', true);
           prior := coreguard.claim_operation('${T}', k, h, 'receipt');
           IF prior IS NOT NULL THEN RETURN prior || '{"replayed":true}'; END IF;
           PERFORM pg_sleep(1.5);
           INSERT INTO transactions(tenant_id,user_id,amount,payment_account_id,date) VALUES ('${T}','${U}',708,'${BANK}','2026-05-02') RETURNING id INTO t;
           INSERT INTO journal_entries(tenant_id,user_id,transaction_id,entry_date) VALUES ('${T}','${U}',t,'2026-05-02') RETURNING id INTO e;
           INSERT INTO journal_lines(tenant_id,journal_entry_id,account_id,side,amount) VALUES ('${T}',e,'${BANK}','debit',708),('${T}',e,'${SALES}','credit',708);
           UPDATE public.ledger_operations SET result = jsonb_build_object('transactionId', t) WHERE tenant_id='${T}' AND operation_key=k;
           RETURN jsonb_build_object('transactionId', t);
         END $$; GRANT EXECUTE ON FUNCTION public.test_post_receipt(text,text) TO cg_test_app;`,
      );
      expect(err).toBeNull();
      const one = h.connect('app');
      const two = h.connect('app');
      try {
        const first = one.unsafe(call(KEY, 'h1')).execute();
        await sleep(300);
        const [a, b] = await Promise.all([first, two.unsafe(call(KEY, 'h1'))]);
        const r1 = a[0]!.test_post_receipt as Record<string, unknown>;
        const r2 = b[0]!.test_post_receipt as Record<string, unknown>;
        expect(r1.transactionId).toBeTruthy();
        expect(r2).toEqual({ transactionId: r1.transactionId, replayed: true });
      } finally {
        await one.end({ timeout: 5 });
        await two.end({ timeout: 5 });
      }
      expect(await h.scalar('admin', 'select count(*) from transactions where amount=708')).toBe('1');
    });

    it('C3 same key with changed contents is refused', async () => {
      expect(await h.exec('app', call(KEY, 'h2'))).toContain('reused with different contents');
    });

    it('C3 a missing or short key is refused', async () => {
      expect(await h.exec('app', call('short', 'h1'))).toContain('operation key required');
    });
  });

  describe('C4 post -> reverse -> repost (cg_post_once_live)', () => {
    const DOC = 'f0000000-0000-0000-0000-000000000001';
    const tx = (n: string, date: string) => `BEGIN; ${post(n, date, 100, DOC)} COMMIT;`;

    it('post document', async () => {
      expect(await h.exec('app', tx('10', '2026-05-05'))).toBeNull();
    });
    it('second live post refused', async () => {
      expect(await h.exec('app', tx('11', '2026-05-05'))).toContain('cg_post_once_live');
    });
    it('reverse (reversal row + link, one transaction)', async () => {
      const c = 'c0000000-0000-0000-0000-000000000112';
      expect(
        await h.exec(
          'app',
          `BEGIN;
           INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date,source_kind,source_id,reverses_transaction_id) VALUES ('${b}12','${T}','${U}',100,'${BANK}','2026-05-06','sales_invoice','${DOC}','${b}10');
           INSERT INTO journal_entries(id,tenant_id,user_id,transaction_id,entry_date) VALUES ('${c}','${T}','${U}','${b}12','2026-05-06');
           INSERT INTO journal_lines(tenant_id,journal_entry_id,account_id,side,amount) VALUES ('${T}','${c}','${SALES}','debit',100),('${T}','${c}','${BANK}','credit',100);
           UPDATE transactions SET reversed_by_transaction_id='${b}12' WHERE id='${b}10'; COMMIT;`,
        ),
      ).toBeNull();
    });
    it('repost after reversal ok', async () => {
      expect(await h.exec('app', tx('13', '2026-05-07'))).toBeNull();
    });
    it('second live repost refused', async () => {
      expect(await h.exec('app', tx('14', '2026-05-07'))).toContain('cg_post_once_live');
    });
  });

  describe('G10 party on control lines', () => {
    const post = (n: string, date: string, sides: [string, string], party: string, extra = '') =>
      h.exec(
        'app',
        `BEGIN; INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date,reverses_transaction_id)
           VALUES ('${b}${n}','${T}','${U}',5,'${BANK}','${date}',${extra || 'NULL'});
         INSERT INTO journal_entries(id,tenant_id,user_id,transaction_id,entry_date) VALUES ('c0000000-0000-0000-0000-0000000001${n}','${T}','${U}','${b}${n}','${date}');
         INSERT INTO journal_lines(tenant_id,journal_entry_id,account_id,side,amount,party_id) VALUES
           ('${T}','c0000000-0000-0000-0000-0000000001${n}','${AR}','${sides[0]}',5,${party}),
           ('${T}','c0000000-0000-0000-0000-0000000001${n}','${SALES}','${sides[1]}',5,NULL); COMMIT;`,
      );
    it('AR line without party refused', async () => {
      expect(await post('20', '2026-05-08', ['debit', 'credit'], 'NULL')).toContain('COREGUARD G10');
    });
    it('AR line with party ok', async () => {
      expect(await post('21', '2026-05-08', ['debit', 'credit'], `'${P1}'`)).toBeNull();
      expect(await post('22', '2026-05-08', ['credit', 'debit'], 'NULL', `'${b}21'`), 'its reversal must name it too').toContain('COREGUARD G10');
    });
    it('an entry from before the guard can still be reversed as it is', async () => {
      const entry = 'c0000000-0000-0000-0000-000000000123';
      expect(
        await h.exec(
          'maint',
          `BEGIN; SET LOCAL bookone.ledger_maintenance = 'coreguard_corruption';
           INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date) VALUES ('${b}23','${T}','${U}',5,'${BANK}','2026-05-08');
           INSERT INTO journal_entries(id,tenant_id,user_id,transaction_id,entry_date) VALUES ('${entry}','${T}','${U}','${b}23','2026-05-08');
           INSERT INTO journal_lines(tenant_id,journal_entry_id,account_id,side,amount) VALUES ('${T}','${entry}','${AR}','debit',5),('${T}','${entry}','${SALES}','credit',5); COMMIT;`,
        ),
      ).toBeNull();
      expect(await post('24', '2026-05-09', ['debit', 'credit'], 'NULL', `'${b}23'`), 'same side is not a reversal').toContain('COREGUARD G10');
      expect(await post('25', '2026-05-09', ['credit', 'debit'], 'NULL', `'${b}23'`)).toBeNull();
    });
  });

  describe('G11 allocations and third-party payments', () => {
    const allocate = (amount: number, key: string | null, payer: string, debtor: string, flag = '0', reason: string | null = null, reference: string | null = null, note: string | null = null) => {
      const q = (v: string | null) => (v === null ? 'NULL' : `'${v}'`);
      return h.exec(
        'app',
        `INSERT INTO settlement_allocations(tenant_id,payment_transaction_id,invoice_transaction_id,allocated_amount,operation_key,payer_party_id,debtor_party_id,third_party,third_party_reason,third_party_reference,third_party_note)
         VALUES ('${T}','${b}10','${b}13',${amount},${q(key)},'${payer}','${debtor}','${flag}',${q(reason)},${q(reference)},${q(note)})`,
      );
    };
    const key = (n: number) => `op-alloc-0000000000${n}`;

    it('same-party allocation ok', async () => {
      expect(await allocate(40, key(1), P1, P1)).toBeNull();
    });
    it('same payment and invoice, new operation ok (D10)', async () => {
      expect(await allocate(30.8, key(2), P1, P1)).toBeNull();
    });
    it('same operation key twice refused', async () => {
      expect(await allocate(1, key(2), P1, P1)).toContain('cg_allocation_once');
    });
    it('payer and debtor differ without the flag: refused', async () => {
      expect(await allocate(5, key(3), P2, P1)).toContain('COREGUARD G11: payer and debtor differ');
    });
    it('third party without a reference refused', async () => {
      expect(await allocate(5, key(4), P2, P1, '1', 'parent_company')).toContain('COREGUARD G11: third-party payment needs');
    });
    it("third party with reason 'other' and no note refused", async () => {
      expect(await allocate(5, key(5), P2, P1, '1', 'other', 'REM-1')).toContain('COREGUARD G11: third-party payment needs');
    });
    it('third party with reason and reference ok', async () => {
      expect(await allocate(5, key(6), P2, P1, '1', 'parent_company', 'REM-778')).toBeNull();
    });
    it('allocation without an operation key refused', async () => {
      expect(await allocate(5, null, P1, P1)).toContain('COREGUARD G11: allocation needs an operation key');
    });
    it('changing an allocation refused', async () => {
      expect(await h.exec('app', `UPDATE settlement_allocations SET allocated_amount=1 WHERE operation_key='${key(1)}'`)).toContain('COREGUARD G04: allocation');
    });
    it('deleting an allocation refused', async () => {
      expect(await h.exec('app', 'DELETE FROM settlement_allocations')).toContain('COREGUARD G04: allocations cannot be deleted');
    });
  });

  describe('G08 hash chain', () => {
    const problems = () => h.scalar('admin', `select coalesce(string_agg(problem, ', ' order by problem), 'none') from coreguard.verify_chain('${T}')`);
    const replica = (text: string) => h.exec('admin', `SET session_replication_role = replica; ${text}`);

    it('the chain verifies clean after the backfill', async () => {
      expect(await h.exec('admin', `SELECT coreguard.backfill_chain('${T}')`)).toBeNull();
      expect(await problems()).toBe('none');
    });
    it('a new posting is chained by itself, and the chain is still clean', async () => {
      expect(await h.exec('app', `BEGIN; ${post('30', '2026-06-01', 55)} COMMIT;`)).toBeNull();
      expect(await h.scalar('admin', `select count(*) from coreguard.ledger_chain where journal_entry_id = 'c0000000-0000-0000-0000-000000000130'`)).toBe('1');
      expect(await problems()).toBe('none');
    });
    it('a superuser edit with the triggers off is detected', async () => {
      expect(await replica(`UPDATE journal_lines SET amount = 66 WHERE journal_entry_id = 'c0000000-0000-0000-0000-000000000130'`)).toBeNull();
      expect(await problems()).toBe('entry changed after commit');
      expect(await replica(`UPDATE journal_lines SET amount = 55 WHERE journal_entry_id = 'c0000000-0000-0000-0000-000000000130'`)).toBeNull();
      expect(await problems()).toBe('none');
    });
    it('an entry written with the triggers off is detected', async () => {
      expect(await replica(post('31', '2026-01-15', 7))).toBeNull();
      expect(await problems()).toBe('entry missing from chain (written with triggers off?)');
    });
    it('a deleted entry is detected (not in the guide), and the app login cannot hide anything with a backfill', async () => {
      await replica(`DELETE FROM journal_lines WHERE journal_entry_id = 'c0000000-0000-0000-0000-000000000130'; DELETE FROM journal_entries WHERE id = 'c0000000-0000-0000-0000-000000000130'`);
      expect(await problems()).toContain('entry deleted after commit');
      expect(await h.exec('app', `SELECT coreguard.backfill_chain('${T}')`)).toContain('permission denied');
    });
  });

  describe('A5 findings: acknowledge, timeout, recheck', () => {
    it('run 1: red', async () => {
      const err = await h.exec(
        'admin',
        `SELECT coreguard.record_check_result('${R1}','${T}','CG-A01','violations',NULL,'[{"fp":"CG-A01|${T}|ar","severity":"critical","difference_cents":10000,"subject":{"control":"ar"},"message":"AR differs"}]')`,
      );
      expect(err).toBeNull();
      expect(await h.scalar('admin', `select coreguard.tenant_status('${T}','${R1}')`)).toBe('red');
    });

    it('after acknowledge: still red', async () => {
      expect(await h.exec('admin', `UPDATE coreguard.findings SET acknowledged_by='${U}', acknowledged_at=now(), acknowledge_note='on it'`)).toBeNull();
      expect(await h.scalar('admin', `select coreguard.tenant_status('${T}','${R1}')`)).toBe('red');
    });

    it('after timeout: finding open, ack kept', async () => {
      // The check times out inside its savepoint; the run records outcome 'error', which never changes findings.
      // The worker's per-check protocol (§6.8.2), one statement at a time on one connection: the check times out
      // inside its savepoint, is rolled back to it, and the run records outcome 'error' (which never changes findings).
      // (The reference script sends all of this as one psql -c string, which the timeout aborts before recording.)
      const conn = h.connect('admin');
      let timedOut = false;
      try {
        await conn.unsafe('BEGIN');
        await conn.unsafe('SAVEPOINT cg_check');
        await conn.unsafe(`SET LOCAL statement_timeout='200ms'`);
        try {
          await conn.unsafe('SELECT pg_sleep(1)');
        } catch (error) {
          timedOut = /statement timeout/.test(String((error as Error).message));
        }
        await conn.unsafe('ROLLBACK TO SAVEPOINT cg_check');
        await conn.unsafe(
          `SELECT coreguard.record_check_result('${R2}','${T}','CG-A01','error','canceling statement due to statement timeout',NULL)`,
        );
        await conn.unsafe('COMMIT');
      } finally {
        await conn.end({ timeout: 5 });
      }
      expect(timedOut).toBe(true);
      expect(await h.scalar('admin', `select outcome from coreguard.check_results where run_id='${R2}'`)).toBe('error');
      expect(await h.scalar('admin', `select status||'|'||(acknowledged_by is not null) from coreguard.findings`)).toBe('open|true');
    });

    it('after timeout: still red', async () => {
      expect(await h.scalar('admin', `select coreguard.tenant_status('${T}','${R2}')`)).toBe('red');
    });

    it('recheck clean: resolved, green', async () => {
      expect(await h.exec('admin', `SELECT coreguard.record_check_result('${R3}','${T}','CG-A01','passed',NULL,'[]')`)).toBeNull();
      expect(await h.scalar('admin', `select f.status||'|'||coreguard.tenant_status('${T}','${R3}') from coreguard.findings f`)).toBe(
        'resolved|green',
      );
    });
  });
});
