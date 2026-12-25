/**
 * Guard G26 parts 1 and 7 (migration 096): the licence, prices and subscriptions (docs/PARTNER_PROGRAMME_DESIGN.md
 * sections 6.1, 6.5, 6.6 and 6.11), and the access gate reading a company's subscription (6.10, G26 part 8).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, postingSql, seedCleanCompany, type Company } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const G26 = /COREGUARD G26/;
const inTenant = (tenant: string, sql: string) => `BEGIN; SET LOCAL app.current_tenant_id = '${tenant}'; ${sql}; COMMIT;`;

describe.skipIf(!runPostgres)('G26 parts 1 and 7: the licence, prices and subscriptions', () => {
  let h: Harness;
  let c: Company;

  const state = (tenant: string) => h.scalar('admin', `SELECT public.tenant_access_state('${tenant}')`);
  const newTenant = async (name = 'Company') => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO tenants(id,name,status) VALUES ('${id}','${name}','active')`);
    return id;
  };
  /** A subscription for a company; returns its id. */
  const subscribe = async (tenant: string, status = 'active') => {
    const id = randomUUID();
    const reason = ['trial', 'active', 'past_due'].includes(status) ? 'NULL' : `'${status === 'complimentary' ? 'partner_demo' : 'billing'}'`;
    const trial = status === 'trial' ? `now() + interval '14 days'` : 'NULL';
    await must(
      h,
      'admin',
      `INSERT INTO platform_subscriptions(id,tenant_id,status,status_reason,trial_ends_at) VALUES ('${id}','${tenant}','${status}',${reason},${trial})`,
    );
    return id;
  };
  const setSub = (id: string, status: string, reason: string | null = 'billing', actor: string | null = null) =>
    h.exec(
      'admin',
      `UPDATE platform_subscriptions SET status = '${status}', status_reason = ${reason ? `'${reason}'` : 'NULL'},
         status_changed_by = ${actor ? `'${actor}'` : 'NULL'}, status_note = 'test' WHERE id = '${id}'`,
    );
  const capital = (co: Company) => postingSql(co, '2026-03-01', [['1100', 'debit', '10'], ['3000', 'credit', '10']]).sql;

  beforeAll(async () => {
    h = await createHarness('billing096', ['sentinel_tables.sql']); // runs 090 and 096 twice, as every start does
    c = await seedCleanCompany(h);
  });
  afterAll(async () => {
    await h?.drop();
  });

  describe('the catalogue and default prices (6.5, 6.6)', () => {
    it('has the licence, both add-ons and three AI packs', async () => {
      expect(await h.scalar('admin', `SELECT string_agg(code || ':' || kind, ',' ORDER BY sort_order) FROM platform_products`)).toBe(
        'licence:licence,extra_company:addon,extra_website:addon,ai_pack_small:ai_pack,ai_pack_medium:ai_pack,ai_pack_large:ai_pack',
      );
    });
    it('starts with the owner\'s prices: LKR 7,500 public and 5,000 wholesale a month, ten months for a year', async () => {
      const price = (code: string, audience: string, period: string) =>
        h.scalar('admin', `SELECT amount::text FROM platform_prices WHERE product_code = '${code}' AND audience = '${audience}' AND period = '${period}'`);
      expect(await price('licence', 'public', 'month')).toBe('7500.00');
      expect(await price('licence', 'public', 'year')).toBe('75000.00');
      expect(await price('licence', 'wholesale', 'month')).toBe('5000.00');
      expect(await price('licence', 'wholesale', 'year')).toBe('50000.00');
      expect(await price('extra_company', 'public', 'month')).toBe('3750.00');
      expect(await price('extra_website', 'wholesale', 'month')).toBe('1650.00');
      expect(await price('ai_pack_medium', 'public', 'once')).toBe('5000.00');
    });
    it('installs them once, however often the migration runs', async () => {
      expect(Number(await h.scalar('admin', `SELECT count(*) FROM platform_prices WHERE product_code = 'licence'`))).toBe(4);
    });
  });

  describe('G26 part 7: prices are never changed, only superseded', () => {
    it('refuses a change or a delete', async () => {
      expect(await h.exec('admin', `UPDATE platform_prices SET amount = 1 WHERE product_code = 'licence'`)).toMatch(G26);
      expect(await h.exec('admin', `DELETE FROM platform_prices WHERE product_code = 'licence'`)).toMatch(G26);
    });
    it('takes a new price version from a future date', async () => {
      expect(
        await h.exec(
          'admin',
          `INSERT INTO platform_prices(product_code,audience,period,amount,effective_from) VALUES ('licence','public','month',8000,public.colombo_today() + 30)`,
        ),
      ).toBeNull();
    });
    it('refuses a new version that starts in the past', async () => {
      expect(
        await h.exec(
          'admin',
          `INSERT INTO platform_prices(product_code,audience,period,amount,effective_from) VALUES ('licence','public','month',6000,public.colombo_today() - 1)`,
        ),
      ).toMatch(G26);
    });
    it('refuses a wholesale price for an AI pack, so credits can never be resold', async () => {
      expect(
        await h.exec(
          'admin',
          `INSERT INTO platform_prices(product_code,audience,period,amount,effective_from) VALUES ('ai_pack_small','wholesale','once',800,public.colombo_today() + 1)`,
        ),
      ).toMatch(G26);
    });
    it('sells an AI pack once and the licence or an add-on by the month or year only', async () => {
      expect(
        await h.exec(
          'admin',
          `INSERT INTO platform_prices(product_code,audience,period,amount,effective_from) VALUES ('ai_pack_small','public','month',800,public.colombo_today() + 1)`,
        ),
      ).toMatch(G26);
      expect(
        await h.exec(
          'admin',
          `INSERT INTO platform_prices(product_code,audience,period,amount,effective_from) VALUES ('licence','public','once',800,public.colombo_today() + 1)`,
        ),
      ).toMatch(G26);
    });
    it('refuses a negative price', async () => {
      expect(
        await h.exec(
          'admin',
          `INSERT INTO platform_prices(product_code,audience,period,amount,effective_from) VALUES ('licence','public','year',-1,public.colombo_today() + 1)`,
        ),
      ).not.toBeNull();
    });
  });

  describe('G26 part 1: subscriptions', () => {
    it('allows one subscription per company', async () => {
      const t = await newTenant();
      await subscribe(t);
      expect(await h.exec('admin', `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${t}','active')`)).not.toBeNull();
    });
    it('refuses an unknown status', async () => {
      const t = await newTenant();
      expect(await h.exec('admin', `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${t}','frozen')`)).toMatch(G26);
    });
    it('needs a trial end date for a trial', async () => {
      const t = await newTenant();
      expect(await h.exec('admin', `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${t}','trial')`)).toMatch(G26);
    });
    it('records why a subscription is complimentary, read-only, paused, suspended or cancelled', async () => {
      const t = await newTenant();
      expect(await h.exec('admin', `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${t}','complimentary')`)).toMatch(G26);
      const id = await subscribe(t);
      for (const status of ['read_only', 'paused', 'suspended', 'cancelled']) {
        expect(await setSub(id, status, null)).toMatch(G26);
        expect(await setSub(id, status, 'because')).toMatch(G26);
      }
    });
    it('gives a free trial once: a subscription never goes back to trial', async () => {
      const t = await newTenant();
      const id = await subscribe(t, 'trial');
      expect(await setSub(id, 'active', null)).toBeNull();
      expect(
        await h.exec('admin', `UPDATE platform_subscriptions SET status = 'trial', status_reason = NULL, trial_ends_at = now() + interval '14 days' WHERE id = '${id}'`),
      ).toMatch(G26);
    });
    it('lets an operator extend a trial', async () => {
      const t = await newTenant();
      const id = await subscribe(t, 'trial');
      expect(await h.exec('admin', `UPDATE platform_subscriptions SET trial_ends_at = trial_ends_at + interval '7 days' WHERE id = '${id}'`)).toBeNull();
    });
    it('is billed to a reseller only while linked to it (P3, reseller-g26)', async () => {
      const t = await newTenant();
      expect(
        await h.exec('admin', `INSERT INTO platform_subscriptions(tenant_id,status,billing_owner) VALUES ('${t}','active','reseller')`),
      ).toMatch(G26);
    });
    it('records every change of status, with its reason and who made it, by the database', async () => {
      const t = await newTenant();
      const id = await subscribe(t, 'trial');
      const actor = randomUUID();
      expect(await setSub(id, 'read_only', 'trial_ended', actor)).toBeNull();
      await must(h, 'admin', `UPDATE platform_subscriptions SET cancel_at_period_end = true WHERE id = '${id}'`);
      expect(await setSub(id, 'active', null, actor)).toBeNull();
      expect(
        await h.scalar(
          'admin',
          `SELECT string_agg(coalesce(from_status,'-') || '>' || to_status || ':' || coalesce(reason,'-') || ':' || coalesce(actor_user_id = '${actor}', false)::text, ' ' ORDER BY created_at, seq)
             FROM platform_subscription_events WHERE subscription_id = '${id}'`,
        ),
      ).toBe(`->trial:-:false trial>read_only:trial_ended:true read_only>active:-:true`);
    });
    it('never changes or deletes that history', async () => {
      const t = await newTenant();
      const id = await subscribe(t);
      expect(await h.exec('admin', `UPDATE platform_subscription_events SET reason = 'x' WHERE subscription_id = '${id}'`)).toMatch(G26);
      expect(await h.exec('admin', `DELETE FROM platform_subscription_events WHERE subscription_id = '${id}'`)).toMatch(G26);
    });
    it('never deletes a subscription', async () => {
      const t = await newTenant();
      const id = await subscribe(t);
      expect(await h.exec('admin', `DELETE FROM platform_subscriptions WHERE id = '${id}'`)).toMatch(G26);
    });
  });

  describe('G26 part 1: add-ons on a subscription', () => {
    it('takes an extra company that names its company, once', async () => {
      const owner = await newTenant('Main');
      const extra = await newTenant('Second');
      const sub = await subscribe(owner);
      expect(await h.exec('admin', `INSERT INTO platform_subscription_items(subscription_id,product_code) VALUES ('${sub}','extra_company')`)).toMatch(G26);
      expect(
        await h.exec('admin', `INSERT INTO platform_subscription_items(subscription_id,product_code,related_tenant_id) VALUES ('${sub}','extra_company','${extra}')`),
      ).toBeNull();
      expect(
        await h.exec('admin', `INSERT INTO platform_subscription_items(subscription_id,product_code,related_tenant_id) VALUES ('${sub}','extra_company','${extra}')`),
      ).toMatch(G26);
    });
    it('refuses the licence or an AI pack as an add-on', async () => {
      const sub = await subscribe(await newTenant());
      expect(await h.exec('admin', `INSERT INTO platform_subscription_items(subscription_id,product_code) VALUES ('${sub}','licence')`)).toMatch(G26);
      expect(await h.exec('admin', `INSERT INTO platform_subscription_items(subscription_id,product_code) VALUES ('${sub}','ai_pack_small')`)).toMatch(G26);
    });
    it('refuses an extra company that has a subscription of its own, or is the licence company itself', async () => {
      const owner = await newTenant();
      const other = await newTenant();
      const sub = await subscribe(owner);
      await subscribe(other);
      expect(
        await h.exec('admin', `INSERT INTO platform_subscription_items(subscription_id,product_code,related_tenant_id) VALUES ('${sub}','extra_company','${other}')`),
      ).toMatch(G26);
      expect(
        await h.exec('admin', `INSERT INTO platform_subscription_items(subscription_id,product_code,related_tenant_id) VALUES ('${sub}','extra_company','${owner}')`),
      ).toMatch(G26);
    });
    it('refuses a subscription for a company that is already an extra company', async () => {
      const owner = await newTenant();
      const extra = await newTenant();
      const sub = await subscribe(owner);
      await must(h, 'admin', `INSERT INTO platform_subscription_items(subscription_id,product_code,related_tenant_id) VALUES ('${sub}','extra_company','${extra}')`);
      expect(await h.exec('admin', `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${extra}','active')`)).toMatch(G26);
    });
    it('ends an add-on once, never before it started, and never deletes it', async () => {
      const sub = await subscribe(await newTenant());
      const item = randomUUID();
      await must(h, 'admin', `INSERT INTO platform_subscription_items(id,subscription_id,product_code) VALUES ('${item}','${sub}','extra_website')`);
      expect(await h.exec('admin', `UPDATE platform_subscription_items SET ends_at = starts_at - interval '1 day' WHERE id = '${item}'`)).toMatch(G26);
      expect(await h.exec('admin', `UPDATE platform_subscription_items SET ends_at = now() + interval '1 day' WHERE id = '${item}'`)).toBeNull();
      expect(await h.exec('admin', `UPDATE platform_subscription_items SET ends_at = now() + interval '2 days' WHERE id = '${item}'`)).toMatch(G26);
      expect(await h.exec('admin', `UPDATE platform_subscription_items SET quantity = 2 WHERE id = '${item}'`)).toMatch(G26);
      expect(await h.exec('admin', `DELETE FROM platform_subscription_items WHERE id = '${item}'`)).toMatch(G26);
    });
  });

  describe('the access gate reads the subscription (6.10)', () => {
    it('keeps a company with no subscription full, as before', async () => {
      expect(await state(await newTenant())).toBe('full');
    });
    it('is full for a trial, an active, a past-due and a complimentary subscription', async () => {
      for (const status of ['trial', 'active', 'past_due', 'complimentary']) {
        const t = await newTenant();
        await subscribe(t, status);
        expect(await state(t)).toBe('full');
      }
    });
    it('is read-only when the subscription is read-only, paused or cancelled, and suspended when it is suspended', async () => {
      const t = await newTenant();
      const id = await subscribe(t);
      for (const [status, expected] of [
        ['read_only', 'read_only'],
        ['paused', 'read_only'],
        ['cancelled', 'read_only'],
        ['suspended', 'suspended'],
      ] as const) {
        expect(await setSub(id, status, status === 'paused' ? 'paused' : status === 'cancelled' ? 'cancelled' : 'billing')).toBeNull();
        expect(await state(t)).toBe(expected);
      }
    });
    it('takes the stricter of the company\'s own status and its subscription', async () => {
      const t = await newTenant();
      const id = await subscribe(t);
      await setSub(id, 'read_only');
      await must(h, 'admin', `UPDATE tenants SET status = 'suspended', access_reason = 'abuse' WHERE id = '${t}'`);
      expect(await state(t)).toBe('suspended');
      await must(h, 'admin', `UPDATE tenants SET status = 'active', access_reason = NULL WHERE id = '${t}'`);
      expect(await state(t)).toBe('read_only');
      await setSub(id, 'active', null);
      await must(h, 'admin', `UPDATE tenants SET status = 'read_only', access_reason = 'operator' WHERE id = '${t}'`);
      expect(await state(t)).toBe('read_only');
    });
    it('gives an extra company the state of the subscription it is on, while the add-on is open', async () => {
      const owner = await newTenant();
      const extra = await newTenant();
      const sub = await subscribe(owner);
      const item = randomUUID();
      await must(
        h,
        'admin',
        `INSERT INTO platform_subscription_items(id,subscription_id,product_code,related_tenant_id) VALUES ('${item}','${sub}','extra_company','${extra}')`,
      );
      await setSub(sub, 'suspended');
      expect(await state(extra)).toBe('suspended');
      await must(h, 'admin', `UPDATE platform_subscription_items SET ends_at = now() WHERE id = '${item}'`);
      expect(await state(extra)).toBe('full');
    });
    it('refuses a posting in a company whose subscription is read-only (G26 part 8)', async () => {
      const id = await subscribe(c.tenant);
      expect(await setSub(id, 'read_only')).toBeNull();
      const error = await h.exec('app', inTenant(c.tenant, capital(c)));
      expect(error).toMatch(G26);
      expect(error).toMatch(/read-only/);
      expect(await setSub(id, 'active', null)).toBeNull();
      expect(await h.exec('app', inTenant(c.tenant, capital(c)))).toBeNull();
    });
    it('says why: the source, the reason and the note', async () => {
      const t = await newTenant();
      const id = await subscribe(t);
      await setSub(id, 'read_only', 'trial_ended');
      expect(await h.scalar('admin', `SELECT state || ':' || source || ':' || reason FROM public.tenant_access_detail('${t}')`)).toBe(
        'read_only:subscription:trial_ended',
      );
      await must(h, 'admin', `UPDATE tenants SET status = 'suspended', access_reason = 'abuse' WHERE id = '${t}'`);
      expect(await h.scalar('admin', `SELECT state || ':' || source || ':' || reason FROM public.tenant_access_detail('${t}')`)).toBe(
        'suspended:company:abuse',
      );
    });
  });

  describe('what the app calls', () => {
    it('starts a trial of the trial-days setting, once, on the current public monthly licence price', async () => {
      const t = await newTenant();
      const actor = randomUUID();
      const id = await h.scalar('admin', `SELECT public.platform_start_trial('${t}', '${actor}')`);
      expect(await h.scalar('admin', `SELECT public.platform_start_trial('${t}', '${actor}')`)).toBe(id);
      expect(
        await h.scalar(
          'admin',
          `SELECT s.status || ':' || round(extract(epoch FROM s.trial_ends_at - s.created_at) / 86400)::text || ':' || p.amount::text
             FROM platform_subscriptions s JOIN platform_prices p ON p.id = s.licence_price_id WHERE s.id = '${id}'`,
        ),
      ).toBe('trial:14:7500.00');
      expect(await state(t)).toBe('full');
    });
    it('puts a new company on the subscription of the company it was made from, and it follows that subscription', async () => {
      const owner = await newTenant();
      const sub = await subscribe(owner);
      const extra = await newTenant();
      expect(await h.scalar('admin', `SELECT public.platform_attach_extra_company('${owner}', '${extra}', NULL)`)).toBe(sub);
      expect(await h.scalar('admin', `SELECT public.tenant_subscription_id('${extra}')`)).toBe(sub);
      await setSub(sub, 'paused', 'paused');
      expect(await state(extra)).toBe('read_only');
    });
    it('starts a trial for a new company made from a company with no subscription', async () => {
      const owner = await newTenant();
      const extra = await newTenant();
      const sub = await h.scalar('admin', `SELECT public.platform_attach_extra_company('${owner}', '${extra}', NULL)`);
      expect(await h.scalar('admin', `SELECT tenant_id::text || ':' || status FROM platform_subscriptions WHERE id = '${sub}'`)).toBe(`${extra}:trial`);
    });
    it('moves a subscription, or an extra-company place, to the company a sole proprietorship becomes', async () => {
      const sole = await newTenant();
      const company = await newTenant();
      const sub = await subscribe(sole);
      expect(await h.scalar('admin', `SELECT public.platform_move_subscription('${sole}', '${company}', NULL)`)).toBe(sub);
      expect(await h.scalar('admin', `SELECT public.tenant_subscription_id('${company}')`)).toBe(sub);
      expect(await h.scalar('admin', `SELECT coalesce(public.tenant_subscription_id('${sole}')::text, 'none')`)).toBe('none');

      const sole2 = await newTenant();
      const company2 = await newTenant();
      await must(h, 'admin', `SELECT public.platform_attach_extra_company('${company}', '${sole2}', NULL)`);
      expect(await h.scalar('admin', `SELECT public.platform_move_subscription('${sole2}', '${company2}', NULL)`)).toBe(sub);
      expect(await h.scalar('admin', `SELECT public.tenant_subscription_id('${company2}')`)).toBe(sub);
      expect(await h.scalar('admin', `SELECT coalesce(public.tenant_subscription_id('${sole2}')::text, 'none')`)).toBe('none');
    });
    it('makes ended trials read-only with the reason trial_ended, and leaves running trials alone', async () => {
      const ended = await newTenant();
      const running = await newTenant();
      const a = await h.scalar('admin', `SELECT public.platform_start_trial('${ended}', NULL)`);
      await h.scalar('admin', `SELECT public.platform_start_trial('${running}', NULL)`);
      await must(h, 'admin', `UPDATE platform_subscriptions SET trial_ends_at = now() - interval '1 hour' WHERE id = '${a}'`);
      expect(Number(await h.scalar('admin', `SELECT public.platform_expire_trials('${running}')`))).toBe(0);
      expect(Number(await h.scalar('admin', `SELECT public.platform_expire_trials('${ended}')`))).toBe(1);
      expect(await state(ended)).toBe('read_only');
      expect(await state(running)).toBe('full');
      expect(
        await h.scalar('admin', `SELECT to_status || ':' || reason FROM platform_subscription_events WHERE subscription_id = '${a}' ORDER BY seq DESC LIMIT 1`),
      ).toBe('read_only:trial_ended');
    });
    it('cannot be used by the app login to give a company a subscription', async () => {
      const t = await newTenant();
      expect(await h.exec('app', inTenant(t, `SELECT public.platform_start_trial('${t}', NULL)`))).not.toBeNull();
    });
  });

  describe('a company sees its own subscription and cannot change it', () => {
    it('reads its own subscription and history, and nobody else\'s', async () => {
      const mine = await newTenant();
      const other = await newTenant();
      await subscribe(mine);
      await subscribe(other);
      const count = async (table: string, tenant: string) => {
        const sql = h.connect('app');
        try {
          return await sql.begin(async (tx) => {
            await tx.unsafe(`SET LOCAL app.current_tenant_id = '${mine}'`);
            const rows = await tx.unsafe(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = '${tenant}'`);
            return Number((rows as unknown as Array<{ n: number }>)[0]?.n);
          });
        } finally {
          await sql.end({ timeout: 5 });
        }
      };
      expect(await count('platform_subscriptions', mine)).toBe(1);
      expect(await count('platform_subscriptions', other)).toBe(0);
      expect(await count('platform_subscription_events', mine)).toBe(1);
      expect(await count('platform_subscription_events', other)).toBe(0);
    });
    it('cannot change its own status from the app login', async () => {
      const t = await newTenant();
      const id = await subscribe(t, 'read_only');
      await h.exec('app', inTenant(t, `UPDATE platform_subscriptions SET status = 'active', status_reason = NULL WHERE id = '${id}'`));
      expect(await h.scalar('admin', `SELECT status FROM platform_subscriptions WHERE id = '${id}'`)).toBe('read_only');
      expect(await h.exec('app', inTenant(t, `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${randomUUID()}','active')`))).not.toBeNull();
    });
  });
});
