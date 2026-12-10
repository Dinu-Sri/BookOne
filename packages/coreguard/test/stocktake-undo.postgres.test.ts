/**
 * Guard G15 extended by migration 080 (docs/STOCKTAKE_DESIGN.md section 12, owner decision 2026-12-10, Release C):
 * a posted stocktake can be undone once. Only "posted" becomes "reversed", with when, by whom, its operation key and a
 * reason; the posting details never change; a reversed stocktake is final; undo links are written while it is posted.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/080_stocktake_undo.sql');
const T = 'e2000000-0000-0000-0000-000000000001';
const U = 'e2000000-0000-0000-0000-000000000002';
const COLOMBO = 'e2000000-0000-0000-0000-000000000003';
const DOC = 'e2000000-0000-0000-0000-000000000007';
const DOC2 = 'e2000000-0000-0000-0000-000000000008';

let n = 0;
const id = () => {
  n += 1;
  return `e3000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
};

async function posted(h: Harness): Promise<string> {
  const s = id();
  const doc = id();
  await must(
    h,
    'admin',
    `INSERT INTO inventory_stock_docs(id,tenant_id,user_id,doc_type,document_number,doc_date) VALUES ('${doc}','${T}','${U}','adjustment','ADJ-P${n}','2026-12-10');
     INSERT INTO stocktake_sessions(id,tenant_id,reference,count_type,state,location_id,accounting_date,costing_method,started_by)
       VALUES ('${s}','${T}','STK-U${n}','full','counting','${COLOMBO}','2026-12-10','fifo','${U}');
     SELECT coreguard.take_stock_hold('${T}','${s}','${COLOMBO}');
     UPDATE stocktake_holds SET released_at = now(), release_reason = 'counted' WHERE session_id = '${s}' AND released_at IS NULL;
     UPDATE stocktake_sessions SET state = 'in_review', finished_at = now() WHERE id = '${s}';
     UPDATE stocktake_sessions SET state = 'awaiting_posting', handed_over_at = now() WHERE id = '${s}';
     INSERT INTO stocktake_postings(tenant_id,session_id,stock_doc_id,purpose) VALUES ('${T}','${s}','${doc}','difference');
     UPDATE stocktake_sessions SET state = 'posted', posted_at = now(), posted_by = '${U}', posting_operation_key = 'stocktake:${s}:v1' WHERE id = '${s}';`,
  );
  return s;
}
const undo = (s: string, set = `reversed_at = now(), reversed_by = '${U}', reversal_operation_key = 'stocktake:${s}:undo', reversal_reason = 'Counted the wrong shelf'`) =>
  `UPDATE stocktake_sessions SET state = 'reversed', ${set} WHERE id = '${s}'`;

describe.skipIf(!runPostgres)('migration 080: undo a posted stocktake (G15)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('stocktake080'); // runs every guard migration twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Kandy Tiles');
       INSERT INTO locations(id,tenant_id,name) VALUES ('${COLOMBO}','${T}','Colombo');
       INSERT INTO inventory_stock_docs(id,tenant_id,user_id,doc_type,document_number,doc_date) VALUES
         ('${DOC}','${T}','${U}','adjustment','ADJ-1','2026-12-10'),('${DOC2}','${T}','${U}','adjustment','ADJ-2','2026-12-11');`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration exists and can run again', async () => {
    const text = readFileSync(FILE, 'utf8');
    await must(h, 'admin', text);
  });

  it('a posted stocktake is undone with when, by whom, its operation key and a reason', async () => {
    const s = await posted(h);
    await expect(must(h, 'admin', undo(s, `reversed_at = now(), reversed_by = '${U}', reversal_operation_key = 'k${s}'`))).rejects.toThrow(
      /COREGUARD G15: undoing a stocktake records when, by whom, its operation key and a reason/,
    );
    await expect(must(h, 'admin', undo(s, `reversed_at = now(), reversed_by = '${U}', reversal_operation_key = 'k${s}', reversal_reason = '  '`))).rejects.toThrow(
      /COREGUARD G15: undoing a stocktake records when, by whom, its operation key and a reason/,
    );
    await must(h, 'admin', undo(s));
  });

  it('only a posted stocktake can be undone', async () => {
    const s = id();
    await must(
      h,
      'admin',
      `INSERT INTO stocktake_sessions(id,tenant_id,reference,count_type,state,location_id,accounting_date,costing_method,started_by)
         VALUES ('${s}','${T}','STK-X${n}','full','counting','${COLOMBO}','2026-12-10','fifo','${U}')`,
    );
    await expect(must(h, 'admin', undo(s))).rejects.toThrow(/COREGUARD G15: a stocktake that is counting cannot become reversed/);
  });

  it('a reversed stocktake is final, and its posting details never change', async () => {
    const s = await posted(h);
    await expect(must(h, 'admin', `${undo(s)}; UPDATE stocktake_sessions SET posted_at = now() - interval '1 day' WHERE id = '${s}'`)).rejects.toThrow(
      /COREGUARD G15/,
    );
    await expect(
      must(h, 'admin', undo(s, `posted_by = null, reversed_at = now(), reversed_by = '${U}', reversal_operation_key = 'k2${s}', reversal_reason = 'x'`)),
    ).rejects.toThrow(/COREGUARD G15: the posting details of a stocktake never change/);
    await must(h, 'admin', undo(s));
    await expect(must(h, 'admin', `UPDATE stocktake_sessions SET note = 'changed' WHERE id = '${s}'`)).rejects.toThrow(/COREGUARD G15: a reversed stocktake is final/);
  });

  it('undo details are written only when a stocktake is undone', async () => {
    const s = await posted(h);
    await expect(must(h, 'admin', `UPDATE stocktake_sessions SET reversal_reason = 'x' WHERE id = '${s}'`)).rejects.toThrow(/COREGUARD G15: a posted stocktake is final/);
  });

  it('one operation key undoes one stocktake', async () => {
    const a = await posted(h);
    await must(h, 'admin', undo(a, `reversed_at = now(), reversed_by = '${U}', reversal_operation_key = 'stocktake:same:undo', reversal_reason = 'x'`));
    const b = await posted(h);
    await expect(
      must(h, 'admin', undo(b, `reversed_at = now(), reversed_by = '${U}', reversal_operation_key = 'stocktake:same:undo', reversal_reason = 'x'`)),
    ).rejects.toThrow(/duplicate key|stocktake_sessions_reversal_key_uq/);
  });

  it('undo links are written while the stocktake is posted; posting links only while awaiting posting', async () => {
    const s = await posted(h);
    await expect(
      must(h, 'admin', `INSERT INTO stocktake_postings(tenant_id,session_id,stock_doc_id,purpose) VALUES ('${T}','${s}','${DOC2}','difference')`),
    ).rejects.toThrow(/COREGUARD G15: postings belong to a stocktake that is awaiting posting/);
    await must(h, 'admin', `INSERT INTO stocktake_postings(tenant_id,session_id,stock_doc_id,purpose) VALUES ('${T}','${s}','${DOC2}','undo_difference')`);
    await must(h, 'admin', undo(s));
    const other = await posted(h);
    await must(h, 'admin', undo(other, `reversed_at = now(), reversed_by = '${U}', reversal_operation_key = 'k3${other}', reversal_reason = 'x'`));
    const doc3 = id();
    await must(h, 'admin', `INSERT INTO inventory_stock_docs(id,tenant_id,user_id,doc_type,document_number,doc_date) VALUES ('${doc3}','${T}','${U}','adjustment','ADJ-3','2026-12-11')`);
    await expect(
      must(h, 'admin', `INSERT INTO stocktake_postings(tenant_id,session_id,stock_doc_id,purpose) VALUES ('${T}','${other}','${doc3}','undo_difference')`),
    ).rejects.toThrow(/COREGUARD G15: undo links belong to a posted stocktake, written in the same step that undoes it/);
  });

  it('a write-down is still written while a stocktake is awaiting posting', async () => {
    const s = id();
    const line = id();
    const prod = id();
    await must(
      h,
      'admin',
      `INSERT INTO inventory_products(id,tenant_id,sku,name) VALUES ('${prod}','${T}','T-${n}','Tile');
       INSERT INTO stocktake_sessions(id,tenant_id,reference,count_type,state,location_id,accounting_date,costing_method,started_by)
         VALUES ('${s}','${T}','STK-W${n}','full','counting','${COLOMBO}','2026-12-10','fifo','${U}');
       SELECT coreguard.take_stock_hold('${T}','${s}','${COLOMBO}');
       UPDATE stocktake_holds SET released_at = now(), release_reason = 'counted' WHERE session_id = '${s}' AND released_at IS NULL;
       UPDATE stocktake_sessions SET state = 'in_review', finished_at = now() WHERE id = '${s}';
       UPDATE stocktake_sessions SET state = 'awaiting_posting', handed_over_at = now() WHERE id = '${s}';
       INSERT INTO stocktake_lines(id,tenant_id,session_id,product_id) VALUES ('${line}','${T}','${s}','${prod}');
       INSERT INTO stocktake_write_downs(tenant_id,session_id,line_id,product_id,stock_doc_id,qty,cost_total,nrv_unit,nrv_total,amount)
         VALUES ('${T}','${s}','${line}','${prod}','${DOC}',2,1000,150,300,700);`,
    );
  });

  it('the app login cannot skip the guard', async () => {
    const s = await posted(h);
    const err = await h.exec('app', `SELECT set_config('app.current_tenant_id', '${T}', false); UPDATE stocktake_sessions SET state = 'reversed' WHERE id = '${s}'`);
    expect(err).toMatch(/COREGUARD G15/);
  });
});
