import { randomUUID } from 'node:crypto';
import { corrupt, type Company } from '../clean-company';
import { detector } from '../detector';

/** CG-A17: the loyalty points arithmetic (docs/LOYALTY_POINTS_DESIGN.md sections 3 and 7). Rows are planted past G22. */
type Row = { id?: string; kind: string; points: number; value: number; date?: string; expires?: string | null; base?: number };

const rowSql = (c: Company, r: Row) => {
  const id = r.id ?? randomUUID();
  return {
    id,
    sql: `INSERT INTO loyalty_entries(id,tenant_id,party_id,kind,points,value,entry_date,expires_on,operation_key,base_amount,earn_unit,points_per_unit)
      VALUES ('${id}','${c.tenant}','${c.customer}','${r.kind}',${r.points},${r.value},'${r.date ?? '2026-04-05'}',${r.expires === null ? 'NULL' : `'${r.expires ?? '2027-04-05'}'`},'op-${id}',
        ${r.kind === 'earn' ? `${r.base ?? r.points * 100},100,1` : 'NULL,NULL,NULL'});`,
  };
};
const useSql = (c: Company, consumer: string, lot: string, points: number, value = points) =>
  `INSERT INTO loyalty_consumptions(tenant_id,consumer_entry_id,lot_entry_id,points,value) VALUES ('${c.tenant}','${consumer}','${lot}',${points},${value});`;

const tenant = (c: Company) => `SELECT set_config('app.current_tenant_id','${c.tenant}',true);`;
const ids: Record<string, string> = {};

detector('CG-A17', [
  {
    name: 'accepts a spend matched to its lot; finds a lot used twice over',
    plant: async (h, c) => {
      const lot = rowSql(c, { kind: 'earn', points: 46, value: 46, base: 4672.8 });
      const ok = rowSql(c, { kind: 'redeem', points: -40, value: -40 });
      const again = rowSql(c, { kind: 'redeem', points: -40, value: -40 });
      ids.lot = lot.id;
      await corrupt(h, `${tenant(c)}${lot.sql} ${ok.sql} ${again.sql} ${useSql(c, ok.id, lot.id, 40)} ${useSql(c, again.id, lot.id, 40)}`);
    },
    expect: () => [{ subject: { rule: 'over_consumed', id: ids.lot, points: 34 }, difference: null, severity: 'high' }],
  },
  {
    name: 'finds a spend not matched to points and one matched at another value',
    plant: async (h, c) => {
      const lot = rowSql(c, { kind: 'earn', points: 100, value: 100 });
      const bare = rowSql(c, { kind: 'redeem', points: -10, value: -10 });
      const dear = rowSql(c, { kind: 'redeem', points: -10, value: -12 });
      ids.bare = bare.id;
      ids.dear = dear.id;
      await corrupt(h, `${tenant(c)}${lot.sql} ${bare.sql} ${dear.sql} ${useSql(c, dear.id, lot.id, 10)}`);
    },
    expect: () => [
      { subject: { rule: 'spend_not_covered', id: ids.bare, points: 10 }, difference: null, severity: 'high' },
      { subject: { rule: 'value_not_lots', id: ids.dear }, difference: '200', severity: 'high' },
    ],
  },
  {
    name: 'finds points expired early and points left open long after expiry; accepts expiry on the day',
    plant: async (h, c) => {
      const early = rowSql(c, { kind: 'earn', points: 30, value: 30, expires: '2026-06-01' });
      const exp = rowSql(c, { kind: 'expire', points: -30, value: -30, date: '2026-05-31', expires: null });
      const due = rowSql(c, { kind: 'earn', points: 20, value: 20, expires: '2026-06-01' });
      const onDay = rowSql(c, { kind: 'expire', points: -20, value: -20, date: '2026-06-01', expires: null });
      const stale = rowSql(c, { kind: 'earn', points: 15, value: 15, expires: '2025-01-01' });
      ids.exp = exp.id;
      ids.stale = stale.id;
      await corrupt(
        h,
        `${tenant(c)}${early.sql} ${exp.sql} ${due.sql} ${onDay.sql} ${stale.sql} ${useSql(c, exp.id, early.id, 30)} ${useSql(c, onDay.id, due.id, 20)}`,
      );
    },
    expect: () => [
      { subject: { rule: 'expired_early', id: ids.exp }, difference: null, severity: 'high' },
      { subject: { rule: 'left_open', id: ids.stale, points: 15 }, difference: null, severity: 'high' },
    ],
  },
  {
    name: 'finds a sale that earned points different from the rule',
    plant: async (h, c) => {
      const right = rowSql(c, { kind: 'earn', points: 46, value: 46, base: 4672.8 });
      const wrong = rowSql(c, { kind: 'earn', points: 47, value: 47, base: 4672.8 });
      ids.wrong = wrong.id;
      await corrupt(h, `${tenant(c)}${right.sql} ${wrong.sql}`);
    },
    expect: () => [{ subject: { rule: 'earn_not_rule', id: ids.wrong, points: 1 }, difference: null, severity: 'high' }],
  },
]);
