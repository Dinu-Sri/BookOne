/**
 * Guards G14 and G15 extended by migration 076 (docs/STOCKTAKE_DESIGN.md section 11, owner decision 2026-12-09):
 * stock with no location can be counted and is held like a location; a handed-over count is posted once, and the
 * posting links and write-downs are permanent records.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/076_stocktake_posting.sql');
const T = 'e0000000-0000-0000-0000-000000000001';
const U = 'e0000000-0000-0000-0000-000000000002';
const COLOMBO = 'e0000000-0000-0000-0000-000000000003';
const P1 = 'e0000000-0000-0000-0000-000000000005';
const P2 = 'e0000000-0000-0000-0000-000000000006';
const DOC = 'e0000000-0000-0000-0000-000000000007';

let n = 0;
const id = () => {
  n += 1;
  return `e1000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
};
const loc = (l: string | null) => (l ? `'${l}'` : 'null');

/** A counting session holding a place (null: stock with no location); returns the session id. */
async function startCount(h: Harness, place: string | null): Promise<string> {
  const s = id();
  await must(
    h,
    'admin',
    `INSERT INTO stocktake_sessions(id,tenant_id,reference,count_type,state,location_id,accounting_date,costing_method,started_by)
       VALUES ('${s}','${T}','STK-B${n}','full','counting',${loc(place)},'2026-12-09','fifo','${U}');
     SELECT coreguard.take_stock_hold('${T}','${s}',${loc(place)});`,
  );
  return s;
}
const release = (s: string) => `UPDATE stocktake_holds SET released_at = now(), release_reason = 'counted' WHERE session_id = '${s}' AND released_at IS NULL`;
const move = (from: string | null, to: string | null) =>
  `INSERT INTO inventory_movements(tenant_id,user_id,movement_type,product_id,quantity,from_location_id,to_location_id,movement_date)
   VALUES ('${T}','${U}','sale','${P1}',1,${loc(from)},${loc(to)},'2026-12-09')`;
const setUnassigned = (qty: string) => `UPDATE inventory_stock_levels SET qty_on_hand = ${qty} WHERE tenant_id = '${T}' AND product_id = '${P2}' AND location_id IS NULL`;

/** A stocktake walked to awaiting_posting through the allowed states. */
async function handedOver(h: Harness, place: string | null): Promise<string> {
  const s = await startCount(h, place);
  await must(
    h,
    'admin',
    `${release(s)};
     UPDATE stocktake_sessions SET state = 'in_review', finished_at = now() WHERE id = '${s}';
     UPDATE stocktake_sessions SET state = 'awaiting_posting', handed_over_at = now() WHERE id = '${s}';`,
  );
  return s;
}
const post = (s: string, key = `stocktake:${s}:v1`) =>
  `UPDATE stocktake_sessions SET state = 'posted', posted_at = now(), posted_by = '${U}', posting_operation_key = '${key}' WHERE id = '${s}'`;

