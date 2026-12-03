import { randomUUID } from 'node:crypto';
import { must, postingSql, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

let advance = '';

/** An advance of 300.00, 100.00 of it applied. */
async function plant(h: Harness, c: Company, applied: number, allocated: number) {
  advance = randomUUID();
  const p = postingSql(c, '2026-03-01', [['1100', 'debit', '300'], ['2400', 'credit', '300']]);
  const use = postingSql(c, '2026-03-02', [['2400', 'debit', '100'], ['1300', 'credit', '100']]);
  await must(h, 'app', `BEGIN; ${p.sql} ${use.sql} COMMIT;`);
  await must(h, 'admin', `INSERT INTO party_advances(id,tenant_id,party_id,kind,issued_amount,applied_amount,source_transaction_id)
      VALUES ('${advance}','${c.tenant}','${c.customer}','customer',300,${applied},'${p.posting.tx}');
    INSERT INTO party_advance_allocations(tenant_id,advance_id,kind,amount,transaction_id) VALUES ('${c.tenant}','${advance}','apply',${allocated},'${use.posting.tx}')`);
}

detector('CG-A06', [
  { name: 'accepts an advance that adds up', plant: (h, c) => plant(h, c, 100, 100), expect: () => [] },
  {
    name: 'finds an applied amount that its own steps do not explain',
    plant: (h, c) => plant(h, c, 100, 90),
    expect: () => [{ subject: { kind: 'steps_differ', id: advance }, difference: '1000' }],
  },
  {
    name: 'finds open advances that are not the advance account',
    plant: (h, c) => plant(h, c, 120, 120),
    expect: () => [{ subject: { kind: 'control_differs', id: 'customer_advance' }, difference: '2000' }],
  },
]);
