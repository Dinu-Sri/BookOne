import { randomUUID } from 'node:crypto';
import { assetBook } from '../asset-fixture';
import { corrupt } from '../clean-company';
import { detector } from '../detector';

/** CG-F08: an asset's place and custodian are this company's, its area is in its location, and its brand is its location's (design sections 3 and 10). */
detector('CG-F08', [
  {
    name: "finds a location whose brand changed under its assets, an area moved to another location, and another company's custodian",
    plant: async (h, c) => {
      const b = assetBook(c);
      const other = randomUUID();
      const outsider = randomUUID();
      const p = b.place;
      const atDepot = b.asset({ tag: 'AST-000001', cost: 1000, tx: null, brand: p.brandA, location: p.locA });
      const inBay = b.asset({ tag: 'AST-000002', cost: 1000, tx: null, brand: p.brandA, location: p.locA, area: p.area });
      const lent = b.asset({ tag: 'AST-000003', cost: 1000, tx: null, staff: p.staff });
      await corrupt(
        h,
        `${b.setup} ${b.places} ${atDepot.sql} ${inBay.sql} ${lent.sql}
         INSERT INTO tenants(id,name) VALUES ('${other}','Someone else');
         INSERT INTO parties(id,tenant_id,name) VALUES ('${outsider}','${other}','Not ours');
         INSERT INTO asset_areas(id,tenant_id,location_id,name) VALUES ('${randomUUID()}','${c.tenant}','${p.locB}','Room 2');
         UPDATE asset_areas SET location_id = '${p.locB}' WHERE id = '${p.area}';
         UPDATE locations SET brand_id = '${p.brandB}' WHERE id = '${p.locA}';
         UPDATE assets SET custodian_party_id = '${outsider}' WHERE id = '${lent.id}';`,
      );
    },
    expect: () => [
      { subject: { rule: 'brand_disagrees', asset: 'AST-000001' }, difference: null, severity: 'critical' },
      { subject: { rule: 'brand_disagrees', asset: 'AST-000002' }, difference: null, severity: 'critical' },
      { subject: { rule: 'area_elsewhere', asset: 'AST-000002' }, difference: null, severity: 'critical' },
      { subject: { rule: 'other_company', asset: 'AST-000003' }, difference: null, severity: 'critical' },
    ],
  },
  {
    name: 'accepts a location without a brand, a department as custodian and an asset with no place yet',
    plant: async (h, c) => {
      const b = assetBook(c);
      const p = b.place;
      const free = b.asset({ tag: 'AST-000001', cost: 1000, tx: null, brand: p.brandB, location: p.locFree });
      const plain = b.asset({ tag: 'AST-000002', cost: 1000, tx: null });
      await corrupt(h, `${b.setup} ${b.places} ${free.sql} ${plain.sql} UPDATE assets SET custodian_department_id = '${p.dept}' WHERE id = '${plain.id}';`);
    },
    expect: () => [],
  },
]);
