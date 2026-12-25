import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { profitLinesSql } from '../../src/sql/profit-lines';
import { corrupt, must, postingSql, type Company, type Posting } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** CG-D01: the profit of all locations, brands and departments together is the company's profit, month by month. */
async function sale(h: Harness, c: Company): Promise<Posting> {
  const { sql, posting } = postingSql(c, '2026-04-20', [['1100', 'debit', '250.00'], ['4000', 'credit', '250.00']]);
  await must(h, 'app', `BEGIN; ${sql} COMMIT;`);
  return posting;
}

detector('CG-D01', [
  {
    name: "reads the line's own place first, then the entry's, and a place's brand; nothing is lost without one",
    plant: async (h, c) => {
      const [kandy, galle, brand, own] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      await must(h, 'admin', `INSERT INTO brands(id,tenant_id,name) VALUES ('${brand}','${c.tenant}','Shop brand'),('${own}','${c.tenant}','Own brand');
        INSERT INTO locations(id,tenant_id,name,brand_id) VALUES ('${kandy}','${c.tenant}','Kandy','${brand}'),('${galle}','${c.tenant}','Galle',NULL)`);
      const [fromEntry, fromLine, plain] = [await sale(h, c), await sale(h, c), await sale(h, c)];
      await corrupt(h, `UPDATE journal_entries SET location_id='${kandy}' WHERE id IN ('${fromEntry.entry}','${fromLine.entry}');
        UPDATE journal_lines SET location_id='${galle}', brand_id='${own}' WHERE id='${fromLine.lines[1]}';`);
      const place = (p: Posting) =>
        h.scalar('admin', `SELECT coalesce(location_id::text,'-')||' '||coalesce(brand_id::text,'-') FROM (${profitLinesSql(`'${c.tenant}'`)}) p WHERE id='${p.lines[1]}'`);
      expect(await place(fromEntry)).toBe(`${kandy} ${brand}`);
      expect(await place(fromLine)).toBe(`${galle} ${own}`);
      expect(await place(plain)).toBe('- -');
    },
    expect: () => [],
  },
  {
    name: 'finds income the reports would leave out',
    plant: async (h, c) => {
      const [other, account] = [randomUUID(), randomUUID()];
      const posted = await sale(h, c);
      await must(h, 'admin', `INSERT INTO tenants(id,name) VALUES ('${other}','Other');
        INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${account}','${other}','4000','Sales','revenue','credit')`);
      await corrupt(h, `UPDATE journal_lines SET account_id='${account}' WHERE id='${posted.lines[1]}';`);
    },
    expect: () => [{ subject: { month: '2026-04' }, difference: '-25000', message: /2026-04: the parts add up to LKR 0\.00, the company's profit is LKR 250\.00/ }],
  },
]);
