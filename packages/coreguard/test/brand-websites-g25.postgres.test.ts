/** Guard G25 (migration 089): brand websites keep their brand, channel and addresses (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 6, 10). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const T = 'f2500000-0000-0000-0000-000000000001';
const OTHER = 'f2500000-0000-0000-0000-000000000002';
const U = 'f2500000-0000-0000-0000-000000000003';
const BRAND_A = 'f2500000-0000-0000-0000-000000000011';
const BRAND_B = 'f2500000-0000-0000-0000-000000000012';
const BRAND_X = 'f2500000-0000-0000-0000-000000000013';
const LOC_A = 'f2500000-0000-0000-0000-000000000021';
const LOC_B = 'f2500000-0000-0000-0000-000000000022';
const LOC_SHARED = 'f2500000-0000-0000-0000-000000000023';
const LOC_X = 'f2500000-0000-0000-0000-000000000024';
const G25 = /COREGUARD G25/;

let n = 0;
const id = () => `f2510000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;

/** Run as the app role inside one company, as every BookOne request does. */
const inTenant = (tenant: string, sql: string) => `BEGIN; SET LOCAL app.current_tenant_id = '${tenant}'; ${sql}; COMMIT;`;

const channel = (o: { id?: string; tenant?: string; kind?: string; brand?: string | null; location?: string | null } = {}) =>
  `INSERT INTO commerce_connections(id,tenant_id,name,kind,location_id,brand_id) VALUES ('${o.id ?? id()}','${o.tenant ?? T}','Shop',
     '${o.kind ?? 'bookone_site'}',${o.location === null ? 'NULL' : `'${o.location ?? LOC_A}'`},${o.brand === null ? 'NULL' : `'${o.brand ?? BRAND_A}'`})`;

const site = (o: { id?: string; tenant?: string; brand?: string; connection: string; name?: string; status?: string }) =>
  `INSERT INTO storefront_sites(id,tenant_id,brand_id,connection_id,site_name,display_name,status) VALUES ('${o.id ?? id()}','${o.tenant ?? T}',
     '${o.brand ?? BRAND_A}','${o.connection}','${o.name ?? `shop-${n}`}','Brand A','${o.status ?? 'draft'}')`;

const host = (o: { id?: string; tenant?: string; site: string; host: string; status?: string; primary?: boolean }) =>
  `INSERT INTO storefront_site_hosts(id,tenant_id,site_id,host,kind,status,is_primary) VALUES ('${o.id ?? id()}','${o.tenant ?? T}','${o.site}',
     '${o.host}','subdomain','${o.status ?? 'active'}',${o.primary ? 'true' : 'false'})`;

