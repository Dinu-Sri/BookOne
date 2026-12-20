import { randomUUID } from 'node:crypto';
import { must, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** CG-C03: a website refund for a posted order is booked as a credit note (v2.80.5, Commerce API intake fixes). */

type Plant = {
  /** The order is posted (has the clean company's invoice). Default true. */
  posted?: boolean;
  /** The invoice is voided. */
  voided?: boolean;
  /** A refund row: 'booked' (has a credit note), 'missing' (none), or no row. */
  refund?: 'booked' | 'missing';
  /** A refund event and its status ('waiting', 'applied', 'superseded'). */
  event?: string;
  /** Rows were written this long ago (default 2 hours). */
  age?: string;
};

async function plant(h: Harness, c: Company, p: Plant = {}) {
  const conn = randomUUID();
  const order = randomUUID();
  const at = `now() - interval '${p.age ?? '2 hours'}'`;
  const doc = p.posted === false ? 'NULL' : `'${c.docs.invoice}'`;
  await must(
    h,
    'app',
    `BEGIN; SET LOCAL app.current_tenant_id = '${c.tenant}';
     INSERT INTO commerce_connections(id,tenant_id,name,kind) VALUES ('${conn}','${c.tenant}','Areloo','custom');
     INSERT INTO commerce_orders(id,tenant_id,connection_id,external_id,status,total,document_id,document_number)
       VALUES ('${order}','${c.tenant}','${conn}','ARL-1',${p.posted === false ? "'needs_review'" : "'posted'"},'29900.00',${doc},${p.posted === false ? 'NULL' : "'INV-1'"});
     ${
       p.refund
         ? `INSERT INTO commerce_refunds(tenant_id,connection_id,order_id,external_refund_id,amount,document_id,created_at)
              VALUES ('${c.tenant}','${conn}','${order}','RF-1','29900.00',${p.refund === 'booked' ? `'${c.docs.creditNote}'` : 'NULL'},${at});`
         : ''
     }
     ${
       p.event
         ? `INSERT INTO commerce_order_events(tenant_id,connection_id,order_id,external_event_id,kind,status,effective_at,amount,payload_json,created_at)
              VALUES ('${c.tenant}','${conn}','${order}','EV-1','refunded','${p.event}',${at},'29900.00','{}'::jsonb,${at});`
         : ''
     }
     COMMIT;`,
  );
  if (p.voided) await must(h, 'admin', `UPDATE business_documents SET voided_at = now() WHERE id = '${c.docs.invoice}'`);
}

const at = (refund: string, problem: string) => ({ subject: { order: 'ARL-1', refund, problem }, difference: '2990000' });

detector('CG-C03', [
  {
    name: 'accepts a refund booked as a credit note',
    plant: (h, c) => plant(h, c, { refund: 'booked', event: 'applied' }),
    expect: () => [],
  },
  {
    name: 'finds a refund of a posted order with no credit note',
    plant: (h, c) => plant(h, c, { refund: 'missing', event: 'applied' }),
    expect: () => [at('RF-1', 'not_booked')],
  },
  {
    name: 'finds a refund still waiting on a posted order',
    plant: (h, c) => plant(h, c, { event: 'waiting' }),
    expect: () => [at('EV-1', 'waiting')],
  },
  {
    name: 'leaves a refund waiting on an order that is not posted',
    plant: (h, c) => plant(h, c, { posted: false, event: 'waiting', refund: 'missing' }),
    expect: () => [],
  },
  {
    name: 'leaves a refund dropped with its cancelled order',
    plant: (h, c) => plant(h, c, { event: 'superseded' }),
    expect: () => [],
  },
  {
    name: 'gives a refund being booked an hour',
    plant: (h, c) => plant(h, c, { refund: 'missing', event: 'waiting', age: '5 minutes' }),
    expect: () => [],
  },
  {
    name: 'leaves an order whose invoice was voided',
    plant: (h, c) => plant(h, c, { refund: 'missing', voided: true }),
    expect: () => [],
  },
]);