describe.skipIf(!runPostgres)('migration 076: no-location counts (G14) and posting records (G15)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('stocktake076'); // runs 075 and 076 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Gampaha Hardware');
       INSERT INTO locations(id,tenant_id,name) VALUES ('${COLOMBO}','${T}','Colombo');
       INSERT INTO inventory_products(id,tenant_id,sku,name) VALUES ('${P1}','${T}','HW-001','Hammer'),('${P2}','${T}','HW-002','Saw');
       INSERT INTO inventory_stock_levels(tenant_id,product_id,location_id,qty_on_hand) VALUES ('${T}','${P1}','${COLOMBO}',100),('${T}','${P2}',null,5);
       INSERT INTO inventory_stock_docs(id,tenant_id,user_id,doc_type,document_number,doc_date) VALUES ('${DOC}','${T}','${U}','adjustment','ADJ-1','2026-12-09');`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  describe('G14: stock with no location can be held', () => {
    it('while a count holds "no location", that stock does not change', async () => {
      const s = await startCount(h, null);
      await expect(must(h, 'admin', setUnassigned('4'))).rejects.toThrow(/COREGUARD G14/);
      await expect(
        must(h, 'admin', `INSERT INTO inventory_stock_levels(tenant_id,product_id,location_id,qty_on_hand) VALUES ('${T}','${P1}',null,1)`),
      ).rejects.toThrow(/COREGUARD G14/);
      // A sale or purchase with no location has no place at either end.
      await expect(must(h, 'admin', move(null, null))).rejects.toThrow(/COREGUARD G14: this location is being counted/);
      await must(h, 'admin', release(s));
    });

    it('stock at a real location keeps moving, including a sale whose other end is empty', async () => {
      const s = await startCount(h, null);
      await must(h, 'admin', move(COLOMBO, null));
      await must(h, 'admin', move(null, COLOMBO));
      await must(h, 'admin', `UPDATE inventory_stock_levels SET qty_on_hand = 99 WHERE location_id = '${COLOMBO}'`);
      await must(h, 'admin', release(s));
    });

    it('a held location does not hold the stock with no location', async () => {
      const s = await startCount(h, COLOMBO);
      await must(h, 'admin', setUnassigned('6'));
      await must(h, 'admin', move(null, null));
      await must(h, 'admin', release(s));
    });

    it('two counts cannot hold "no location" at once', async () => {
      const s = await startCount(h, null);
      await expect(startCount(h, null)).rejects.toThrow(/duplicate key|stocktake_holds_one_place_uq/);
      await must(h, 'admin', release(s));
    });

    it('after release, the stock with no location changes again', async () => {
      await must(h, 'admin', setUnassigned('7'));
    });
  });

  describe('G15: posting', () => {
    it('a stocktake under review cannot be posted: its differences are handed over first', async () => {
      const s = await startCount(h, COLOMBO);
      await must(h, 'admin', `${release(s)}; UPDATE stocktake_sessions SET state = 'in_review', finished_at = now() WHERE id = '${s}'`);
      await expect(must(h, 'admin', post(s))).rejects.toThrow(/COREGUARD G15: a stocktake that is in_review cannot become posted/);
    });

    it('posting records when, by whom and the operation key', async () => {
      const s = await handedOver(h, COLOMBO);
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET state = 'posted' WHERE id = '${s}'`)).rejects.toThrow(
        /COREGUARD G15: posting a stocktake records when, by whom and its operation key/,
      );
      await must(h, 'admin', post(s));
    });

    it('a posted stocktake is final', async () => {
      const s = await handedOver(h, null);
      await must(h, 'admin', post(s));
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET state = 'cancelled', cancelled_at = now(), cancel_reason = 'x' WHERE id = '${s}'`)).rejects.toThrow(
        /COREGUARD G15: a posted stocktake is final/,
      );
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET note = 'changed' WHERE id = '${s}'`)).rejects.toThrow(/COREGUARD G15: a posted stocktake is final/);
    });

    it('one operation key posts one stocktake', async () => {
      const a = await handedOver(h, COLOMBO);
      await must(h, 'admin', post(a, 'stocktake:same'));
      const b = await handedOver(h, COLOMBO);
      await expect(must(h, 'admin', post(b, 'stocktake:same'))).rejects.toThrow(/duplicate key|stocktake_sessions_posting_key_uq/);
    });

    it('the place of a stocktake is fixed, also when it is "no location"', async () => {
      const s = await startCount(h, null);
      await must(h, 'admin', release(s));
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET location_id = '${COLOMBO}' WHERE id = '${s}'`)).rejects.toThrow(
        /COREGUARD G15: the location, type, scope and cut-off/,
      );
    });

    it('posting links are written while awaiting posting and are never changed', async () => {
      const s = await handedOver(h, COLOMBO);
      const link = id();
      await must(h, 'admin', `INSERT INTO stocktake_postings(id,tenant_id,session_id,stock_doc_id,purpose) VALUES ('${link}','${T}','${s}','${DOC}','difference')`);
      await expect(must(h, 'admin', `UPDATE stocktake_postings SET purpose = 'write_down' WHERE id = '${link}'`)).rejects.toThrow(/COREGUARD G15/);
      await expect(must(h, 'admin', `DELETE FROM stocktake_postings WHERE id = '${link}'`)).rejects.toThrow(/COREGUARD G15/);
      const counting = await startCount(h, null);
      await expect(
        must(h, 'admin', `INSERT INTO stocktake_postings(tenant_id,session_id,stock_doc_id,purpose) VALUES ('${T}','${counting}','${DOC}','difference')`),
      ).rejects.toThrow(/COREGUARD G15: postings belong to a stocktake that is awaiting posting/);
      await must(h, 'admin', release(counting));
    });

    describe('write-downs', () => {
      let s: string;
      let line: string;
      beforeAll(async () => {
        s = await handedOver(h, COLOMBO);
        line = id();
        await must(h, 'admin', `INSERT INTO stocktake_lines(id,tenant_id,session_id,product_id) VALUES ('${line}','${T}','${s}','${P1}')`);
      });
      const wd = (cost: string, nrvUnit: string, nrv: string, amount: string) =>
        `INSERT INTO stocktake_write_downs(tenant_id,session_id,line_id,product_id,stock_doc_id,qty,cost_total,nrv_unit,nrv_total,amount)
         VALUES ('${T}','${s}','${line}','${P1}','${DOC}',5,${cost},${nrvUnit},${nrv},${amount}) RETURNING id`;

      it('the amount is cost less value, and value is not above cost or below zero', async () => {
        await expect(must(h, 'admin', wd('2500', '200', '1000', '1400'))).rejects.toThrow(/stocktake_write_downs_amount_ck/);
        await expect(must(h, 'admin', wd('2500', '600', '3000', '-500'))).rejects.toThrow(/stocktake_write_downs_value_ck/);
        await expect(must(h, 'admin', wd('2500', '-1', '-5', '2505'))).rejects.toThrow(/stocktake_write_downs_value_ck/);
        await must(h, 'admin', wd('2500', '200', '1000', '1500'));
      });

      it('a write-down is permanent', async () => {
        await expect(must(h, 'admin', `UPDATE stocktake_write_downs SET amount = 0 WHERE session_id = '${s}'`)).rejects.toThrow(/COREGUARD G15/);
        await expect(must(h, 'admin', `DELETE FROM stocktake_write_downs WHERE session_id = '${s}'`)).rejects.toThrow(/COREGUARD G15/);
      });
    });
  });

  describe('quarantine places', () => {
    it('one quarantine place per place, also for "no location"', async () => {
      await must(
        h,
        'admin',
        `INSERT INTO locations(tenant_id,name,location_type,quarantine_for_location_id) VALUES ('${T}','Colombo · Damaged','quarantine','${COLOMBO}'),
           ('${T}','Default · Damaged','quarantine',null)`,
      );
      await expect(
        must(h, 'admin', `INSERT INTO locations(tenant_id,name,location_type,quarantine_for_location_id) VALUES ('${T}','Colombo · Damaged 2','quarantine','${COLOMBO}')`),
      ).rejects.toThrow(/duplicate key|locations_quarantine_uq/);
      await expect(
        must(h, 'admin', `INSERT INTO locations(tenant_id,name,location_type) VALUES ('${T}','Default · Damaged 2','quarantine')`),
      ).rejects.toThrow(/duplicate key|locations_quarantine_uq/);
    });
  });
});