describe.skipIf(!runPostgres)('G25 brand websites', () => {
  let h: Harness;

  /** Close brand A's open website (one per brand). */
  const closeOpen = () => must(h, 'app', inTenant(T, `UPDATE storefront_sites SET status = 'closed' WHERE brand_id = '${BRAND_A}' AND status <> 'closed'`));

  /** Run one query as the app role inside a company. */
  async function asTenant(tenant: string, query: string): Promise<string> {
    const sql = h.connect('app');
    try {
      const rows = await sql.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL app.current_tenant_id = '${tenant}'`);
        return tx.unsafe(query);
      });
      const first = (rows as unknown as Array<Record<string, unknown>>)[0];
      return first ? String(Object.values(first)[0]) : '';
    } finally {
      await sql.end({ timeout: 5 });
    }
  }

  /** A website of brand A on its own channel (draft unless said), after closing brand A's open one. */
  async function newSite(o: { name?: string; status?: string } = {}): Promise<{ conn: string; site: string }> {
    await closeOpen();
    const conn = id();
    const s = id();
    await must(h, 'app', inTenant(T, `${channel({ id: conn })}; ${site({ id: s, connection: conn, name: o.name, status: o.status })}`));
    return { conn, site: s };
  }

  beforeAll(async () => {
    h = await createHarness('websites089'); // runs 089 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users VALUES ('${U}');
       INSERT INTO tenants(id,name,modules) VALUES ('${T}','Company','{}'),('${OTHER}','Other','{}');
       INSERT INTO brands(id,tenant_id,name) VALUES ('${BRAND_A}','${T}','A'),('${BRAND_B}','${T}','B'),('${BRAND_X}','${OTHER}','X');
       INSERT INTO locations(id,tenant_id,name,brand_id) VALUES ('${LOC_A}','${T}','Shop A','${BRAND_A}'),('${LOC_B}','${T}','Shop B','${BRAND_B}'),
         ('${LOC_SHARED}','${T}','Store room',NULL),('${LOC_X}','${OTHER}','Other shop','${BRAND_X}');`,
    );
  });
  afterAll(async () => {
    await h?.drop();
  });

  describe('a channel of a brand uses a location of that brand', () => {
    it('accepts brand A at brand A’s location, and a channel without a brand anywhere', async () => {
      expect(await h.exec('app', inTenant(T, channel()))).toBeNull();
      expect(await h.exec('app', inTenant(T, channel({ kind: 'woocommerce', brand: null, location: LOC_SHARED })))).toBeNull();
      expect(await h.exec('app', inTenant(T, channel({ kind: 'woocommerce', brand: null, location: LOC_B })))).toBeNull();
    });
    it('refuses brand A at brand B’s location or at a location without a brand', async () => {
      expect(await h.exec('app', inTenant(T, channel({ location: LOC_B })))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, channel({ location: LOC_SHARED })))).toMatch(G25);
    });
    it("refuses another company's brand", async () => {
      expect(await h.exec('app', inTenant(T, channel({ brand: BRAND_X, location: null })))).toMatch(G25);
    });
    it('refuses moving a channel of a brand to another brand’s location', async () => {
      const conn = id();
      await must(h, 'app', inTenant(T, channel({ id: conn })));
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_connections SET location_id = '${LOC_B}' WHERE id = '${conn}'`))).toMatch(G25);
    });
    it('sets a channel’s brand only before its first posted order', async () => {
      const conn = id();
      await must(h, 'app', inTenant(T, channel({ id: conn, kind: 'woocommerce', brand: null })));
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_connections SET brand_id = '${BRAND_A}' WHERE id = '${conn}'`))).toBeNull();
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_connections SET brand_id = NULL WHERE id = '${conn}'`))).toBeNull();
      await must(
        h,
        'app',
        inTenant(T, `INSERT INTO commerce_orders(tenant_id,connection_id,external_id,document_id) VALUES ('${T}','${conn}','W-1','${id()}')`),
      );
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_connections SET brand_id = '${BRAND_A}' WHERE id = '${conn}'`))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_connections SET name = 'Shop 2' WHERE id = '${conn}'`))).toBeNull();
    });
    it('refuses changing the brand of a location a channel of a brand uses', async () => {
      const loc = id();
      await must(h, 'admin', `INSERT INTO locations(id,tenant_id,name,brand_id) VALUES ('${loc}','${T}','Kiosk','${BRAND_A}')`);
      await must(h, 'app', inTenant(T, channel({ location: loc })));
      expect(await h.exec('app', inTenant(T, `UPDATE locations SET brand_id = '${BRAND_B}' WHERE id = '${loc}'`))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, `UPDATE locations SET name = 'Kiosk 2' WHERE id = '${loc}'`))).toBeNull();
    });
  });

  describe('a website', () => {
    it('is accepted on a BookOne website channel of its brand', async () => {
      const { site: s } = await newSite();
      expect(await h.scalar('admin', `SELECT status FROM storefront_sites WHERE id = '${s}'`)).toBe('draft');
    });
    it('is refused on another kind of channel, for another brand, or on a channel without a location', async () => {
      const woo = id();
      await must(h, 'app', inTenant(T, channel({ id: woo, kind: 'woocommerce' })));
      expect(await h.exec('app', inTenant(T, site({ connection: woo })))).toMatch(G25);
      const conn = id();
      await must(h, 'app', inTenant(T, channel({ id: conn })));
      expect(await h.exec('app', inTenant(T, site({ connection: conn, brand: BRAND_B })))).toMatch(G25);
      const bare = id();
      await must(h, 'app', inTenant(T, channel({ id: bare, location: null })));
      expect(await h.exec('app', inTenant(T, site({ connection: bare })))).toMatch(G25);
    });
    it('keeps its brand and channel, and its channel keeps its brand', async () => {
      const { conn, site: s } = await newSite();
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_sites SET brand_id = '${BRAND_B}' WHERE id = '${s}'`))).toMatch(G25);
      const other = id();
      await must(h, 'app', inTenant(T, channel({ id: other })));
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_sites SET connection_id = '${other}' WHERE id = '${s}'`))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_connections SET brand_id = NULL WHERE id = '${conn}'`))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_connections SET kind = 'woocommerce' WHERE id = '${conn}'`))).toMatch(G25);
    });
    it('goes live and pauses, and stays closed once closed', async () => {
      const { site: s } = await newSite();
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_sites SET status = 'live', published_at = now() WHERE id = '${s}'`))).toBeNull();
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_sites SET status = 'paused' WHERE id = '${s}'`))).toBeNull();
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_sites SET status = 'closed' WHERE id = '${s}'`))).toBeNull();
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_sites SET status = 'live' WHERE id = '${s}'`))).toMatch(G25);
    });
    it('is never deleted', async () => {
      const { site: s } = await newSite();
      expect(await h.exec('app', inTenant(T, `DELETE FROM storefront_sites WHERE id = '${s}'`))).toMatch(G25);
    });
    it('is one open website per brand, and a site name is taken once across BookOne', async () => {
      await newSite({ name: 'brand-a' });
      const conn = id();
      await must(h, 'app', inTenant(T, channel({ id: conn })));
      expect(await h.exec('app', inTenant(T, site({ connection: conn, name: 'brand-a-two' })))).toMatch(/storefront_sites_brand_open_uq/);
      const xConn = id();
      await must(h, 'app', inTenant(OTHER, channel({ id: xConn, tenant: OTHER, brand: BRAND_X, location: LOC_X })));
      expect(await h.exec('app', inTenant(OTHER, site({ tenant: OTHER, brand: BRAND_X, connection: xConn, name: 'brand-a' })))).toMatch(
        /storefront_sites_name_uq/,
      );
    });
    it('frees its brand and name when closed', async () => {
      const { site: s } = await newSite({ name: 'closing-shop' });
      await must(h, 'app', inTenant(T, `UPDATE storefront_sites SET status = 'closed' WHERE id = '${s}'`));
      const conn = id();
      await must(h, 'app', inTenant(T, channel({ id: conn })));
      expect(await h.exec('app', inTenant(T, site({ connection: conn, name: 'closing-shop' })))).toBeNull();
    });
    it('refuses a site name that is not 3–40 lower-case letters, digits and single hyphens', async () => {
      for (const bad of ['ab', 'Brand', '-shop', 'shop-', 'my--shop', 'my_shop', 'a'.repeat(41)]) {
        const conn = id();
        await closeOpen();
        await must(h, 'app', inTenant(T, channel({ id: conn })));
        // 41 characters stops at the column's length before the check.
        expect(await h.exec('app', inTenant(T, site({ connection: conn, name: bad }))), bad).toMatch(/storefront_sites_name_ck|too long/);
      }
    });
    it("is visible only to its own company", async () => {
      expect(await asTenant(T, `SELECT count(*) FROM storefront_sites WHERE tenant_id = '${T}'`)).not.toBe('0');
      expect(await asTenant(OTHER, `SELECT count(*) FROM storefront_sites WHERE tenant_id = '${T}'`)).toBe('0');
      expect(await asTenant(OTHER, `SELECT count(*) FROM storefront_site_hosts WHERE tenant_id = '${T}'`)).toBe('0');
    });
  });

  describe('a website address', () => {
    async function liveSite(): Promise<string> {
      const { site: s } = await newSite({ status: 'live' });
      return s;
    }

    it("is refused for another company's website", async () => {
      const s = await liveSite();
      expect(await h.exec('app', inTenant(OTHER, host({ tenant: OTHER, site: s, host: 'stolen.bookone.lk' })))).toMatch(G25);
    });
    it('is taken once while not removed, and kept when removed', async () => {
      const s = await liveSite();
      const a = id();
      await must(h, 'app', inTenant(T, host({ id: a, site: s, host: 'shop-one.bookone.lk' })));
      expect(await h.exec('app', inTenant(T, host({ site: s, host: 'shop-one.bookone.lk' })))).toMatch(/storefront_site_hosts_host_uq/);
      await must(h, 'app', inTenant(T, `UPDATE storefront_site_hosts SET status = 'removed' WHERE id = '${a}'`));
      expect(await h.exec('app', inTenant(T, host({ site: s, host: 'shop-one.bookone.lk' })))).toBeNull();
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_site_hosts SET status = 'active' WHERE id = '${a}'`))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, `DELETE FROM storefront_site_hosts WHERE id = '${a}'`))).toMatch(G25);
    });
    it('keeps its host and website', async () => {
      const s = await liveSite();
      const a = id();
      await must(h, 'app', inTenant(T, host({ id: a, site: s, host: 'keep.bookone.lk' })));
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_site_hosts SET host = 'other.bookone.lk' WHERE id = '${a}'`))).toMatch(G25);
    });
    it('has one primary per website', async () => {
      const s = await liveSite();
      await must(h, 'app', inTenant(T, host({ site: s, host: 'p1.bookone.lk', primary: true })));
      expect(await h.exec('app', inTenant(T, host({ site: s, host: 'www.p1.lk', primary: true })))).toMatch(/storefront_site_hosts_primary_uq/);
    });
    it('moves to a new base domain by adding the new address and removing the old one, never by editing it', async () => {
      const { conn, site: s } = await newSite({ status: 'live', name: 'moving-shop' });
      const old = id();
      const next = id();
      await must(h, 'app', inTenant(T, host({ id: old, site: s, host: 'moving-shop.bookone.lk', primary: true })));
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_site_hosts SET host = 'moving-shop.clossyan.com' WHERE id = '${old}'`))).toMatch(G25);
      // The order the app uses: add the new address, remove the old one, then make the new one primary.
      await must(h, 'app', inTenant(T, host({ id: next, site: s, host: 'moving-shop.clossyan.com' })));
      await must(h, 'app', inTenant(T, `UPDATE storefront_site_hosts SET status = 'removed', is_primary = false WHERE id = '${old}'`));
      await must(h, 'app', inTenant(T, `UPDATE storefront_site_hosts SET is_primary = true WHERE id = '${next}'`));
      expect(await h.scalar('app', `SELECT connection_id::text FROM storefront_resolve_host('moving-shop.clossyan.com')`)).toBe(conn);
      expect(await h.scalar('app', `SELECT count(*) FROM storefront_resolve_host('moving-shop.bookone.lk')`)).toBe('0');
      expect(await asTenant(T, `SELECT count(*) FROM storefront_site_hosts WHERE site_id = '${s}'`)).toBe('2');
    });
    it('is lower case', async () => {
      const s = await liveSite();
      expect(await h.exec('app', inTenant(T, host({ site: s, host: 'Shop.bookone.lk' })))).toMatch(/storefront_site_hosts_host_ck/);
    });
  });

  describe('storefront_resolve_host', () => {
    it('returns tenant, website and channel of a live or paused website on an active address, and nothing else', async () => {
      const { conn, site: s } = await newSite({ status: 'live' });
      await must(h, 'app', inTenant(T, `${host({ site: s, host: 'resolve.bookone.lk' })}; ${host({ site: s, host: 'pending.bookone.lk', status: 'pending' })}`));
      // Any login can call it without a company set; it returns only the three ids (checked below).
      expect(await h.scalar('app', `SELECT tenant_id || ',' || site_id || ',' || connection_id FROM storefront_resolve_host('RESOLVE.bookone.lk')`)).toBe(
        `${T},${s},${conn}`,
      );
      expect(await h.scalar('app', `SELECT count(*) FROM storefront_resolve_host('pending.bookone.lk')`)).toBe('0');
      expect(await h.scalar('app', `SELECT count(*) FROM storefront_resolve_host('nowhere.bookone.lk')`)).toBe('0');
      await must(h, 'app', inTenant(T, `UPDATE storefront_sites SET status = 'paused' WHERE id = '${s}'`));
      expect(await h.scalar('app', `SELECT count(*) FROM storefront_resolve_host('resolve.bookone.lk')`)).toBe('1');
      await must(h, 'app', inTenant(T, `UPDATE storefront_sites SET status = 'closed' WHERE id = '${s}'`));
      expect(await h.scalar('app', `SELECT count(*) FROM storefront_resolve_host('resolve.bookone.lk')`)).toBe('0');
      expect(
        await h.scalar('admin', `SELECT pg_get_function_result('storefront_resolve_host(text)'::regprocedure)`),
      ).toBe('TABLE(tenant_id uuid, site_id uuid, connection_id uuid)');
    });
    it('reports whether a site name is taken, across companies, without showing whose', async () => {
      await newSite({ name: 'taken-name' });
      expect(await asTenant(OTHER, `SELECT storefront_site_name_taken('Taken-Name')::text`)).toBe('true');
      expect(await h.scalar('app', `SELECT storefront_site_name_taken('free-name')::text`)).toBe('false');
    });
  });

  describe('card payments (migration 124)', () => {
    const channelId = id();
    const gateway = (s: string, more: { tenant?: string; channel?: string } = {}) =>
      `INSERT INTO storefront_gateways(tenant_id,site_id,merchant_id,secret_enc,secret_tail,channel_id) VALUES ('${more.tenant ?? T}','${s}','1210000','x','tail','${more.channel ?? channelId}')`;
    const payment = (s: string, order: string, ref: string, amount = '100.00') =>
      `INSERT INTO storefront_payments(tenant_id,site_id,order_id,payment_ref,amount,currency,sandbox) VALUES ('${T}','${s}','${order}','${ref}',${amount},'LKR',false)`;
    const orderOf = async (conn: string) => {
      const order = id();
      await must(h, 'app', inTenant(T, `INSERT INTO commerce_orders(id,tenant_id,connection_id,external_id) VALUES ('${order}','${T}','${conn}','PAY-${order.slice(-4)}')`));
      return order;
    };
    beforeAll(async () => {
      const clearing = id();
      await must(
        h,
        'admin',
        `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${clearing}','${T}','1210','PayHere clearing','asset','debit');
         INSERT INTO settlement_channels(id,tenant_id,kind,name,clearing_account_id,fee_account_id,starts_on) VALUES ('${channelId}','${T}','gateway','PayHere','${clearing}','${clearing}','2026-01-01');`,
      );
    });
    it('a gateway stays with its website and company, and is never deleted', async () => {
      const { site: s } = await newSite();
      const { site: other } = await newSite();
      expect(await h.exec('app', inTenant(OTHER, gateway(s, { tenant: OTHER })))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, gateway(s, { channel: id() })))).toMatch(G25);
      await must(h, 'app', inTenant(T, gateway(s)));
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_gateways SET site_id = '${other}' WHERE site_id = '${s}'`))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, `DELETE FROM storefront_gateways WHERE site_id = '${s}'`))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_gateways SET enabled = false WHERE site_id = '${s}'`))).toBeNull();
      expect(await asTenant(OTHER, `SELECT count(*) FROM storefront_gateways`)).toBe('0');
    });
    it('a payment names an order of its website, keeps what was signed and is recorded once', async () => {
      const a = await newSite({ status: 'live' });
      const orderA = await orderOf(a.conn);
      const b = await newSite({ status: 'live' });
      expect(await h.exec('app', inTenant(T, payment(b.site, orderA, 'PH-9')))).toMatch(G25);
      await must(h, 'app', inTenant(T, payment(a.site, orderA, 'PH-1')));
      expect(await h.exec('app', inTenant(T, payment(a.site, orderA, 'PH-1')))).toMatch(/storefront_payments_ref_uq/);
      expect(await h.exec('app', inTenant(T, payment(a.site, orderA, 'PH-0', '0')))).toMatch(/storefront_payments_amount_ck/);
      for (const change of [`amount = 1`, `sandbox = true`, `payment_ref = 'X'`]) {
        expect(await h.exec('app', inTenant(T, `UPDATE storefront_payments SET ${change} WHERE payment_ref = 'PH-1'`)), change).toMatch(G25);
      }
      expect(await h.exec('app', inTenant(T, `DELETE FROM storefront_payments WHERE payment_ref = 'PH-1'`))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, `UPDATE storefront_payments SET outcome = 'booked' WHERE payment_ref = 'PH-1'`))).toBeNull();
      expect(await h.scalar('app', `SELECT tenant_id || ',' || site_id FROM storefront_payment_order('${orderA}')`)).toBe(`${T},${a.site}`);
      expect(await h.scalar('app', `SELECT count(*) FROM storefront_payment_order('${id()}')`)).toBe('0');
    });
    it('lists only own addresses whose turn it is', async () => {
      const { site: s } = await newSite({ status: 'live' });
      const [due, fresh] = [id(), id()];
      const own = (x: string, name: string, cf: string, checked: string) =>
        `INSERT INTO storefront_site_hosts(id,tenant_id,site_id,host,kind,status,cloudflare_hostname_id,last_check_at) VALUES ('${x}','${T}','${s}','${name}','custom','pending','${cf}',${checked})`;
      await must(h, 'app', inTenant(T, `${own(due, 'www.due.lk', 'cf1', 'NULL')}; ${own(fresh, 'www.fresh.lk', 'cf2', 'now()')}`));
      expect(await h.scalar('app', `SELECT string_agg(host_id::text, ',') FROM storefront_hosts_due()`)).toBe(due);
    });
  });

  describe("an order's price quote", () => {
    it('is written once and never changed', async () => {
      const conn = id();
      const order = id();
      await must(
        h,
        'app',
        inTenant(T, `${channel({ id: conn })}; INSERT INTO commerce_orders(id,tenant_id,connection_id,external_id) VALUES ('${order}','${T}','${conn}','Q-1')`),
      );
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_orders SET quote_json = '{"total":"10.00"}' WHERE id = '${order}'`))).toBeNull();
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_orders SET status = 'review' WHERE id = '${order}'`))).toBeNull();
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_orders SET quote_json = '{"total":"9.00"}' WHERE id = '${order}'`))).toMatch(G25);
      expect(await h.exec('app', inTenant(T, `UPDATE commerce_orders SET quote_json = NULL WHERE id = '${order}'`))).toMatch(G25);
    });
  });
});
