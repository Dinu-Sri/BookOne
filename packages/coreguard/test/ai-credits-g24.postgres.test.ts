/**
 * Guard G24 part 3 (migration 098): AI credits (docs/PARTNER_PROGRAMME_DESIGN.md 6.7, 6.13). A company with full access
 * gets a monthly allowance (a trial one allowance); packs are bought from BookOne on an AI credits invoice and added when
 * it is paid. A finished run is charged once at its cost times the markup, allowance first, then the oldest-expiring
 * credits; the balance goes below zero only by the last run's own cost, which the next credits pay.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, postingSql, seedCleanCompany, type Company } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const G24 = /COREGUARD G24/;
const G26 = /COREGUARD G26/;

describe.skipIf(!runPostgres)('G24 part 3: AI credits', () => {
  let h: Harness;
  /** The platform billing company. */
  let b: Company;
  const user = randomUUID();

  const newTenant = async () => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO tenants(id,name,status) VALUES ('${id}','Customer','active')`);
    return id;
  };
  const subscribe = async (tenant: string, status = 'active', reason: string | null = null) => {
    const id = randomUUID();
    const r = reason ? `'${reason}'` : status === 'complimentary' ? `'partner_demo'` : 'NULL';
    const trial = status === 'trial' ? `now() + interval '14 days'` : 'NULL';
    await must(h, 'admin', `INSERT INTO platform_subscriptions(id,tenant_id,status,status_reason,trial_ends_at) VALUES ('${id}','${tenant}','${status}',${r},${trial})`);
    return id;
  };
  const grant = (tenant: string) => h.scalar('admin', `SELECT public.ai_credit_grant_allowance('${tenant}')`);
  const balance = (tenant: string) =>
    h.scalar('admin', `SELECT allowance_left || '/' || purchased_left || '/' || owed || '/' || available FROM public.ai_credit_balance('${tenant}')`);
  const adjust = (tenant: string, credits: number) =>
    must(h, 'admin', `SELECT public.ai_credit_adjust('${tenant}', ${credits}, 'Goodwill', '${user}')`);

  /** A finished AI run of the company that cost `lkr`. */
  const run = async (tenant: string, lkr: number, finish = true) => {
    const session = randomUUID();
    const id = randomUUID();
    await must(
      h,
      'admin',
      `INSERT INTO ai_sessions(id,tenant_id,user_id) VALUES ('${session}','${tenant}','${user}');
       INSERT INTO ai_runs(id,tenant_id,session_id,agent,principal,started_by) VALUES ('${id}','${tenant}','${session}','ask_books','user:${user}','${user}');
       UPDATE ai_runs SET steps = 1, cost_usd = ${lkr / 300}, cost_lkr = ${lkr} WHERE id = '${id}';`,
    );
    if (finish) await must(h, 'admin', `UPDATE ai_runs SET status = 'done', finished_at = now() WHERE id = '${id}'`);
    return id;
  };
  const charge = (runId: string) => h.scalar('admin', `SELECT public.ai_credit_charge('${runId}')`);

  /** A posted sales invoice in the billing company and the AI credits invoice for it. */
  const creditInvoice = async (sub: string, tenant: string, packs: Array<[string, number, number]> = [['ai_pack_small', 1, 1000]]) => {
    const net = packs.reduce((sum, [, q, p]) => sum + q * p, 0);
    const vat = Math.round(net * 18) / 100;
    const total = net + vat;
    const p = postingSql(b, '2026-10-01', [['1300', 'debit', String(total)], ['4000', 'credit', String(net)], ['2200', 'credit', String(vat)]]);
    const doc = randomUUID();
    const number = `BO-${doc.slice(0, 6)}`;
    await must(
      h,
      'app',
      `BEGIN; ${p.sql}
       INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,tax_total,total,paid_amount,balance_due)
       VALUES ('${doc}','${b.tenant}','${b.customer}','${p.posting.tx}','sales_invoice','${number}','open',now(),${net},${vat},${total},0,${total});
       COMMIT;`,
    );
    const id = randomUUID();
    const err = await h.exec(
      'admin',
      `BEGIN;
       INSERT INTO platform_invoices(id,subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,issue_date,due_date,subtotal,tax_total,total)
       VALUES ('${id}','${sub}','${tenant}','${b.tenant}','${doc}','${number}','ai_credits','2026-10-01','2026-10-08',${net},${vat},${total});
       ${packs
         .map(([code, q, price], i) => `INSERT INTO platform_invoice_lines(invoice_id,product_code,description,quantity,unit_price,amount,sort_order)
         VALUES ('${id}','${code}','${code}',${q},${price},${q * price},${i});`)
         .join('\n')}
       COMMIT;`,
    );
    return { id, doc, tx: p.posting.tx, total, err };
  };
  const pay = async (inv: { id: string; tx: string; total: number }, tenant: string) => {
    const p = postingSql(b, '2026-10-05', [['1100', 'debit', String(inv.total)], ['1300', 'credit', String(inv.total)]]);
    await must(
      h,
      'app',
      `BEGIN; ${p.sql}
       INSERT INTO settlement_allocations(id,tenant_id,payment_transaction_id,invoice_transaction_id,allocated_amount,operation_key,payer_party_id,debtor_party_id)
       VALUES ('${randomUUID()}','${b.tenant}','${p.posting.tx}','${inv.tx}',${inv.total},'ai-${randomUUID().slice(0, 20)}','${b.customer}','${b.customer}');
       COMMIT;`,
    );
    await must(
      h,
      'admin',
      `INSERT INTO platform_payments(invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on,transaction_id)
       VALUES ('${inv.id}','${tenant}','${b.tenant}','payment','bank_transfer',${inv.total},'2026-10-05','${p.posting.tx}')`,
    );
  };

  beforeAll(async () => {
    h = await createHarness('aicredits098', ['sentinel_tables.sql']); // runs 087 and 096–098 twice, as every start does
    b = await seedCleanCompany(h);
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${user}');
       UPDATE platform_billing_settings SET billing_tenant_id = '${b.tenant}' WHERE id = 1;`,
    );
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });

  describe('settings', () => {
    it('starts with the design defaults: markup 1.5, 1,000 a month, 300 for a trial, packs valid 12 months', async () => {
      expect(
        await h.scalar(
          'admin',
          `SELECT credit_markup || ':' || monthly_allowance_credits || ':' || trial_allowance_credits || ':' || purchase_valid_months || ':' || low_credit_warning
             FROM platform_ai_settings WHERE id = 1`,
        ),
      ).toBe('1.500:1000:300:12:100');
      expect(await h.scalar('admin', `SELECT ai_credit_account_code FROM platform_billing_settings WHERE id = 1`)).toBe('2420');
    });
    it('refuses a markup below 1', async () => {
      expect(await h.exec('admin', `UPDATE platform_ai_settings SET credit_markup = 0.5 WHERE id = 1`)).not.toBeNull();
    });
  });

  describe('allowances', () => {
    it('gives a company with full access this month\'s allowance once', async () => {
      const t = await newTenant();
      await subscribe(t);
      expect(await grant(t)).toBe('1000');
      expect(await grant(t)).toBe('0');
      expect(await balance(t)).toBe('1000.00/0.00/0.00/1000.00');
    });
    it('gives a company with no subscription the allowance too', async () => {
      const t = await newTenant();
      expect(await grant(t)).toBe('1000');
    });
    it('gives a read-only or suspended company nothing, and refuses an allowance written for it', async () => {
      const t = await newTenant();
      await subscribe(t, 'read_only', 'trial_ended');
      expect(await grant(t)).toBe('0');
      expect(
        await h.exec('admin', `INSERT INTO ai_credit_lots(tenant_id,source,credits,expires_at,month) VALUES ('${t}','allowance',1000,now() + interval '1 day','2026-10')`),
      ).toMatch(G24);
    });
    it('gives a trial 300 credits for the whole trial, not the monthly allowance', async () => {
      const t = await newTenant();
      await subscribe(t, 'trial');
      expect(await grant(t)).toBe('300');
      expect(await grant(t)).toBe('0');
      expect(await h.scalar('admin', `SELECT source || ':' || (expires_at > now() + interval '13 days') FROM ai_credit_lots WHERE tenant_id = '${t}'`)).toBe('trial:true');
    });
    it('refuses an allowance of another size', async () => {
      const t = await newTenant();
      expect(
        await h.exec('admin', `INSERT INTO ai_credit_lots(tenant_id,source,credits,expires_at,month) VALUES ('${t}','allowance',5000,now() + interval '1 day','2026-10')`),
      ).toMatch(G24);
    });
  });

  describe('charging a run', () => {
    it('charges a finished run once, at its cost times the markup, from the allowance', async () => {
      const t = await newTenant();
      await grant(t);
      const r = await run(t, 100);
      expect(await charge(r)).toBe('150.00');
      expect(await charge(r)).toBe('0');
      expect(await balance(t)).toBe('850.00/0.00/0.00/850.00');
    });
    it('does not charge a run that is still running', async () => {
      const t = await newTenant();
      await grant(t);
      const r = await run(t, 100, false);
      expect(await charge(r)).toBe('0');
      expect(
        await h.exec('admin', `INSERT INTO ai_credit_usage(tenant_id,run_id,cost_lkr,markup,credits) VALUES ('${t}','${r}',100,1.5,150)`),
      ).toMatch(G24);
    });
    it('refuses a charge at another price', async () => {
      const t = await newTenant();
      const r = await run(t, 100);
      expect(
        await h.exec('admin', `INSERT INTO ai_credit_usage(tenant_id,run_id,cost_lkr,markup,credits) VALUES ('${t}','${r}',100,1.5,100)`),
      ).toMatch(G24);
    });
    it('uses the allowance before other credits', async () => {
      const t = await newTenant();
      await adjust(t, 500);
      await grant(t);
      await charge(await run(t, 200));
      expect(await balance(t)).toBe('700.00/500.00/0.00/1200.00');
    });
    it('lets the last run go below zero by its own cost, and the next credits pay it first', async () => {
      const t = await newTenant();
      await grant(t);
      await charge(await run(t, 800)); // 1,200 credits against 1,000
      expect(await balance(t)).toBe('0.00/0.00/200.00/-200.00');
      await adjust(t, 500);
      expect(await balance(t)).toBe('0.00/300.00/0.00/300.00');
    });
  });

  describe('the ledger is never rewritten', () => {
    it('refuses changing or deleting credits, usage or draws', async () => {
      const t = await newTenant();
      await grant(t);
      const r = await run(t, 10);
      await charge(r);
      const lot = String(await h.scalar('admin', `SELECT id FROM ai_credit_lots WHERE tenant_id = '${t}'`));
      expect(await h.exec('admin', `UPDATE ai_credit_lots SET credits = 5000 WHERE id = '${lot}'`)).toMatch(G24);
      expect(await h.exec('admin', `UPDATE ai_credit_lots SET used = 0 WHERE id = '${lot}'`)).toMatch(G24);
      expect(await h.exec('admin', `DELETE FROM ai_credit_lots WHERE id = '${lot}'`)).toMatch(G24);
      expect(await h.exec('admin', `UPDATE ai_credit_usage SET credits = 1 WHERE run_id = '${r}'`)).toMatch(G24);
      expect(await h.exec('admin', `DELETE FROM ai_credit_usage WHERE run_id = '${r}'`)).toMatch(G24);
      expect(await h.exec('admin', `DELETE FROM ai_credit_draws WHERE tenant_id = '${t}'`)).toMatch(G24);
    });
    it('lets only the platform login give credits, and lets a company charge its own runs', async () => {
      const t = await newTenant();
      expect(await h.exec('app', `SELECT public.ai_credit_adjust('${t}', 100, 'Mine', '${user}')`)).toMatch(/Control Room only/);
      const r = await run(t, 10);
      await must(h, 'app', `BEGIN; SET LOCAL app.current_tenant_id = '${t}'; SELECT public.ai_credit_grant_allowance('${t}'); SELECT public.ai_credit_charge('${r}'); COMMIT;`);
      expect(await balance(t)).toBe('985.00/0.00/0.00/985.00');
    });
    it('refuses a draw above what a lot has left, or from expired credits', async () => {
      const t = await newTenant();
      await adjust(t, 10);
      const r = await run(t, 100);
      await charge(r); // 150 owed, 10 covered
      const usage = String(await h.scalar('admin', `SELECT id FROM ai_credit_usage WHERE run_id = '${r}'`));
      const lot = String(await h.scalar('admin', `SELECT id FROM ai_credit_lots WHERE tenant_id = '${t}'`));
      expect(await h.exec('admin', `INSERT INTO ai_credit_draws(tenant_id,usage_id,lot_id,credits) VALUES ('${t}','${usage}','${lot}',5)`)).toMatch(G24);
      const old = randomUUID();
      await must(
        h,
        'admin',
        `SET bookone.ledger_maintenance = 'coreguard_corruption';
         INSERT INTO ai_credit_lots(id,tenant_id,source,credits,valid_from,expires_at,note,created_by)
         VALUES ('${old}','${t}','adjustment',100,now() - interval '2 days',now() - interval '1 day','Old','${user}');
         RESET bookone.ledger_maintenance;`,
      );
      expect(await h.exec('admin', `INSERT INTO ai_credit_draws(tenant_id,usage_id,lot_id,credits) VALUES ('${t}','${usage}','${old}',5)`)).toMatch(G24);
    });
  });

  describe('buying credits from BookOne', () => {
    it('adds a paid pack\'s credits for 12 months, and leaves an ended trial read-only', async () => {
      const t = await newTenant();
      const sub = await subscribe(t, 'read_only', 'trial_ended');
      const inv = await creditInvoice(sub, t, [['ai_pack_medium', 1, 5000]]);
      expect(inv.err).toBeNull();
      expect(await h.scalar('admin', `SELECT count(*) FROM ai_credit_lots WHERE tenant_id = '${t}'`)).toBe('0');
      await pay(inv, t);
      expect(
        await h.scalar(
          'admin',
          `SELECT source || ':' || credits || ':' || (expires_at > now() + interval '11 months') FROM ai_credit_lots WHERE invoice_id = '${inv.id}'`,
        ),
      ).toBe('purchase:5500.00:true');
      expect(await h.scalar('admin', `SELECT status || ':' || status_reason FROM platform_subscriptions WHERE id = '${sub}'`)).toBe('read_only:trial_ended');
    });
    it('refuses bought credits without a paid AI credits invoice, or of another size', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await creditInvoice(sub, t);
      expect(
        await h.exec('admin', `INSERT INTO ai_credit_lots(tenant_id,source,credits,expires_at,invoice_id) VALUES ('${t}','purchase',1000,now() + interval '1 year','${inv.id}')`),
      ).toMatch(G24);
    });
    it('sells packs only on an AI credits invoice, and never a pack on a subscription invoice', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      expect((await creditInvoice(sub, t, [['licence', 1, 1000]])).err).toMatch(G26);
    });
    it('invoices a complimentary company and an extra company on a subscription for credits', async () => {
      const t = await newTenant();
      const sub = await subscribe(t, 'complimentary');
      expect((await creditInvoice(sub, t)).err).toBeNull();
      const extra = await newTenant();
      await must(h, 'admin', `INSERT INTO platform_subscription_items(subscription_id,product_code,related_tenant_id) VALUES ('${sub}','extra_company','${extra}')`);
      expect((await creditInvoice(sub, extra)).err).toBeNull();
    });
    it('never chases an unpaid AI credits invoice', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      await creditInvoice(sub, t);
      await h.scalar('admin', `SELECT public.platform_run_dunning(DATE '2027-06-01')`);
      expect(await h.scalar('admin', `SELECT status FROM platform_subscriptions WHERE id = '${sub}'`)).toBe('active');
      expect(await h.scalar('admin', `SELECT public.platform_overdue_invoices('${sub}', DATE '2027-06-01')`)).toBe('0');
    });
  });

  describe('row-level security', () => {
    it('reads its own credits and balance, and nobody else\'s', async () => {
      const mine = await newTenant();
      const other = await newTenant();
      await grant(mine);
      await grant(other);
      await charge(await run(mine, 10));
      const sql = h.connect('app');
      try {
        const rows = await sql.begin(async (tx) => {
          await tx.unsafe(`SET LOCAL app.current_tenant_id = '${mine}'`);
          return tx.unsafe(
            `SELECT (SELECT count(*) FROM ai_credit_lots)::int AS lots, (SELECT count(*) FROM ai_credit_usage)::int AS usage,
                    (SELECT available FROM public.ai_credit_balance('${other}'))::text AS theirs,
                    (SELECT available FROM public.ai_credit_balance('${mine}'))::text AS ours`,
          );
        });
        expect((rows as unknown as Array<Record<string, unknown>>)[0]).toEqual({ lots: 1, usage: 1, theirs: '0.00', ours: '985.00' });
      } finally {
        await sql.end({ timeout: 5 });
      }
    });
  });
});
