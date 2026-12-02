import { randomUUID } from 'node:crypto';
import { must } from '../clean-company';
import { detector } from '../detector';

const [doc, line] = [randomUUID(), randomUUID()];

detector('CG-I06', [
  {
    name: 'finds a document line that moved stock twice while the database index was missing',
    plant: async (h, c) => {
      await must(h, 'admin', 'DROP INDEX cg_movement_once');
      const row = `('${c.tenant}','sale','${c.product}',-1,'${c.L1}','2026-03-01','business_document','${doc}','${line}')`;
      await must(h, 'app', `INSERT INTO inventory_movements(tenant_id,movement_type,product_id,quantity,from_location_id,movement_date,reference_type,reference_id,source_line_id)
        VALUES ${row},${row}`);
    },
    expect: () => [{ subject: { referenceType: 'business_document', referenceId: doc, lineId: line, movementType: 'sale', movements: '2' }, difference: null }],
  },
]);
