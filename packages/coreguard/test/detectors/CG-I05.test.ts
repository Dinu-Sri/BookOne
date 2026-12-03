import { randomUUID } from 'node:crypto';
import { must, postingSql, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** 10 pieces at 100.00 received without a bill; 4 of them billed at `price`. */
async function receive(h: Harness, c: Company, price: number) {
  const grni = randomUUID();
  await must(h, 'admin', `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role) VALUES ('${grni}','${c.tenant}','2150','GRNI','liability','credit','grni')`);
  const x = { ...c, accounts: { ...c.accounts, 2150: grni } };
  const [grn, bill] = [randomUUID(), randomUUID()];
  const got = postingSql(x, '2026-03-01', [['5100', 'debit', '1000'], ['2150', 'credit', '1000']]);
  const billed = postingSql(x, '2026-03-02', [['2150', 'debit', `${4 * price}`], ['2100', 'credit', `${4 * price}`]]);
  await must(h, 'app', `BEGIN; ${got.sql} ${billed.sql}
    INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,status,posted_at,total,source_document_id) VALUES
      ('${grn}','${c.tenant}','${c.supplier}','${got.posting.tx}','goods_receipt','open',now(),1000,NULL),
      ('${bill}','${c.tenant}','${c.supplier}','${billed.posting.tx}','purchase','open',now(),${4 * price},'${grn}');
    INSERT INTO business_document_lines(tenant_id,document_id,product_id,quantity,unit_cost,line_total) VALUES
      ('${c.tenant}','${grn}','${c.product}',10,100,1000), ('${c.tenant}','${bill}','${c.product}',4,${price},${4 * price}); COMMIT;`);
}

detector('CG-I05', [
  { name: 'accepts 6 of 10 pieces not billed yet', plant: (h, c) => receive(h, c, 100), expect: () => [] },
  {
    name: 'finds a price difference left on the account',
    plant: (h, c) => receive(h, c, 102),
    expect: () => [{ subject: { control: 'grni' }, difference: '-800' }],
  },
]);
