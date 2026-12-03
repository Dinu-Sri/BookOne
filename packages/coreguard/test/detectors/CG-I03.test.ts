import { corrupt, must, postingSql } from '../clean-company';
import { detector } from '../detector';

detector('CG-I03', [
  {
    name: 'FIFO: finds an inventory account that is not the value of the lots',
    plant: (h, c) => must(h, 'app', `BEGIN; ${postingSql(c, '2026-03-01', [['5100', 'debit', '25'], ['3000', 'credit', '25']]).sql} COMMIT;`),
    expect: () => [{ subject: { method: 'fifo' }, difference: '2500', severity: 'high' }],
  },
  {
    name: 'average and last cost: a difference is a warning, because the cost has only two decimals',
    plant: async (h, c) => {
      await must(h, 'admin', `UPDATE inventory_settings SET costing_method = 'average' WHERE tenant_id = '${c.tenant}'; UPDATE inventory_products SET unit_cost = 60 WHERE tenant_id = '${c.tenant}'`);
    },
    expect: () => [{ subject: { method: 'average' }, difference: '-9000', severity: 'warning' }],
  },
  {
    name: 'allows the rounding of a lot cost (100.00 for 3 pieces is 33.33 each)',
    plant: (h, c) =>
      corrupt(h, `INSERT INTO inventory_cost_layers(tenant_id,product_id,location_id,qty_received,qty_remaining,unit_cost,received_on) VALUES ('${c.tenant}','${c.product}','${c.L1}',3,3,33.33,'2026-03-01');
        ${postingSql(c, '2026-03-01', [['5100', 'debit', '100'], ['2100', 'credit', '100']]).sql}`),
    expect: () => [],
  },
]);
