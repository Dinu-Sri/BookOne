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

  const asset = (q: { tag: string; cost: number; tx: string | null; quantity?: number; start?: string; residual?: number; status?: string; disposedOn?: string; life?: number }) => {
    const id = randomUUID();
    const sql = `INSERT INTO assets(id,tenant_id,tag,name,category_id,quantity,acquired_on,start_month,cost,residual,life_months,method,source,source_transaction_id,status,disposed_on)
      VALUES ('${id}','${t}','${q.tag}','${q.tag}','${ids.cat}',${q.quantity ?? 1},'2026-02-15','${q.start ?? '2026-03'}',${q.cost},${q.residual ?? 0},${q.life ?? lifeMonths},
        'straight_line',${q.tx ? `'purchase','${q.tx}'` : "'in_books',NULL"},'${q.status ?? 'active'}',${q.disposedOn ? `'${q.disposedOn}'` : 'NULL'});`;
    return { id, sql };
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

  return { co, ids, setup, bill, asset, run, writeOff };
}
