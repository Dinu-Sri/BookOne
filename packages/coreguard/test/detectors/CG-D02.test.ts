import { randomUUID } from 'node:crypto';
import { must, postingSql, type Company, type Posting } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** CG-D02: income and expense lines without a department, once the company or the account needs one (migration 115). */
let line = '';
const settings = (c: Company, mode: string, since: string) =>
  `INSERT INTO department_settings(tenant_id,mode,required_since) VALUES ('${c.tenant}','${mode}',${since});`;

async function sale(h: Harness, c: Company, department?: string): Promise<Posting> {
  const { sql, posting } = postingSql(c, '2026-04-20', [['1100', 'debit', '250.00'], ['4000', 'credit', '250.00']]);
  const tagged = department ? sql.replace('party_id,created_at,brand_id)', 'party_id,created_at,brand_id,department_id)').replace(/,NULL\)(?=;|,\()/g, ',NULL,NULL)').replace(/,NULL\);\s*$/, `,'${department}');`) : sql;
  await must(h, 'app', `BEGIN; ${tagged} COMMIT;`);
  return posting;
}
const finding = (p: Posting) => ({ subject: { journalLineId: line, journalEntryId: p.entry, entryDate: '2026-04-20' }, difference: null, message: /LKR 250\.00 on account 4000 has no department/ });
let posted: Posting;

detector('CG-D02', [
  {
    name: 'accepts entries from before it was required, tagged ones, and any while it is optional',
    plant: async (h, c) => {
      const dep = randomUUID();
      await must(h, 'admin', `INSERT INTO departments(id,tenant_id,name) VALUES ('${dep}','${c.tenant}','Sales'); ${settings(c, 'required', 'now()')}`);
      await sale(h, c, dep);
    },
    expect: () => [],
  },
  {
    name: 'asks for nothing while departments are optional',
    plant: async (h, c) => {
      await must(h, 'admin', settings(c, 'optional', 'NULL'));
      await sale(h, c);
    },
    expect: () => [],
  },
  {
    name: 'finds an income line without one after the company required it',
    plant: async (h, c) => {
      await must(h, 'admin', settings(c, 'required', 'now()'));
      posted = await sale(h, c);
      line = posted.lines[1]!;
    },
    expect: () => [finding(posted)],
  },
  {
    name: 'finds one on an account that always needs a department',
    plant: async (h, c) => {
      await must(h, 'admin', `${settings(c, 'optional', 'NULL')} UPDATE accounts SET requires_department_since = now() WHERE id = '${c.accounts['4000']}';`);
      posted = await sale(h, c);
      line = posted.lines[1]!;
    },
    expect: () => [finding(posted)],
  },
  {
    name: 'is quiet once the amount was moved into a department, and finds what is left after a part of it',
    plant: async (h, c) => {
      const dep = randomUUID();
      await must(h, 'admin', `INSERT INTO departments(id,tenant_id,name) VALUES ('${dep}','${c.tenant}','Sales'); ${settings(c, 'required', 'now()')}`);
      const move = async (date: string, amount: string) => {
        const { sql, posting } = postingSql(c, date, [['4000', 'debit', amount], ['4000', 'credit', amount]]);
        await must(h, 'app', `BEGIN; ${sql.replace('payment_account_id,date,', 'payment_account_id,source_kind,source_id,date,').replace(`'${c.accounts['1100']}','${date}'`, `'${c.accounts['1100']}','department_move','${posting.tx}','${date}'`)
          .replace('party_id,created_at,brand_id)', 'party_id,created_at,brand_id,department_id)').replace(/,NULL\)(?=,\()/, ',NULL,NULL)').replace(/,NULL\);\s*$/, `,NULL,'${dep}');`)} COMMIT;`);
      };
      await sale(h, c);
      await move('2026-04-21', '250.00');
      const { sql, posting } = postingSql(c, '2026-05-02', [['1100', 'debit', '250.00'], ['4000', 'credit', '250.00']]);
      await must(h, 'app', `BEGIN; ${sql} COMMIT;`);
      await move('2026-05-03', '100.00');
      posted = posting;
      line = posting.lines[1]!;
    },
    expect: () => [{ ...finding(posted), subject: { ...finding(posted).subject, entryDate: '2026-05-02' } }],
  },
]);
