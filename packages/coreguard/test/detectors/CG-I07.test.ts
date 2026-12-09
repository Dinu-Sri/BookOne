import { randomUUID } from 'node:crypto';
import { corrupt, must } from '../clean-company';
import { detector } from '../detector';

const [session, oldSession, noPlace] = [randomUUID(), randomUUID(), randomUUID()];

/** A stocktake of L1 whose hold covered [from, to]; the hold is already released, so G14 lets the plant through. */
const heldWindow = (c: { tenant: string; L1: string; user: string }, id: string, ref: string, from: string, to: string) =>
  `INSERT INTO locations(id,tenant_id,name) SELECT '${c.L1}','${c.tenant}','Main store' WHERE NOT EXISTS (SELECT 1 FROM locations WHERE id = '${c.L1}');
   INSERT INTO stocktake_sessions(id,tenant_id,reference,count_type,state,location_id,accounting_date,costing_method)
     VALUES ('${id}','${c.tenant}','${ref}','full','counting','${c.L1}','2026-12-09','fifo');
   INSERT INTO stocktake_holds(tenant_id,session_id,location_id,acquired_at,released_at,release_reason)
     VALUES ('${c.tenant}','${id}','${c.L1}','${from}','${to}','counted');`;

detector('CG-I07', [
  {
    name: 'a hold that ended before the stock moved is not a finding',
    plant: async (h, c) => {
      await must(h, 'admin', heldWindow(c, oldSession, 'STK-OLD', '2025-01-01T08:00:00Z', '2025-01-01T09:00:00Z'));
    },
    expect: () => [],
  },
  {
    name: 'finds stock that moved at a location while a count held it',
    plant: async (h, c) => {
      await must(h, 'admin', heldWindow(c, session, 'STK-0001', '2026-06-01T09:00:00Z', '2026-06-01T11:00:00Z'));
      // Written in maintenance, as a bypass of G14 would be.
      await corrupt(
        h,
        `INSERT INTO inventory_movements(tenant_id,movement_type,product_id,quantity,from_location_id,movement_date,created_at)
         VALUES ('${c.tenant}','sale','${c.product}',-1,'${c.L1}','2026-03-02','2026-06-01T10:00:00Z');`,
      );
    },
    expect: (c) => [
      {
        subject: { reference: 'STK-0001', locationId: c.L1, productId: c.product, movementType: 'sale', movements: '1' },
        difference: null,
      },
    ],
  },
  {
    name: 'finds stock with no location that moved while a count of it held it (Release B); located moves are not findings',
    plant: async (h, c) => {
      await must(
        h,
        'admin',
        `INSERT INTO locations(id,tenant_id,name) SELECT '${c.L1}','${c.tenant}','Main store' WHERE NOT EXISTS (SELECT 1 FROM locations WHERE id = '${c.L1}');
         INSERT INTO stocktake_sessions(id,tenant_id,reference,count_type,state,location_id,accounting_date,costing_method)
           VALUES ('${noPlace}','${c.tenant}','STK-0002','full','counting',NULL,'2026-12-09','fifo');
         INSERT INTO stocktake_holds(tenant_id,session_id,location_id,acquired_at,released_at,release_reason)
           VALUES ('${c.tenant}','${noPlace}',NULL,'2026-07-01T09:00:00Z','2026-07-01T11:00:00Z','counted');`,
      );
      await corrupt(
        h,
        `INSERT INTO inventory_movements(tenant_id,movement_type,product_id,quantity,movement_date,created_at)
         VALUES ('${c.tenant}','adjustment','${c.product}',-2,'2026-07-01','2026-07-01T10:00:00Z');
         INSERT INTO inventory_movements(tenant_id,movement_type,product_id,quantity,to_location_id,movement_date,created_at)
         VALUES ('${c.tenant}','purchase','${c.product}',3,'${c.L1}','2026-07-01','2026-07-01T10:00:00Z');
         INSERT INTO inventory_movements(tenant_id,movement_type,product_id,quantity,from_location_id,movement_date,created_at)
         VALUES ('${c.tenant}','sale','${c.product}',-1,'${c.L1}','2026-07-01','2026-07-01T10:00:00Z');`,
      );
    },
    expect: (c) => [
      {
        subject: { reference: 'STK-0002', locationId: null, productId: c.product, movementType: 'adjustment', movements: '1' },
        difference: null,
      },
    ],
  },
]);
