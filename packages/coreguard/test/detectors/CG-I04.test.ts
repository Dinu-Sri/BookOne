import { must } from '../clean-company';
import { detector } from '../detector';

const negative = (tenant: string, policy: string) =>
  `UPDATE inventory_settings SET negative_stock_policy = '${policy}' WHERE tenant_id = '${tenant}';
   UPDATE inventory_stock_levels SET qty_on_hand = -2 WHERE tenant_id = '${tenant}' AND qty_on_hand = 3`;

detector('CG-I04', [
  {
    name: 'negative stock is a warning where the company allows it',
    plant: (h, c) => must(h, 'admin', negative(c.tenant, 'allow')),
    expect: (c) => [{ subject: { kind: 'negative_stock', productId: c.product, locationId: c.L2 }, difference: null, severity: 'warning' }],
  },
  {
    name: 'negative stock is high where the company blocks it',
    plant: (h, c) => must(h, 'admin', negative(c.tenant, 'block')),
    expect: (c) => [{ subject: { kind: 'negative_stock', productId: c.product, locationId: c.L2 }, difference: null, severity: 'high' }],
  },
  {
    name: 'finds a physical sale without a cost',
    plant: (h, c) => must(h, 'admin', `SET session_replication_role = replica; UPDATE inventory_movements SET unit_cost = 0 WHERE tenant_id = '${c.tenant}' AND movement_type = 'sale'`),
    expect: (c) => [{ subject: { kind: 'sale_without_cost', productId: c.product, locationId: '' }, difference: null, severity: 'warning' }],
  },
]);
