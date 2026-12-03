import { randomUUID } from 'node:crypto';
import { allocationSql } from '../allocation-sql';
import { corrupt, must } from '../clean-company';
import { detector } from '../detector';

const other = randomUUID();
const ids = [randomUUID(), randomUUID(), randomUUID()];

detector('CG-A09', [
  {
    name: 'finds a wrong debtor, a second payer on one receipt, and a payer who is not the debtor without the third-party flag',
    plant: async (h, c) => {
      await must(h, 'admin', `INSERT INTO parties(id,tenant_id,name) VALUES ('${other}','${c.tenant}','Other customer')`);
      const a = { payment: c.receipt.tx, invoice: c.invoice.tx, amount: 1 };
      await corrupt(
        h,
        `${allocationSql(c, { ...a, id: ids[0], key: 'test-party-0000001', payer: other, debtor: other })}
         ${allocationSql(c, { ...a, id: ids[1], key: 'test-party-0000002', payer: other })}`,
      );
    },
    expect: (c) => [
      { subject: { rule: 'debtor_not_on_document', id: ids[0]! }, difference: null },
      { subject: { rule: 'flag_wrong', id: ids[1]! }, difference: null },
      { subject: { rule: 'two_payers', id: c.receipt.tx }, difference: null },
    ],
  },
  {
    name: 'accepts a customer merged into another and old rows without parties; then finds a changed debtor',
    plant: async (h, c) => {
      const kept = randomUUID();
      await must(h, 'admin', `INSERT INTO parties(id,tenant_id,name) VALUES ('${kept}','${c.tenant}','Kept customer');
        UPDATE parties SET merged_into_id = '${kept}' WHERE id = '${c.customer}'; UPDATE business_documents SET party_id = '${kept}' WHERE party_id = '${c.customer}';`);
      const { findingsOf } = await import('../detector');
      if ((await findingsOf(h, 'CG-A09', c.tenant)).length) throw new Error('a merged customer is not a finding');
      await corrupt(h, `UPDATE settlement_allocations SET payer_party_id = NULL, debtor_party_id = NULL WHERE id = '${c.allocation}';`);
      if ((await findingsOf(h, 'CG-A09', c.tenant)).length) throw new Error('an old row is not a finding');
      await corrupt(h, `UPDATE settlement_allocations SET payer_party_id = '${c.supplier}', debtor_party_id = '${c.supplier}' WHERE id = '${c.allocation}';`);
    },
    expect: (c) => [{ subject: { rule: 'debtor_not_on_document', id: c.allocation }, difference: null }],
  },
]);
