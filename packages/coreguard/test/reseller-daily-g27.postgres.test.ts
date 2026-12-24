/**
 * The reseller's daily work (migration 114, docs/PARTNER_PROGRAMME_DESIGN.md 11.10): what the company agreed to, the package,
 * add-ons, people and tickets. Guards G26 part 6 and G27: a reseller manages its client from outside and never gets into the books.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { liveReferrer, plant } from './partner-fixtures';
import { createHarness, runPostgres, type Harness } from './pg-harness';
import { liveReseller } from './reseller-fixtures';
import { clientCompany, link as supportLink, liveSupportPartner, messageSql, ticket, ticketSql, type ClientCompany } from './support-fixtures';

const G26 = /COREGUARD G26/;
const G27 = /COREGUARD G27/;
type Reseller = { id: string; owner: string };

describe.skipIf(!runPostgres)("a reseller's daily work (114)", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness('reseller114', ['sentinel_tables.sql']);
  }, 180_000);
  afterAll(() => h?.drop());

  const one = (sql: string) => h.scalar('admin', sql);
  const run = (sql: string) => h.exec('admin', sql);
  /** A company billed by a live reseller that manages it. */
  async function managed() {
    const r = await liveReseller(h);
    const c = await clientCompany(h);
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${c.tenant}','active');
      INSERT INTO reseller_links(id,tenant_id,partner_id,proposed_by) VALUES ('${id}','${c.tenant}','${r.id}','${r.owner}')`);
    expect(await one(`SELECT reseller_link_accept('${id}','${c.owner}')`)).toBe('active');
    return { r, c, id };
  }
  const base = `'{"sales":true,"purchase":true,"inventory":true,"pos":true,"rental":false,"assets":false,"hr":false,"ai":false,"ecommerce":true}'::jsonb`;
  const setModule = (r: Reseller, tenant: string, module: string, on: boolean, by = r.owner) => `SELECT reseller_module_set('${r.id}','${tenant}','${by}','${module}',${on},${base})`;
  const moduleOf = (tenant: string, m: string) => one(`SELECT coalesce(modules ->> '${m}', '-') FROM tenants WHERE id = '${tenant}'`);
  const end = (id: string) => must(h, 'admin', `SELECT reseller_link_end('${id}','system','overdue','Not paid')`);
  const cashier = async (c: ClientCompany, key = 'cashier') => {
    const role = randomUUID();
    await must(h, 'admin', `INSERT INTO tenant_roles(id,tenant_id,name,slug,template_key) VALUES ('${role}','${c.tenant}','${key}','${key}-${role.slice(0, 4)}','${key}')`);
    return role;
  };
  const askSql = (o: { id: string; tenant: string; link: string; by: string; role: string; email?: string; status?: string }) =>
    `INSERT INTO tenant_invites(id,tenant_id,email,role_id,token_hash,status,expires_at,partner_link_id,requested_by)
     VALUES ('${o.id}','${o.tenant}','${o.email ?? `p-${o.id.slice(0, 8)}@client.test`}','${o.role}','${o.id}','${o.status ?? 'requested'}',now() + interval '7 days','${o.link}','${o.by}')`;

  describe('what the company agreed to', () => {
    it('is agreed by accepting, once, and never by the reseller', async () => {
      const { r, c, id } = await managed();
      expect(await one(`SELECT manages || ':' || (manages_by = '${c.owner}') FROM reseller_links WHERE id = '${id}'`)).toBe('true:true');
      expect(await run(`UPDATE reseller_links SET manages = false WHERE id = '${id}'`)).toMatch(G27);
      const other = await clientCompany(h);
      await must(h, 'admin', `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${other.tenant}','active')`);
      expect(await run(`INSERT INTO reseller_links(tenant_id,partner_id,proposed_by,manages) VALUES ('${other.tenant}','${r.id}','${r.owner}',true)`)).toMatch(G27);
    });
    it('does not hold for a link accepted before; the owner may agree later', async () => {
      const { r, c, id } = await managed();
      await plant(h, `UPDATE reseller_links SET manages = false, manages_by = NULL, manages_at = NULL WHERE id = '${id}';`);
      expect(await run(setModule(r, c.tenant, 'pos', false))).toMatch(G27);
      expect(await run(`UPDATE reseller_links SET manages = true, manages_by = '${c.viewer}' WHERE id = '${id}'`)).toMatch(G27);
      expect(await run(`UPDATE reseller_links SET manages = true, manages_by = '${c.admin}' WHERE id = '${id}'`)).toBeNull();
      expect(await run(setModule(r, c.tenant, 'pos', false))).toBeNull();
    });
    it('never opens the books: there is no access grant for a reseller admin', async () => {
      const { r, c } = await managed();
      expect(
        await run(`INSERT INTO access_grants(tenant_id,partner_id,purpose,role_id,ends_at,status,requested_by_kind,requested_by,granted_by)
          VALUES ('${c.tenant}','${r.id}','reseller_admin','${c.roles.viewer}',now() + interval '5 days','active','company','${c.owner}','${c.owner}')`),
      ).toMatch(/never inside its books/);
    });
  });

  describe('the package', () => {
    it('leaves a module out and adds it back, keeping the others, and records both', async () => {
      const { r, c, id } = await managed();
      expect(await run(setModule(r, c.tenant, 'pos', false))).toBeNull();
      expect(await one(`SELECT modules = (${base} || '{"pos":false}') FROM tenants WHERE id = '${c.tenant}'`)).toMatch(/^t/);
      expect(await run(setModule(r, c.tenant, 'pos', true))).toBeNull();
      expect(await moduleOf(c.tenant, 'pos')).toBe('true');
      expect(await one(`SELECT count(*) FROM reseller_modules_off WHERE tenant_id = '${c.tenant}' AND on_at IS NULL`)).toBe('0');
      expect(await one(`SELECT string_agg(what, '|' ORDER BY id) FROM reseller_client_events WHERE link_id = '${id}'`)).toBe('Left out of the package: pos|Added to the package: pos');
      expect(await run(`UPDATE reseller_client_events SET what = 'x' WHERE link_id = '${id}'`)).toMatch(G27);
      expect(await run(`DELETE FROM reseller_modules_off WHERE tenant_id = '${c.tenant}'`)).toMatch(G27);
    });
    it('is changed only by an owner or admin of this reseller, and never the AI module', async () => {
      const { r, c } = await managed();
      const stranger = await liveReseller(h);
      expect(await run(setModule(stranger, c.tenant, 'pos', false))).toMatch(G27);
      expect(await run(setModule(r, c.tenant, 'pos', false, stranger.owner))).toMatch(G27);
      expect(await run(setModule(r, c.tenant, 'ai', true))).toMatch(G27);
    });
    it('is not cut while a cashier has a shift open', async () => {
      const { r, c } = await managed();
      await must(h, 'admin', `INSERT INTO pos_shifts(tenant_id) VALUES ('${c.tenant}')`);
      expect(await run(setModule(r, c.tenant, 'pos', false))).toMatch(/shift open/);
    });
    it('is whole again when the link ends', async () => {
      const { r, c, id } = await managed();
      await must(h, 'admin', setModule(r, c.tenant, 'pos', false));
      await must(h, 'admin', setModule(r, c.tenant, 'inventory', false));
      await end(id);
      expect([await moduleOf(c.tenant, 'pos'), await moduleOf(c.tenant, 'inventory'), await moduleOf(c.tenant, 'rental')]).toEqual(['true', 'true', 'false']);
      expect(await run(setModule(r, c.tenant, 'pos', false))).toMatch(G27);
    });
  });

  describe('add-ons', () => {
    it('are added by the reseller, not by the company, and are on its bill at the wholesale price', async () => {
      const { r, c, id } = await managed();
      const extra = randomUUID();
      await must(h, 'admin', `INSERT INTO tenants(id,name) VALUES ('${extra}','Second shop')`);
      expect(await run(`SELECT platform_attach_extra_company('${c.tenant}','${extra}','${c.owner}')`)).toMatch(/its reseller adds/);
      expect(await run(`SELECT reseller_addon_add('${r.id}','${c.tenant}','${r.owner}','extra_company','${extra}')`)).toBeNull();
      expect(await run(`SELECT reseller_addon_add('${r.id}','${c.tenant}','${r.owner}','extra_website')`)).toBeNull();
      expect(await run(`SELECT reseller_addon_add('${r.id}','${c.tenant}','${r.owner}','ai_pack_small')`)).toMatch(G26);
      const month = `date_trunc('month', colombo_today()::timestamp)::date`;
      expect(await one(`SELECT string_agg(product_code || ':' || unit_price::numeric(14,0), ',' ORDER BY product_code) FROM reseller_charges('${r.id}', ${month})`)).toBe('extra_company:2500,extra_website:1650,licence:5000');
      // The extra company is managed too.
      expect(await run(setModule(r, extra, 'rental', true))).toBeNull();
      expect(await one(`SELECT reseller_client_link('${r.id}','${extra}') = '${id}'`)).toMatch(/^t/);
    });
    it('end only once they are not used', async () => {
      const { r, c } = await managed();
      const extra = randomUUID();
      await must(h, 'admin', `INSERT INTO tenants(id,name) VALUES ('${extra}','Second shop')`);
      const item = await one(`SELECT reseller_addon_add('${r.id}','${c.tenant}','${r.owner}','extra_company','${extra}')`);
      const site = await one(`SELECT reseller_addon_add('${r.id}','${c.tenant}','${r.owner}','extra_website')`);
      expect(await one(`SELECT company_website_slots('${c.tenant}')`)).toBe('2');
      expect(await run(`SELECT reseller_addon_end('${r.id}','${item}','${r.owner}')`)).toMatch(/while it is open/);
      expect(await run(`SELECT reseller_addon_end('${r.id}','${site}','${(await liveReseller(h)).owner}')`)).toMatch(G27);
      expect(await run(`SELECT reseller_addon_end('${r.id}','${site}','${r.owner}')`)).toBeNull();
      await must(h, 'admin', `UPDATE tenants SET status = 'archived' WHERE id = '${extra}'`);
      expect(await run(`SELECT reseller_addon_end('${r.id}','${item}','${r.owner}')`)).toBeNull();
    });
    it('stay as they were for a company that pays BookOne itself', async () => {
      const c = await clientCompany(h);
      const extra = randomUUID();
      await must(h, 'admin', `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${c.tenant}','active'); INSERT INTO tenants(id,name) VALUES ('${extra}','Second')`);
      expect(await run(`SELECT platform_attach_extra_company('${c.tenant}','${extra}','${c.owner}')`)).toBeNull();
    });
  });

  describe('people', () => {
    it('are asked for by the reseller and join only after the company approves', async () => {
      const { r, c, id } = await managed();
      const role = await cashier(c);
      const o = { id: randomUUID(), tenant: c.tenant, link: id, by: r.owner, role };
      expect(await run(askSql({ ...o, status: 'pending' }))).toMatch(G27);
      expect(await run(askSql(o))).toBeNull();
      expect(await run(`UPDATE tenant_invites SET status = 'accepted' WHERE id = '${o.id}'`)).toMatch(G27);
      expect(await run(`UPDATE tenant_invites SET status = 'pending' WHERE id = '${o.id}'`)).toMatch(G27);
      expect(await run(`UPDATE tenant_invites SET status = 'pending', decided_by = '${c.viewer}' WHERE id = '${o.id}'`)).toMatch(G27);
      expect(await run(`UPDATE tenant_invites SET email = 'someone@else.test', status = 'pending', decided_by = '${c.owner}' WHERE id = '${o.id}'`)).toMatch(G27);
      expect(await run(`UPDATE tenant_invites SET partner_link_id = NULL, status = 'pending' WHERE id = '${o.id}'`)).toMatch(G27);
      expect(await run(`UPDATE tenant_invites SET status = 'pending', decided_by = '${c.owner}' WHERE id = '${o.id}'`)).toBeNull();
      expect(await run(`UPDATE tenant_invites SET status = 'accepted', accepted_at = now() WHERE id = '${o.id}'`)).toBeNull();
    });
    it("are never the reseller's own people, an owner or admin, or someone who manages the team", async () => {
      const { r, c, id } = await managed();
      const role = await cashier(c);
      const mine = await one(`SELECT email FROM partner_members WHERE partner_id = '${r.id}' LIMIT 1`);
      const o = { tenant: c.tenant, link: id, by: r.owner };
      expect(await run(askSql({ ...o, id: randomUUID(), role, email: mine.toUpperCase() }))).toMatch(/own people/);
      expect(await run(askSql({ ...o, id: randomUUID(), role: c.roles.owner }))).toMatch(G27);
      expect(await run(askSql({ ...o, id: randomUUID(), role: c.roles.admin }))).toMatch(G27);
      const lead = await cashier(c, 'lead');
      await must(h, 'admin', `INSERT INTO tenant_role_permissions(tenant_id,role_id,permission_key,level) VALUES ('${c.tenant}','${lead}','team.people.write','write')`);
      expect(await run(askSql({ ...o, id: randomUUID(), role: lead }))).toMatch(/manages its team/);
      expect(await run(askSql({ ...o, id: randomUUID(), role, by: (await liveReferrer(h)).owner }))).toMatch(G27);
    });
    it('that wait when the link ends are not asked for any more', async () => {
      const { r, c, id } = await managed();
      const invite = randomUUID();
      await must(h, 'admin', askSql({ id: invite, tenant: c.tenant, link: id, by: r.owner, role: await cashier(c) }));
      await end(id);
      expect(await one(`SELECT status FROM tenant_invites WHERE id = '${invite}'`)).toBe('revoked');
    });
    it("leaves a company's own invitations alone", async () => {
      const c = await clientCompany(h);
      const sql = (status: string) => `INSERT INTO tenant_invites(tenant_id,email,role_id,token_hash,status,expires_at) VALUES ('${c.tenant}','x@client.test','${c.roles.admin}','${randomUUID()}','${status}',now())`;
      expect(await run(sql('pending'))).toBeNull();
      expect(await run(sql('requested'))).toMatch(G27);
    });
  });

  describe('a company the reseller creates', () => {
    async function created(r: Reseller) {
      const t = randomUUID();
      const role = randomUUID();
      const id = randomUUID();
      await must(h, 'admin', `INSERT INTO tenants(id,name,modules) VALUES ('${t}','New client','{"sales":true,"pos":false,"rental":false}'); INSERT INTO tenant_roles(id,tenant_id,name,slug,template_key) VALUES ('${role}','${t}','Owner','owner','owner');
        INSERT INTO platform_subscriptions(tenant_id,status,trial_ends_at) VALUES ('${t}','trial',now() + interval '40 days');
        INSERT INTO reseller_links(id,tenant_id,partner_id,proposed_by,created_company) VALUES ('${id}','${t}','${r.id}','${r.owner}',true)`);
      return { t, role, id };
    }
    it('invites its first owner, who accepts the reseller; the trial starts then', async () => {
      const r = await liveReseller(h);
      const n = await created(r);
      const invite = randomUUID();
      expect(await run(askSql({ id: invite, tenant: n.t, link: n.id, by: r.owner, role: n.role, status: 'pending' }))).toBeNull();
      const user = randomUUID();
      await must(h, 'admin', `INSERT INTO users(id,email) VALUES ('${user}','new-${user.slice(0, 8)}@client.test'); INSERT INTO tenant_memberships(tenant_id,user_id,role,primary_role_id) VALUES ('${n.t}','${user}','owner','${n.role}')`);
      expect(await one(`SELECT reseller_link_accept('${n.id}','${user}')`)).toBe('active');
      expect(await one(`SELECT status || ':' || round(extract(epoch FROM trial_ends_at - now()) / 86400) || ':' || billing_owner FROM platform_subscriptions WHERE tenant_id = '${n.t}'`)).toBe('trial:14:reseller');
      // What the reseller left out at the start comes back when the link ends; what no package had stays as it was.
      expect(await one(`SELECT string_agg(module, ',') FROM reseller_modules_off WHERE link_id = '${n.id}' AND on_at IS NULL`)).toBe('pos');
      // A second owner is not the reseller's to invite.
      expect(await run(askSql({ id: randomUUID(), tenant: n.t, link: n.id, by: r.owner, role: n.role, status: 'pending' }))).toMatch(G27);
    });
    it('is put away when its owner never joins', async () => {
      const r = await liveReseller(h);
      const n = await created(r);
      await must(h, 'admin', askSql({ id: randomUUID(), tenant: n.t, link: n.id, by: r.owner, role: n.role, status: 'pending' }));
      await must(h, 'admin', `UPDATE reseller_links SET status = 'withdrawn', ended_by = 'x', end_reason = 'Withdrawn.' WHERE id = '${n.id}'`);
      expect(await one(`SELECT t.status || ':' || (t.voided_at IS NOT NULL) || ':' || s.status || ':' || i.status FROM tenants t JOIN platform_subscriptions s ON s.tenant_id = t.id JOIN tenant_invites i ON i.tenant_id = t.id WHERE t.id = '${n.t}'`)).toBe('archived:true:cancelled:revoked');
    });
    it('is never a company that already has people', async () => {
      const r = await liveReseller(h);
      const c = await clientCompany(h);
      await must(h, 'admin', `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${c.tenant}','active')`);
      expect(await run(`INSERT INTO reseller_links(tenant_id,partner_id,proposed_by,created_company) VALUES ('${c.tenant}','${r.id}','${r.owner}',true)`)).toMatch(G27);
    });
  });

  describe('tickets', () => {
    const at = (t: string) => one(`SELECT handler || ':' || coalesce(partner_id::text, '-') FROM support_tickets WHERE id = '${t}'`);
    it('reach the reseller first, billing too, and complaints about it only BookOne', async () => {
      const { r, c } = await managed();
      expect(await at(await ticket(h, c))).toBe(`partner:${r.id}`);
      expect(await at(await ticket(h, c, { category: 'billing' }))).toBe(`partner:${r.id}`);
      expect(await at(await ticket(h, c, { category: 'partner' }))).toBe('bookone:-');
      expect(await one(`SELECT count(*) FROM partner_helped_companies('${r.id}')`)).toBe('1');
      expect(await run(ticketSql(c, { kind: 'partner', by: r.owner }))).toBeNull();
      expect(await run(messageSql(await ticket(h, c), 'partner', r.owner))).toBeNull();
    });
    it('go to BookOne when the link ends, and new ones too', async () => {
      const { c, id } = await managed();
      const t = await ticket(h, c);
      await end(id);
      expect(await at(t)).toBe('bookone:-');
      expect(await at(await ticket(h, c))).toBe('bookone:-');
    });
    it('leave a suspended reseller with the next run', async () => {
      const { r, c } = await managed();
      const t = await ticket(h, c);
      await must(h, 'admin', `UPDATE partner_roles SET status = 'suspended', decision_reason = 'Check' WHERE partner_id = '${r.id}' AND role = 'reseller'; SELECT reseller_tickets_home()`);
      expect(await at(t)).toBe('bookone:-');
    });
    it('still go to a support partner, whose billing questions go to BookOne', async () => {
      const c = await clientCompany(h);
      const p = await liveSupportPartner(h);
      await supportLink(h, c, p);
      expect(await at(await ticket(h, c))).toBe(`partner:${p.id}`);
      expect(await at(await ticket(h, c, { category: 'billing' }))).toBe('bookone:-');
      await must(h, 'admin', `SELECT reseller_tickets_home()`);
      expect(await one(`SELECT count(*) FROM support_tickets WHERE tenant_id = '${c.tenant}' AND partner_id = '${p.id}'`)).toBe('1');
    });
  });
});
