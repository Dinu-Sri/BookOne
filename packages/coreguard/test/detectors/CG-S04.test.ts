import { randomUUID } from 'node:crypto';
import { must } from '../clean-company';
import { detector } from '../detector';

const run = randomUUID();

detector('CG-S04', [
  {
    name: 'accepts a run that equals its journal, then finds one that does not',
    plant: (h, c) =>
      must(h, 'admin', `INSERT INTO opening_balance_runs(id,tenant_id,debit_total,credit_total,source_transaction_id) VALUES
          ('${randomUUID()}','${c.tenant}',5000,5000,'${c.capital.tx}'), ('${run}','${c.tenant}',4999,5000,'${c.capital.tx}')`),
    expect: () => [{ subject: { runId: run }, difference: '-100' }],
  },
]);
