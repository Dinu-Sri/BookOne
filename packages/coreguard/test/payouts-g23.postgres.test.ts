/** Guard G23 (migration 123): payouts of payment gateways and couriers (docs/ECOMMERCE_SETTLEMENT_DESIGN.md section 7). */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, postingSql, seedCleanCompany } from './clean-company';
import { as, draftSql, paidSale, payout, payoutChannel, postSql, type Shop } from './detectors/settlement-plant';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const G23 = /COREGUARD G23/;
const FILE = path.resolve(__dirname, '../../db/migrations/123_settlements.sql');
const amounts = { charge: '1000.00', fee: '30.00', net: '970.00' };

describe.skipIf(!runPostgres)('G23 payouts', () => {
  let h: Harness;
  let c: Shop;
  let other: Shop;

  beforeAll(async () => {
    h = await createHarness('payouts123', ['sentinel_tables.sql']);
    c = await payoutChannel(h, await seedCleanCompany(h));
    other = await payoutChannel(h, await seedCleanCompany(h));
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });

  const draft = async () => {
    const sale = await paidSale(h, c, '1000.00');
    const id = randomUUID();
    await must(h, 'app', as(c, draftSql(c, id, { source: sale.tx, ...amounts })));
    return { id, sale };
  };
  const entry = async () => {
    const e = postingSql(c, '2026-03-10', [['1100', 'debit', '970'], ['6600', 'debit', '30'], ['1210', 'credit', '1000']]);
    await must(h, 'app', `BEGIN; ${e.sql} COMMIT;`);
    return e.posting.tx;
  };

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  it('a channel uses a clearing account of its own company, keeps it once it has a posted payout, and is never deleted', async () => {
    const make = (tenant: string, account: string) =>
      `INSERT INTO settlement_channels(tenant_id,kind,name,clearing_account_id,fee_account_id,starts_on) VALUES ('${tenant}','gateway','Other','${account}','${c.accounts['6600']}','2026-01-01')`;
    expect(await h.exec('app', as(c, make(c.tenant, c.accounts['1100']!)))).toMatch(G23);
    expect(await h.exec('app', as(c, make(c.tenant, other.accounts['1210']!)))).toMatch(G23);
    expect(await h.exec('app', as(c, make(c.tenant, c.accounts['1210']!)))).toMatch(/settlement_channels_clearing_uq/);
    expect(await h.exec('app', as(other, `DELETE FROM settlement_channels WHERE id = '${other.channel}'`))).toMatch(G23);
    const sale = await paidSale(h, c, '1000.00');
    await payout(h, c, { source: sale.tx, ...amounts });
    expect(await h.exec('app', as(c, `UPDATE settlement_channels SET kind = 'courier' WHERE id = '${c.channel}'`))).toMatch(G23);
    expect(await h.exec('app', as(c, `UPDATE settlement_channels SET overdue_days = 9, name = 'PayHere LK' WHERE id = '${c.channel}'`))).toBeNull();
  });

  it('a payout starts as a draft, adds up, and claims VAT only with a tax invoice', async () => {
    const insert = (columns: string, values: string) =>
      `INSERT INTO settlement_batches(tenant_id,channel_id,reference,settled_on,bank_account_id,charges_amount,net_amount${columns}) VALUES ('${c.tenant}','${c.channel}','X-1','2026-03-10','${c.accounts['1100']}',100,100${values})`;
    expect(await h.exec('app', as(c, insert(',status', ",'posted'")))).toMatch(G23);
    expect(await h.exec('app', as(c, insert(',fee_net', ',5')))).toMatch(/settlement_batches_net_ck/);
    expect(await h.exec('app', as(c, insert(',refunds_amount,fee_net,fee_vat', ',-11.8,10,1.8')))).toMatch(/settlement_batches_(amounts|fee_vat)_ck/);
  });

  it('is posted only with its entry and with lines that add up', async () => {
    const { id } = await draft();
    expect(await h.exec('app', as(c, `UPDATE settlement_batches SET status = 'posted', posted_at = now() WHERE id = '${id}'`))).toMatch(G23);
    const tx = await entry();
    expect(await h.exec('app', as(c, `UPDATE settlement_batch_lines SET amount = 900 WHERE batch_id = '${id}'; ${postSql(id, tx)}`))).toMatch(G23);
    await must(h, 'app', as(c, `UPDATE settlement_batch_lines SET amount = 1000 WHERE batch_id = '${id}'`));
    expect(await h.exec('app', as(c, `DELETE FROM settlement_batch_lines WHERE batch_id = '${id}'; ${postSql(id, tx)}`))).toMatch(G23);
  });

  it('never changes after posting, and is undone once, with its reversal entry', async () => {
    const sale = await paidSale(h, c, '1000.00');
    const p = await payout(h, c, { source: sale.tx, ...amounts });
    for (const change of ["reference = 'Z'", "settled_on = '2026-03-12'", 'fee_net = 20, net_amount = 980', `bank_account_id = '${c.accounts['1210']}'`, 'transaction_id = NULL', "status = 'draft'", "status = 'cancelled'", "status = 'reversed'"]) {
      expect(await h.exec('app', as(c, `UPDATE settlement_batches SET ${change} WHERE id = '${p.id}'`)), change).toMatch(G23);
    }
    expect(await h.exec('app', as(c, `DELETE FROM settlement_batches WHERE id = '${p.id}'`))).toMatch(G23);
    expect(await h.exec('app', as(c, `UPDATE settlement_batch_lines SET is_live = false WHERE batch_id = '${p.id}'`))).toMatch(G23);
    expect(await h.exec('app', as(c, `DELETE FROM settlement_batch_lines WHERE batch_id = '${p.id}'`))).toMatch(G23);
    const back = await entry();
    await must(h, 'app', as(c, `UPDATE settlement_batches SET status = 'reversed', reversal_transaction_id = '${back}' WHERE id = '${p.id}'`));
    expect(await h.exec('app', as(c, `UPDATE settlement_batches SET status = 'posted' WHERE id = '${p.id}'`))).toMatch(G23);
    // Undone, its order is free for another payout.
    expect(await h.exec('app', as(c, draftSql(c, randomUUID(), { source: sale.tx, ...amounts })))).toBeNull();
  });

  it('settles an order once, and a payout number once, while the first is live', async () => {
    const { id, sale } = await draft();
    expect(await h.exec('app', as(c, draftSql(c, randomUUID(), { source: sale.tx, ...amounts })))).toMatch(/settlement_batch_lines_source_uq/);
    const again = await paidSale(h, c, '1000.00');
    const same = draftSql(c, randomUUID(), { source: again.tx, ...amounts, reference: ` ${id.slice(0, 8).toUpperCase()} ` });
    expect(await h.exec('app', as(c, same))).toMatch(/settlement_batches_reference_uq/);
    await must(h, 'app', as(c, `UPDATE settlement_batches SET status = 'cancelled' WHERE id = '${id}'`));
    expect(await h.exec('app', as(c, same))).toBeNull();
    expect(await h.exec('app', as(c, `UPDATE settlement_batches SET status = 'draft' WHERE id = '${id}'`))).toMatch(G23);
  });

  it('settles only entries of its own company', async () => {
    const theirs = await paidSale(h, other, '1000.00');
    expect(await h.exec('app', as(c, draftSql(c, randomUUID(), { source: theirs.tx, ...amounts })))).toMatch(G23);
  });
});
