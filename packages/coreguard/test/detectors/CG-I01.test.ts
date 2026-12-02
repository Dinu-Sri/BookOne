import { must } from '../clean-company';
import { detector } from '../detector';

detector('CG-I01', [
  {
    name: 'finds stock on hand without a movement',
    plant: (h, c) => must(h, 'app', `UPDATE inventory_stock_levels SET qty_on_hand = 7 WHERE tenant_id = '${c.tenant}' AND location_id = '${c.L1}'`),
    expect: (c) => [
      { subject: { productId: c.product, locationId: c.L1 }, difference: null, message: /on hand 7\.0000, movements add up to 6\.0000/ },
    ],
  },
  {
    name: 'finds movements without stock on hand',
    plant: (h, c) => must(h, 'app', `DELETE FROM inventory_stock_levels WHERE tenant_id = '${c.tenant}' AND location_id = '${c.L2}'`),
    expect: (c) => [{ subject: { productId: c.product, locationId: c.L2 }, difference: null }],
  },
]);
