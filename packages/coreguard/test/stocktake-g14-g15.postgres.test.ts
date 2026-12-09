/**
 * Guards G14 and G15 (migration 075): inventory stocktake, Release A (docs/STOCKTAKE_DESIGN.md).
 * G14: stock at a location under a count hold cannot change, whoever writes it.
 * G15: stocktake sessions move only along the agreed states; baselines and count attempts are never rewritten.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { corrupt, must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/075_stocktakes.sql');
const T = 'd0000000-0000-0000-0000-000000000001';
const U = 'd0000000-0000-0000-0000-000000000002';
const COLOMBO = 'd0000000-0000-0000-0000-000000000003';
const KANDY = 'd0000000-0000-0000-0000-000000000004';
const P1 = 'd0000000-0000-0000-0000-000000000005';
const P2 = 'd0000000-0000-0000-0000-000000000006';

let n = 0;
const id = (prefix: string) => {
  n += 1;
  return `${prefix}-0000-0000-0000-${String(n).padStart(12, '0')}`;
};

/** A counting session holding a location; returns the session id. */
async function startCount(h: Harness, locationId: string): Promise<string> {
  const s = id('d1000000');
  await must(
    h,
    'admin',
    `INSERT INTO stocktake_sessions(id,tenant_id,reference,count_type,state,location_id,accounting_date,costing_method,started_by)
       VALUES ('${s}','${T}','STK-${n}','full','counting','${locationId}','2026-12-09','fifo','${U}');
     INSERT INTO stocktake_holds(tenant_id,session_id,location_id) VALUES ('${T}','${s}','${locationId}');`,
  );
  return s;
}
const release = (s: string) => `UPDATE stocktake_holds SET released_at = now(), release_reason = 'counted' WHERE session_id = '${s}' AND released_at IS NULL`;
const move = (from: string | null, to: string | null, qty = '1') =>
  `INSERT INTO inventory_movements(tenant_id,user_id,movement_type,product_id,quantity,from_location_id,to_location_id,movement_date)
   VALUES ('${T}','${U}','sale','${P1}',${qty},${from ? `'${from}'` : 'null'},${to ? `'${to}'` : 'null'},'2026-12-09')`;
const setQty = (loc: string, qty: string) =>
  `UPDATE inventory_stock_levels SET qty_on_hand = ${qty} WHERE tenant_id = '${T}' AND product_id = '${P1}' AND location_id = '${loc}'`;

