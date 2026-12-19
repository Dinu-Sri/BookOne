/** Migration 100: a website's own pages and pictures stay inside its company and on its website (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 18). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const T = 'f1000000-0000-0000-0000-000000000001';
const OTHER = 'f1000000-0000-0000-0000-000000000002';
const BRAND = 'f1000000-0000-0000-0000-000000000011';
const BRAND_X = 'f1000000-0000-0000-0000-000000000012';
const BRAND_B = 'f1000000-0000-0000-0000-000000000013';
const CONN = 'f1000000-0000-0000-0000-000000000021';
const CONN_X = 'f1000000-0000-0000-0000-000000000022';
const CONN_B = 'f1000000-0000-0000-0000-000000000023';
const LOC = 'f1000000-0000-0000-0000-000000000041';
const LOC_B = 'f1000000-0000-0000-0000-000000000042';
const LOC_X = 'f1000000-0000-0000-0000-000000000043';
const SITE = 'f1000000-0000-0000-0000-000000000031';
const SITE_X = 'f1000000-0000-0000-0000-000000000032';
const SITE_B = 'f1000000-0000-0000-0000-000000000033';
const DOC = `'{"v":1,"blocks":[{"type":"p","runs":[{"text":"Hello"}]}]}'::jsonb`;

let n = 0;
const id = () => `f1010000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;

/** Run as the app role inside one company, as every BookOne request does. */
const inTenant = (tenant: string, sql: string) => `BEGIN; SET LOCAL app.current_tenant_id = '${tenant}'; ${sql}; COMMIT;`;

const page = (o: { id?: string; tenant?: string; site?: string; slug?: string; status?: string; placement?: string; body?: string }) =>
  `INSERT INTO storefront_pages(id,tenant_id,site_id,slug,title,status,placement,body) VALUES ('${o.id ?? id()}','${o.tenant ?? T}',
     '${o.site ?? SITE}','${o.slug ?? `page-${n}`}','A page','${o.status ?? 'published'}','${o.placement ?? 'footer'}',${o.body ?? DOC})`;

const media = (o: { id?: string; tenant?: string; site?: string }) =>
  `INSERT INTO storefront_media(id,tenant_id,site_id,storage_key,width,height) VALUES ('${o.id ?? id()}','${o.tenant ?? T}','${o.site ?? SITE}',
     'tenants/${o.tenant ?? T}/websites/x.webp',800,600)`;

