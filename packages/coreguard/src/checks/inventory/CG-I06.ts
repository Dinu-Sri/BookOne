import { defineCheck, s } from '../define';

export const CG_I06 = defineCheck({
  id: 'CG-I06',
  revision: 1,
  title: 'One document line moved stock more than once',
  explain: 'The same line of a document has two or more stock movements of the same kind, so the quantity was counted twice.',
  remediation: 'Open the document and the stock movements of its product; correct the quantity with a stock adjustment.',
  area: 'inventory',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT m.reference_type, m.reference_id, m.source_line_id, m.movement_type, count(*) AS movements
  FROM inventory_movements m
 WHERE m.tenant_id = $1 AND m.reference_id IS NOT NULL AND m.source_line_id IS NOT NULL
 GROUP BY m.reference_type, m.reference_id, m.source_line_id, m.movement_type
HAVING count(*) > 1`,
  subjectKey: (row) => `${s(row.reference_id)}|${s(row.source_line_id)}|${s(row.movement_type)}`,
  toFinding: (row) => ({
    subject: {
      referenceType: s(row.reference_type), referenceId: s(row.reference_id), lineId: s(row.source_line_id),
      movementType: s(row.movement_type), movements: s(row.movements),
    },
    message: `A line of ${s(row.reference_type).replace(/_/g, ' ')} ${s(row.reference_id)} has ${s(row.movements)} movements of type ${s(row.movement_type)}.`,
  }),
});
