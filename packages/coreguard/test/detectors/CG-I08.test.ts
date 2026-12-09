import { randomUUID } from 'node:crypto';
import { corrupt } from '../clean-company';
import { detector } from '../detector';

/**
 * A posted stocktake (docs/STOCKTAKE_DESIGN.md 11.2): expected 100, counted 92 good and 5 damaged → the difference
 * document moves -3 at the counted place, the damaged move 5 into quarantine, and the write-down cost is the cost of the
 * lots it issued (5 at 500.00 = 2,500.00).
 */
type Plant = { difference: string; damaged: string; writeDownCost: string; lotsIssued: string };
const posted = (c: { tenant: string; L1: string; user: string; product: string }, p: Plant) => {
  const [s, line, adj, trf, wdn, layer] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  return `SELECT set_config('app.current_tenant_id', '${c.tenant}', true);
    INSERT INTO locations(id,tenant_id,name) SELECT '${c.L1}','${c.tenant}','Main store' WHERE NOT EXISTS (SELECT 1 FROM locations WHERE id = '${c.L1}');
    INSERT INTO stocktake_sessions(id,tenant_id,reference,count_type,state,location_id,accounting_date,costing_method,posted_at,posted_by,posting_operation_key)
      VALUES ('${s}','${c.tenant}','STK-0001','full','posted','${c.L1}','2026-06-30','fifo',now(),'${c.user}','stocktake:${s}:v1');
    INSERT INTO stocktake_lines(id,tenant_id,session_id,product_id) VALUES ('${line}','${c.tenant}','${s}','${c.product}');
    INSERT INTO stocktake_baselines(tenant_id,line_id,revision,expected_qty,unit_cost_estimate) VALUES ('${c.tenant}','${line}',1,100,500);
    INSERT INTO stocktake_count_attempts(tenant_id,line_id,baseline_revision,qty_good,qty_damaged,client_op_id,observed_at)
      VALUES ('${c.tenant}','${line}',1,90,5,'${randomUUID()}','2026-06-30T08:00:00Z'),
             ('${c.tenant}','${line}',1,92,5,'${randomUUID()}','2026-06-30T09:00:00Z');
    INSERT INTO inventory_stock_docs(id,tenant_id,doc_type,document_number,doc_date) VALUES
      ('${adj}','${c.tenant}','adjustment','ADJ-1','2026-06-30'),('${trf}','${c.tenant}','transfer','TRF-1','2026-06-30'),('${wdn}','${c.tenant}','write_down','WDN-1','2026-06-30');
    INSERT INTO inventory_stock_doc_lines(tenant_id,stock_doc_id,product_id,quantity,unit_cost) VALUES
      ('${c.tenant}','${adj}','${c.product}',${p.difference},500),('${c.tenant}','${trf}','${c.product}',${p.damaged},500),('${c.tenant}','${wdn}','${c.product}',5,200);
    INSERT INTO stocktake_postings(tenant_id,session_id,stock_doc_id,purpose) VALUES
      ('${c.tenant}','${s}','${adj}','difference'),('${c.tenant}','${s}','${trf}','damaged_move'),('${c.tenant}','${s}','${wdn}','write_down');
    INSERT INTO inventory_cost_layer_consumptions(tenant_id,layer_id,product_id,qty,unit_cost,source_type,source_id)
      VALUES ('${c.tenant}','${layer}','${c.product}',5,${p.lotsIssued},'write_down','${wdn}');
    INSERT INTO stocktake_write_downs(tenant_id,session_id,line_id,product_id,stock_doc_id,qty,cost_total,nrv_unit,nrv_total,amount)
      VALUES ('${c.tenant}','${s}','${line}','${c.product}','${wdn}',5,${p.writeDownCost},200,1000,${p.writeDownCost} - 1000);`;
};
const right: Plant = { difference: '-3', damaged: '5', writeDownCost: '2500', lotsIssued: '500' };

detector('CG-I08', [
  {
    name: 'a posting that matches its count is not a finding',
    plant: async (h, c) => corrupt(h, posted(c, right)),
    expect: () => [],
  },
  {
    name: 'finds a difference document that does not move good + damaged - expected',
    plant: async (h, c) => corrupt(h, posted(c, { ...right, difference: '-2' })),
    expect: (c) => [{ subject: { kind: 'difference', reference: 'STK-0001', productId: c.product, expected: '-3', posted: '-2' }, difference: null }],
  },
  {
    name: 'finds damaged stock that did not all go to quarantine',
    plant: async (h, c) => corrupt(h, posted(c, { ...right, damaged: '4' })),
    expect: (c) => [{ subject: { kind: 'damaged_move', reference: 'STK-0001', productId: c.product, expected: '5', posted: '4' }, difference: null }],
  },
  {
    name: 'finds a write-down whose cost is not the cost of the lots it issued',
    plant: async (h, c) => corrupt(h, posted(c, { ...right, writeDownCost: '2600' })),
    expect: (c) => [{ subject: { kind: 'write_down', reference: 'STK-0001', productId: c.product, expected: '2500', posted: '2600' }, difference: '10000' }],
  },
]);
