import { must } from '../clean-company';
import { detector } from '../detector';

detector('CG-I02', [
  {
    name: 'finds lots that do not match stock on hand',
    plant: (h, c) => must(h, 'app', `UPDATE inventory_cost_layers SET qty_remaining = 5 WHERE id = '${c.lot1}'`),
    expect: (c) => [{ subject: { kind: 'on_hand_vs_lots', productId: c.product, locationId: c.L1 }, difference: null }],
  },
  {
    name: 'finds a lot with more remaining than it received',
    plant: (h, c) => must(h, 'app', `UPDATE inventory_cost_layers SET qty_received = 2 WHERE id = '${c.lot2}'`),
    expect: (c) => [{ subject: { kind: 'impossible_lot', productId: c.product, locationId: c.L2, layerId: c.lot2 }, difference: null }],
  },
  {
    name: 'finds a lot with less than zero remaining',
    plant: (h, c) =>
      must(
        h,
        'app',
        `UPDATE inventory_cost_layers SET qty_remaining = -1 WHERE id = '${c.lot2}';
         INSERT INTO inventory_cost_layers(tenant_id,product_id,location_id,qty_received,qty_remaining,received_on)
           VALUES ('${c.tenant}','${c.product}','${c.L2}',4,4,'2026-02-16')`,
      ),
    expect: (c) => [{ subject: { kind: 'impossible_lot', productId: c.product, locationId: c.L2, layerId: c.lot2 }, difference: null }],
  },
  {
    name: 'finds stock on hand with no lots at all',
    plant: (h, c) => must(h, 'app', `DELETE FROM inventory_cost_layers WHERE tenant_id = '${c.tenant}'`),
    expect: (c) =>
      [c.L1, c.L2].map((locationId) => ({ subject: { kind: 'on_hand_vs_lots', productId: c.product, locationId }, difference: null })),
  },
]);