describe.skipIf(!runPostgres)('website pages and pictures (migration 100)', () => {
  let h: Harness;

  /** Count rows the app role can see inside a company. */
  async function countAs(tenant: string, table: string): Promise<number> {
    const sql = h.connect('app');
    try {
      const rows = await sql.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL app.current_tenant_id = '${tenant}'`);
        return tx.unsafe(`SELECT count(*)::int AS c FROM ${table}`);
      });
      return Number((rows as unknown as Array<{ c: number }>)[0]?.c ?? 0);
    } finally {
      await sql.end({ timeout: 5 });
    }
  }

  beforeAll(async () => {
    h = await createHarness('websitepages100'); // runs 100 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO tenants(id,name,modules) VALUES ('${T}','Company','{}'),('${OTHER}','Other','{}');
       INSERT INTO brands(id,tenant_id,name) VALUES ('${BRAND}','${T}','A'),('${BRAND_B}','${T}','B'),('${BRAND_X}','${OTHER}','X');
       INSERT INTO locations(id,tenant_id,name,brand_id) VALUES ('${LOC}','${T}','Shop A','${BRAND}'),('${LOC_B}','${T}','Shop B','${BRAND_B}'),
         ('${LOC_X}','${OTHER}','Shop X','${BRAND_X}');
       INSERT INTO commerce_connections(id,tenant_id,name,kind,brand_id,location_id) VALUES ('${CONN}','${T}','Shop','bookone_site','${BRAND}','${LOC}'),
         ('${CONN_B}','${T}','Shop B','bookone_site','${BRAND_B}','${LOC_B}'),('${CONN_X}','${OTHER}','Other','bookone_site','${BRAND_X}','${LOC_X}');
       INSERT INTO storefront_sites(id,tenant_id,brand_id,connection_id,site_name,display_name) VALUES
         ('${SITE}','${T}','${BRAND}','${CONN}','shop-a','A'),('${SITE_B}','${T}','${BRAND_B}','${CONN_B}','shop-b','B'),
         ('${SITE_X}','${OTHER}','${BRAND_X}','${CONN_X}','shop-x','X');`,
    );
  });
  afterAll(async () => {
    await h?.drop();
  });

  it('keeps a page and a picture on a website of the same company', async () => {
    await must(h, 'app', inTenant(T, `${page({ slug: 'our-story' })}; ${media({})}`));
    expect(await h.exec('app', inTenant(T, page({ site: SITE_X, slug: 'sneaky' })))).toMatch(/website|site/i);
    expect(await h.exec('app', inTenant(T, media({ site: SITE_X })))).toMatch(/website|site/i);
  });

  it('shows each company only its own pages and pictures', async () => {
    await must(h, 'app', inTenant(OTHER, `${page({ tenant: OTHER, site: SITE_X, slug: 'about-x' })}; ${media({ tenant: OTHER, site: SITE_X })}`));
    expect(await countAs(T, 'storefront_pages')).toBe(1);
    expect(await countAs(OTHER, 'storefront_pages')).toBe(1);
    expect(await countAs(T, 'storefront_media')).toBe(1);
    // Writing a row for another company is refused by row-level security.
    expect(await h.exec('app', inTenant(T, page({ tenant: OTHER, site: SITE_X, slug: 'into-other' })))).not.toBeNull();
  });

  it('allows one live page per address on a website, and the same address on another website', async () => {
    const first = id();
    await must(h, 'app', inTenant(T, page({ id: first, slug: 'size-guide' })));
    expect(await h.exec('app', inTenant(T, page({ slug: 'size-guide' })))).toMatch(/unique|duplicate/i);
    await must(h, 'app', inTenant(T, page({ site: SITE_B, slug: 'size-guide' })));
    // A removed page frees its address.
    await must(h, 'app', inTenant(T, `UPDATE storefront_pages SET voided_at = now() WHERE id = '${first}'`));
    await must(h, 'app', inTenant(T, page({ slug: 'size-guide' })));
  });

  it('refuses bad addresses, statuses, placements and oversized bodies', async () => {
    expect(await h.exec('app', inTenant(T, page({ slug: 'Bad Slug' })))).not.toBeNull();
    expect(await h.exec('app', inTenant(T, page({ status: 'live' })))).not.toBeNull();
    expect(await h.exec('app', inTenant(T, page({ placement: 'sidebar' })))).not.toBeNull();
    const big = `jsonb_build_object('v',1,'blocks',jsonb_build_array(jsonb_build_object('type','p','runs',jsonb_build_array(jsonb_build_object('text',(SELECT string_agg(md5(i::text), '') FROM generate_series(1, 14000) i))))))`;
    expect(await h.exec('app', inTenant(T, page({ body: big })))).not.toBeNull();
  });

  it('never deletes a page or picture and never moves one to another website or company', async () => {
    const p = id();
    const m = id();
    await must(h, 'app', inTenant(T, `${page({ id: p, slug: 'faq' })}; ${media({ id: m })}`));
    expect(await h.exec('app', inTenant(T, `DELETE FROM storefront_pages WHERE id = '${p}'`))).toMatch(/remove|delete|void/i);
    expect(await h.exec('app', inTenant(T, `DELETE FROM storefront_media WHERE id = '${m}'`))).toMatch(/remove|delete|void/i);
    expect(await h.exec('app', inTenant(T, `UPDATE storefront_pages SET site_id = '${SITE_B}' WHERE id = '${p}'`))).toMatch(/website|site/i);
    expect(await h.exec('app', inTenant(T, `UPDATE storefront_media SET site_id = '${SITE_B}' WHERE id = '${m}'`))).toMatch(/website|site/i);
    // Ordinary edits still work.
    await must(h, 'app', inTenant(T, `UPDATE storefront_pages SET title = 'Questions', status = 'draft', sort_order = 5 WHERE id = '${p}'`));
  });
});