describe.skipIf(!runPostgres)('G14 count hold and G15 stocktake records', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('stocktake075'); // runs 075 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Gampaha Hardware');
       INSERT INTO locations(id,tenant_id,name) VALUES ('${COLOMBO}','${T}','Colombo'),('${KANDY}','${T}','Kandy');
       INSERT INTO inventory_products(id,tenant_id,sku,name) VALUES ('${P1}','${T}','HW-001','Hammer'),('${P2}','${T}','HW-002','Saw');
       INSERT INTO inventory_stock_levels(tenant_id,product_id,location_id,qty_on_hand) VALUES
         ('${T}','${P1}','${COLOMBO}',100),('${T}','${P1}','${KANDY}',40),('${T}','${P2}',null,5);`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  describe('G14 stock at a held location does not change', () => {
    it('before a hold, stock and movements change normally', async () => {
      await must(h, 'admin', setQty(COLOMBO, '99'));
      await must(h, 'admin', move(COLOMBO, null));
    });

    it('while a count holds Colombo, on hand there is refused (sale, receipt, adjustment alike)', async () => {
      const s = await startCount(h, COLOMBO);
      await expect(must(h, 'admin', setQty(COLOMBO, '98'))).rejects.toThrow(/COREGUARD G14/);
      await expect(
        must(h, 'admin', `INSERT INTO inventory_stock_levels(tenant_id,product_id,location_id,qty_on_hand) VALUES ('${T}','${P2}','${COLOMBO}',3)`),
      ).rejects.toThrow(/COREGUARD G14/);
      await must(h, 'admin', release(s));
    });

    it('a movement from or to a held location is refused, so a transfer is held at both ends', async () => {
      const s = await startCount(h, KANDY);
      await expect(must(h, 'admin', move(KANDY, null))).rejects.toThrow(/COREGUARD G14/);
      await expect(must(h, 'admin', move(COLOMBO, KANDY))).rejects.toThrow(/COREGUARD G14/);
      await expect(must(h, 'admin', move(KANDY, COLOMBO))).rejects.toThrow(/COREGUARD G14/);
      await must(h, 'admin', release(s));
    });

    it('other locations and unassigned stock keep working while one is held', async () => {
      const s = await startCount(h, KANDY);
      await must(h, 'admin', setQty(COLOMBO, '97'));
      await must(h, 'admin', move(COLOMBO, null));
      await must(h, 'admin', `UPDATE inventory_stock_levels SET qty_on_hand = 4 WHERE product_id = '${P2}' AND location_id IS NULL`);
      await must(h, 'admin', release(s));
    });

    it('moving a stock row onto a held location is refused', async () => {
      const s = await startCount(h, KANDY);
      await expect(
        must(h, 'admin', `UPDATE inventory_stock_levels SET location_id = '${KANDY}' WHERE product_id = '${P2}' AND location_id IS NULL`),
      ).rejects.toThrow(/COREGUARD G14/);
      await must(h, 'admin', release(s));
    });

    it('a touch that leaves the quantity alone is allowed under a hold', async () => {
      const s = await startCount(h, COLOMBO);
      await must(h, 'admin', `UPDATE inventory_stock_levels SET qty_on_hand = qty_on_hand WHERE location_id = '${COLOMBO}'`);
      await must(h, 'admin', release(s));
    });

    it('after the hold is released, stock changes again', async () => {
      await must(h, 'admin', setQty(COLOMBO, '96'));
      await must(h, 'admin', move(KANDY, COLOMBO));
    });

    it('two counts cannot hold one location at the same time', async () => {
      const s = await startCount(h, COLOMBO);
      await expect(startCount(h, COLOMBO)).rejects.toThrow(/stocktake_holds_one_open_uq|duplicate key/);
      await must(h, 'admin', release(s));
    });

    it('the company login starts a count with take_stock_hold, and sees only its own company', async () => {
      const s = id('d1000000');
      await must(
        h,
        'app',
        `SELECT set_config('app.current_tenant_id', '${T}', false);
         INSERT INTO stocktake_sessions(id,tenant_id,reference,count_type,state,location_id,accounting_date,costing_method,started_by)
           VALUES ('${s}','${T}','STK-APP','spot','counting','${KANDY}','2026-12-09','fifo','${U}');
         SELECT coreguard.take_stock_hold('${T}','${s}','${KANDY}');`,
      );
      await expect(must(h, 'admin', move(KANDY, null))).rejects.toThrow(/COREGUARD G14: this location is being counted \(STK-APP\)/);
      const other = await h.exec('app', `SELECT set_config('app.current_tenant_id', 'd0000000-0000-0000-0000-0000000000ff', false); INSERT INTO stocktake_holds(tenant_id,session_id,location_id) VALUES ('${T}','${s}','${COLOMBO}')`);
      expect(other).toMatch(/row-level security/);
      await must(h, 'admin', release(s));
    });

    it('maintenance mode is the only way past a hold', async () => {
      const s = await startCount(h, COLOMBO);
      await corrupt(h, `${setQty(COLOMBO, '95')};`);
      await must(h, 'admin', release(s));
    });
  });

  describe('G15 stocktake records', () => {
    let session: string;
    let line: string;

    beforeAll(async () => {
      session = await startCount(h, COLOMBO);
      line = id('d2000000');
      await must(
        h,
        'admin',
        `INSERT INTO stocktake_lines(id,tenant_id,session_id,product_id,source) VALUES ('${line}','${T}','${session}','${P1}','expected');
         INSERT INTO stocktake_baselines(tenant_id,line_id,revision,expected_qty,cost_basis) VALUES ('${T}','${line}',1,95,'fifo_layers');
         INSERT INTO stocktake_count_attempts(tenant_id,line_id,baseline_revision,counted_by,qty_good,qty_damaged,blind,client_op_id)
           VALUES ('${T}','${line}',1,'${U}',90,2,true,'op-1');`,
      );
    });

    it('a new session starts counting', async () => {
      await expect(
        must(
          h,
          'admin',
          `INSERT INTO stocktake_sessions(tenant_id,reference,count_type,state,location_id,accounting_date,costing_method)
           VALUES ('${T}','STK-BAD','spot','closed','${KANDY}','2026-12-09','fifo')`,
        ),
      ).rejects.toThrow(/COREGUARD G15/);
    });

    it('a count attempt is never changed or deleted', async () => {
      await expect(must(h, 'admin', `UPDATE stocktake_count_attempts SET qty_good = 95 WHERE line_id = '${line}'`)).rejects.toThrow(/COREGUARD G15/);
      await expect(must(h, 'admin', `DELETE FROM stocktake_count_attempts WHERE line_id = '${line}'`)).rejects.toThrow(/COREGUARD G15/);
    });

    it('a baseline is never changed or deleted', async () => {
      await expect(must(h, 'admin', `UPDATE stocktake_baselines SET expected_qty = 90 WHERE line_id = '${line}'`)).rejects.toThrow(/COREGUARD G15/);
      await expect(must(h, 'admin', `DELETE FROM stocktake_baselines WHERE line_id = '${line}'`)).rejects.toThrow(/COREGUARD G15/);
    });

    it('a count attempt is for the line’s current baseline, and quantities are not negative', async () => {
      await expect(
        must(
          h,
          'admin',
          `INSERT INTO stocktake_count_attempts(tenant_id,line_id,baseline_revision,counted_by,qty_good,qty_damaged,blind,client_op_id)
           VALUES ('${T}','${line}',2,'${U}',1,0,true,'op-2')`,
        ),
      ).rejects.toThrow(/COREGUARD G15/);
      await expect(
        must(
          h,
          'admin',
          `INSERT INTO stocktake_count_attempts(tenant_id,line_id,baseline_revision,counted_by,qty_good,qty_damaged,blind,client_op_id)
           VALUES ('${T}','${line}',1,'${U}',-1,0,true,'op-3')`,
        ),
      ).rejects.toThrow(/stocktake_attempts_qty_ck|violates check/);
    });

    it('the same save sent twice is one attempt', async () => {
      await expect(
        must(
          h,
          'admin',
          `INSERT INTO stocktake_count_attempts(tenant_id,line_id,baseline_revision,counted_by,qty_good,qty_damaged,blind,client_op_id)
           VALUES ('${T}','${line}',1,'${U}',90,2,true,'op-1')`,
        ),
      ).rejects.toThrow(/duplicate key/);
    });

    it('no count is entered after counting finished', async () => {
      await must(h, 'admin', `${release(session)}; UPDATE stocktake_sessions SET state = 'in_review', finished_at = now() WHERE id = '${session}'`);
      await expect(
        must(
          h,
          'admin',
          `INSERT INTO stocktake_count_attempts(tenant_id,line_id,baseline_revision,counted_by,qty_good,qty_damaged,blind,client_op_id)
           VALUES ('${T}','${line}',1,'${U}',91,0,true,'op-4')`,
        ),
      ).rejects.toThrow(/COREGUARD G15/);
    });

    it('states move only along the agreed paths', async () => {
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET state = 'applied' WHERE id = '${session}'`)).rejects.toThrow(/COREGUARD G15/);
      // recount: back to counting is allowed from review
      await must(h, 'admin', `UPDATE stocktake_sessions SET state = 'counting' WHERE id = '${session}'`);
      await must(h, 'admin', `UPDATE stocktake_sessions SET state = 'in_review' WHERE id = '${session}'`);
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET state = 'closed' WHERE id = '${session}'`)).rejects.toThrow(
        /COREGUARD G15/,
      );
      await must(h, 'admin', `UPDATE stocktake_sessions SET state = 'closed', closed_at = now(), closed_by = '${U}' WHERE id = '${session}'`);
    });

    it('a closed or cancelled session is final, and a session is never deleted', async () => {
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET state = 'counting' WHERE id = '${session}'`)).rejects.toThrow(/COREGUARD G15/);
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET note = 'x' WHERE id = '${session}'`)).rejects.toThrow(/COREGUARD G15/);
      await expect(must(h, 'admin', `DELETE FROM stocktake_sessions WHERE id = '${session}'`)).rejects.toThrow(/COREGUARD G15/);
      const other = await startCount(h, KANDY);
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET state = 'cancelled' WHERE id = '${other}'`)).rejects.toThrow(/COREGUARD G15/);
      await must(
        h,
        'admin',
        `${release(other)}; UPDATE stocktake_sessions SET state = 'cancelled', cancelled_at = now(), cancel_reason = 'Wrong location' WHERE id = '${other}'`,
      );
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET state = 'counting' WHERE id = '${other}'`)).rejects.toThrow(/COREGUARD G15/);
    });

    it('a session cannot leave counting while it still holds its location', async () => {
      const s = await startCount(h, KANDY);
      await expect(must(h, 'admin', `UPDATE stocktake_sessions SET state = 'in_review', finished_at = now() WHERE id = '${s}'`)).rejects.toThrow(
        /COREGUARD G15/,
      );
      await must(h, 'admin', `${release(s)}; UPDATE stocktake_sessions SET state = 'in_review', finished_at = now() WHERE id = '${s}'`);
    });

    it('the audit trail is append-only', async () => {
      await must(h, 'admin', `INSERT INTO stocktake_events(tenant_id,session_id,actor,action) VALUES ('${T}','${session}','${U}','closed')`);
      await expect(must(h, 'admin', `UPDATE stocktake_events SET action = 'x' WHERE session_id = '${session}'`)).rejects.toThrow(/COREGUARD G15/);
      await expect(must(h, 'admin', `DELETE FROM stocktake_events WHERE session_id = '${session}'`)).rejects.toThrow(/COREGUARD G15/);
    });
  });
});
