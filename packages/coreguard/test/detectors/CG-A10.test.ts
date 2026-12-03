import { allocationSql } from '../allocation-sql';
import { must } from '../clean-company';
import { detector } from '../detector';

detector('CG-A10', [
  {
    name: 'finds one operation that allocated twice while the database index was missing',
    plant: async (h, c) => {
      await must(h, 'admin', 'DROP INDEX cg_allocation_once');
      await must(h, 'app', allocationSql(c, { payment: c.receipt.tx, invoice: c.invoice.tx, amount: 400, key: 'clean-allocation-0001' }));
    },
    expect: (c) => [{ subject: { operationKey: 'clean-allocation-0001', payment: c.receipt.tx, invoice: c.invoice.tx, rows: '2' }, difference: null }],
  },
]);
