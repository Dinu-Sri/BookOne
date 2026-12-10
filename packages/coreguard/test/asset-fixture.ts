import { randomUUID } from 'node:crypto';
import { postingSql, type Company } from './clean-company';

/** A company with one asset category (cost 1500, accumulated 1510, depreciation 6950, disposals 5150), for the CG-F detectors. */
export function assetBook(c: Company, lifeMonths = 10) {
  const ids = { cost: randomUUID(), acc: randomUUID(), dep: randomUUID(), loss: randomUUID(), cat: randomUUID() };
  const co: Company = { ...c, accounts: { ...c.accounts, '1500': ids.cost, '1510': ids.acc, '6950': ids.dep, '5150': ids.loss } };
  const t = c.tenant;
  const setup = `SELECT set_config('app.current_tenant_id','${t}',true);
    INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${ids.cost}','${t}','1500','Equipment (cost)','asset','debit'),
      ('${ids.acc}','${t}','1510','Accumulated depreciation','asset','credit'),('${ids.dep}','${t}','6950','Depreciation','expense','debit'),
      ('${ids.loss}','${t}','5150','Loss on disposal','expense','debit');
    INSERT INTO asset_categories(id,tenant_id,name,kind,cost_account_id,accumulated_account_id,expense_account_id,disposal_account_id,method,life_months)
      VALUES ('${ids.cat}','${t}','Equipment','equipment','${ids.cost}','${ids.acc}','${ids.dep}','${ids.loss}','straight_line',${lifeMonths});`;

  /** A bill that puts `amount` on the cost account. */
  const bill = (amount: number, date = '2026-02-15') => postingSql(co, date, [['1500', 'debit', String(amount)], ['2100', 'credit', String(amount)]] as never);

  const asset = (q: {
    tag: string; cost: number; tx: string | null; quantity?: number; start?: string; residual?: number; status?: string; disposedOn?: string; life?: number;
    brand?: string; location?: string; area?: string; staff?: string;
  }) => {
    const id = randomUUID();
    const v = (x: string | undefined) => (x ? `'${x}'` : 'NULL');
    const sql = `INSERT INTO assets(id,tenant_id,tag,name,category_id,quantity,acquired_on,start_month,cost,residual,life_months,method,source,source_transaction_id,status,disposed_on,
        brand_id,location_id,area_id,custodian_party_id)
      VALUES ('${id}','${t}','${q.tag}','${q.tag}','${ids.cat}',${q.quantity ?? 1},'2026-02-15','${q.start ?? '2026-03'}',${q.cost},${q.residual ?? 0},${q.life ?? lifeMonths},
        'straight_line',${q.tx ? `'purchase','${q.tx}'` : "'in_books',NULL"},'${q.status ?? 'active'}',${q.disposedOn ? `'${q.disposedOn}'` : 'NULL'},
        ${v(q.brand)},${v(q.location)},${v(q.area)},${v(q.staff)});`;
    return { id, sql };
  };

  /** Two brands with a location each, an area at the first, a staff member and a department (phase B). */
  const place = { brandA: randomUUID(), brandB: randomUUID(), locA: randomUUID(), locB: randomUUID(), locFree: randomUUID(), area: randomUUID(), staff: randomUUID(), dept: randomUUID() };
  const places = `INSERT INTO brands(id,tenant_id,name) VALUES ('${place.brandA}','${t}','Transport'),('${place.brandB}','${t}','Office services');
    INSERT INTO locations(id,tenant_id,name,brand_id) VALUES ('${place.locA}','${t}','Depot','${place.brandA}'),('${place.locB}','${t}','Office','${place.brandB}'),('${place.locFree}','${t}','Store',NULL);
    INSERT INTO asset_areas(id,tenant_id,location_id,name) VALUES ('${place.area}','${t}','${place.locA}','Bay 1');
    INSERT INTO parties(id,tenant_id,name) VALUES ('${place.staff}','${t}','Nimal Perera');
    INSERT INTO asset_departments(id,tenant_id,name) VALUES ('${place.dept}','${t}','Workshop');`;

  /**
   * A move between brands: the transfer entry (cost and accumulated depreciation from one brand to the other) and its event.
   * `lines` overrides the entry, to plant a wrong one.
   */
  const transfer = (q: {
    asset: string; from: string | null; to: string | null; cost: number; accumulated?: number; date?: string;
    lines?: Array<[string, string, string, string | null]>; toLocation?: string;
  }) => {
    const acc = q.accumulated ?? 0;
    const date = q.date ?? '2026-04-10';
    const lines = q.lines ?? [
      ['1500', 'debit', String(q.cost), q.to],
      ['1500', 'credit', String(q.cost), q.from],
      ...(acc ? [['1510', 'debit', String(acc), q.from], ['1510', 'credit', String(acc), q.to]] : []),
    ];
    const entry = postingSql(co, date, lines as never);
    const v = (x: string | null | undefined) => (x ? `'${x}'` : 'NULL');
    return {
      tx: entry.posting.tx,
      sql: `${entry.sql}
      INSERT INTO asset_events(tenant_id,asset_id,kind,happened_on,from_brand_id,to_brand_id,to_location_id,transaction_id,cost_moved,accumulated_moved)
        VALUES ('${t}','${q.asset}','moved','${date}',${v(q.from)},${v(q.to)},${v(q.toLocation)},'${entry.posting.tx}',${q.cost},${acc});`,
    };
  };

  /** A depreciation run of one month: the entry and the lines. */
  const run = (lines: Array<{ asset: string; month: string; amount: number }>, posted = lines.reduce((s, l) => s + l.amount, 0)) => {
    const month = lines[0]!.month;
    const entry = postingSql(co, `${month}-28`, [['6950', 'debit', String(posted)], ['1510', 'credit', String(posted)]] as never);
    const runId = randomUUID();
    return `${entry.sql}
      INSERT INTO asset_depreciation_runs(id,tenant_id,month,transaction_id,amount) VALUES ('${runId}','${t}','${month}','${entry.posting.tx}',${posted});
      INSERT INTO asset_depreciation_lines(tenant_id,run_id,asset_id,month,amount) VALUES ${lines
        .map((l) => `('${t}','${runId}','${l.asset}','${l.month}',${l.amount})`)
        .join(',')};`;
  };

  /** A write-off of `units` for `cost`, with an entry that credits the cost account by `credited`. */
  const writeOff = (assetId: string, units: number, cost: number, credited = cost, date = '2026-04-10') => {
    const entry = postingSql(co, date, [['5150', 'debit', String(credited)], ['1500', 'credit', String(credited)]] as never);
    return {
      tx: entry.posting.tx,
      sql: `${entry.sql}
      INSERT INTO asset_disposals(tenant_id,asset_id,disposed_on,kind,units,cost_removed,accumulated_removed,proceeds,gain,transaction_id)
        VALUES ('${t}','${assetId}','${date}','write_off',${units},${cost},0,0,-${cost},'${entry.posting.tx}');`,
    };
  };

  return { co, ids, setup, bill, asset, run, writeOff, place, places, transfer };
}
