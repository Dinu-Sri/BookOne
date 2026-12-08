import { randomUUID } from 'node:crypto';
import { corrupt, must, postingSql, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** A customer advance of 118.00 with 18.00 VAT in March; 59.00 of it applied to an invoice in April. */
async function advance(h: Harness, c: Company, vatOnIssue: number) {
  const id = randomUUID();
  const issue = postingSql(c, '2026-03-05', [['1100', 'debit', '118'], ['2400', 'credit', '100'], ['2200', 'credit', '18']]);
  const apply = postingSql(c, '2026-04-05', [['2400', 'debit', '50'], ['2200', 'debit', '9'], ['1300', 'credit', '59']]);
  await must(h, 'app', `BEGIN; ${issue.sql} ${apply.sql} COMMIT;`);
  await must(h, 'admin', `INSERT INTO party_advances(id,tenant_id,party_id,kind,issued_amount,vat_amount,applied_amount,source_transaction_id)
      VALUES ('${id}','${c.tenant}','${c.customer}','customer',100,${vatOnIssue},50,'${issue.posting.tx}');
    INSERT INTO party_advance_allocations(tenant_id,advance_id,kind,amount,vat_amount,transaction_id) VALUES ('${c.tenant}','${id}','apply',50,9,'${apply.posting.tx}')`);
}

detector('CG-T01', [
  {
    name: 'finds VAT in the ledger that the documents do not have',
    plant: (h, c) => must(h, 'app', `BEGIN; ${postingSql(c, '2026-02-20', [['1300', 'debit', '18'], ['2200', 'credit', '18']]).sql} COMMIT;`),
    expect: () => [{ subject: { month: '2026-02' }, difference: '1800' }],
  },
  {
    name: 'finds a document tax that is not in the ledger',
    plant: (h, c) => corrupt(h, `UPDATE business_documents SET tax_total = 190 WHERE id = '${c.docs.invoice}';`),
    expect: () => [{ subject: { month: '2026-02' }, difference: '-1000' }],
  },
  {
    name: 'a payment to the tax authority is not a difference',
    plant: (h, c) => must(h, 'app', `BEGIN; ${postingSql(c, '2026-03-20', [['2200', 'debit', '180'], ['1100', 'credit', '180']]).sql} COMMIT;`),
    expect: () => [],
  },
  {
    name: 'VAT received with a customer advance and taken back when it is applied is not a difference',
    plant: (h, c) => advance(h, c, 18),
    expect: () => [],
  },
  {
    name: 'finds advance VAT in the ledger that the advance does not have',
    plant: (h, c) => advance(h, c, 15),
    expect: () => [{ subject: { month: '2026-03' }, difference: '300' }],
  },
]);
