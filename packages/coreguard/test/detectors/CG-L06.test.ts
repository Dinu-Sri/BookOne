import { randomUUID } from 'node:crypto';
import { corrupt, must } from '../clean-company';
import { detector } from '../detector';

const foreign = randomUUID();
const wrong = randomUUID();

detector('CG-L06', [
  {
    name: "finds a line on another company's account",
    plant: async (h, c) => {
      await must(h, 'admin', `INSERT INTO tenants(id,name) VALUES ('${foreign}','Other');
        INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${wrong}','${foreign}','1100','Bank','asset','debit')`);
      await must(h, 'admin', `SET session_replication_role = replica; UPDATE journal_lines SET account_id = '${wrong}' WHERE id = '${c.receipt.lines[0]}'`);
    },
    expect: (c) => [{ subject: { kind: 'line_account', tenantId: c.tenant, id: c.receipt.lines[0] }, difference: null }],
    restore: (h) => corrupt(h, `UPDATE journal_lines jl SET account_id = (SELECT a.id FROM accounts a WHERE a.tenant_id = jl.tenant_id AND a.code = '1100') WHERE account_id = '${wrong}';`),
  },
]);
