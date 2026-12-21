import { must } from '../clean-company';
import { detector } from '../detector';

detector('CG-I09', [
  {
    name: 'finds stock valued at last cost',
    plant: async (h, c) => {
      await must(h, 'app', `UPDATE inventory_settings SET costing_method = 'last' WHERE tenant_id = '${c.tenant}'`);
    },
    expect: () => [{ subject: { method: 'last' }, difference: null, severity: 'warning', message: /LKAS 2/ }],
  },
  {
    name: 'a company with no inventory settings is on last cost',
    plant: async (h, c) => {
      await must(h, 'app', `DELETE FROM inventory_settings WHERE tenant_id = '${c.tenant}'`);
    },
    expect: () => [{ subject: { method: 'last' }, difference: null }],
  },
  {
    name: 'accepts weighted average',
    plant: async (h, c) => {
      await must(h, 'app', `UPDATE inventory_settings SET costing_method = 'average' WHERE tenant_id = '${c.tenant}'`);
    },
    expect: () => [],
  },
  {
    name: 'accepts last cost when the company holds no stock',
    plant: async (h, c) => {
      await must(h, 'app', `UPDATE inventory_settings SET costing_method = 'last' WHERE tenant_id = '${c.tenant}';
        UPDATE inventory_stock_levels SET qty_on_hand = 0 WHERE tenant_id = '${c.tenant}'`);
    },
    expect: () => [],
  },
]);
