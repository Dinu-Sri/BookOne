import { randomUUID } from 'node:crypto';
import { corrupt, must, postingSql, type Company, type Posting } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** CG-D03: a department of another company, or on a balance sheet line, written past guard G32 (migration 115). */
let posted: Posting;

async function plantTag(h: Harness, c: Company, lineAt: number, owner: string) {
  const dep = randomUUID();
  await must(h, 'admin', `INSERT INTO departments(id,tenant_id,name) VALUES ('${dep}','${owner}','Dept ${dep}')`);
  const made = postingSql(c, '2026-04-20', [['1100', 'debit', '250.00'], ['4000', 'credit', '250.00']]);
  posted = made.posting;
  await must(h, 'app', `BEGIN; ${made.sql} COMMIT;`);
  await corrupt(h, `UPDATE journal_lines SET department_id = '${dep}' WHERE id = '${posted.lines[lineAt]}';`);
}
const finding = (kind: string, lineAt: number, message: RegExp) => [{ subject: { kind, journalLineId: posted.lines[lineAt], journalEntryId: posted.entry }, difference: null, message }];

detector('CG-D03', [
  { name: "accepts the company's own department on an income line", plant: (h, c) => plantTag(h, c, 1, c.tenant), expect: () => [] },
  {
    name: 'finds a department of another company',
    plant: async (h, c) => {
      const other = randomUUID();
      await must(h, 'admin', `INSERT INTO tenants(id,name) VALUES ('${other}','Other')`);
      await plantTag(h, c, 1, other);
    },
    expect: () => finding('company', 1, /department of another company/),
  },
  { name: 'finds a department on a balance sheet line', plant: (h, c) => plantTag(h, c, 0, c.tenant), expect: () => finding('account', 0, /account 1100, which is not income/) },
]);
