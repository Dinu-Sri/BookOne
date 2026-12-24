import { randomUUID } from 'node:crypto';
import { detector } from '../detector';
import { plant } from '../partner-fixtures';
import type { Harness } from '../pg-harness';
import { liveReseller } from '../reseller-fixtures';

/** CG-R14: what a reseller did for a client stays within what the company agreed (migration 114; design 11.10). */
let ref = '';

async function client(h: Harness, tenant: string, status: 'active' | 'ended' = 'active') {
  const r = await liveReseller(h);
  const id = randomUUID();
  await plant(
    h,
    `INSERT INTO platform_subscriptions(tenant_id,status) VALUES ('${tenant}','active');
     INSERT INTO reseller_links(id,tenant_id,partner_id,status,proposed_by,starts_on,started_on,manages,manages_at,ended_on,end_kind,end_reason,ended_by)
     VALUES ('${id}','${tenant}','${r.id}','${status}','x',current_date - 40,current_date - 40,${status === 'active'},now() - interval '40 days',
             ${status === 'active' ? 'NULL,NULL,NULL,NULL' : `current_date - 10,'left','x','x'`});
     UPDATE platform_subscriptions SET billing_owner = '${status === 'active' ? 'reseller' : 'direct'}', reseller_partner_id = ${status === 'active' ? `'${r.id}'` : 'NULL'} WHERE tenant_id = '${tenant}';`,
  );
  return { link: id, partner: r.id };
}
const off = (link: string, tenant: string, stored: boolean) =>
  `UPDATE tenants SET modules = '{"pos": ${stored}}' WHERE id = '${tenant}';
   INSERT INTO reseller_modules_off(id,link_id,tenant_id,module,off_by) VALUES ('${ref}','${link}','${tenant}','pos','x');`;
const person = (link: string, tenant: string, status: string, decided = 'NULL') =>
  `INSERT INTO tenant_roles(id,tenant_id,name,slug,template_key) VALUES ('${ref}','${tenant}','Cashier','cashier','cashier');
   INSERT INTO tenant_invites(id,tenant_id,email,role_id,token_hash,status,expires_at,partner_link_id,requested_by,decided_by)
   VALUES ('${ref}','${tenant}','ann@client.test','${ref}','${ref}','${status}',now() + interval '7 days','${link}','x',${decided});`;
const ticket = (tenant: string, partner: string) =>
  `INSERT INTO support_tickets(id,tenant_id,partner_id,handler,raised_by_kind,raised_by,category,subject,description,status,fix_due,created_at,updated_at)
   VALUES ('${ref}','${tenant}','${partner}','partner','company','x','how_to','Help','Help','open',now(),now() - interval '3 days',now() - interval '3 days');`;
const found = (kind: string) => () => [{ subject: { kind, ref }, difference: null }];

detector('CG-R14', [
  {
    name: 'accepts a module left out, a person waiting for the company, one it approved, and a ticket with the reseller',
    plant: async (h, c) => {
      ref = randomUUID();
      const l = await client(h, c.tenant);
      await plant(h, `${off(l.link, c.tenant, false)}${person(l.link, c.tenant, 'requested')}${ticket(c.tenant, l.partner)}`);
      ref = randomUUID();
      await plant(h, person(l.link, c.tenant, 'pending', `(SELECT id FROM users LIMIT 1)`).replaceAll('ann@', 'bob@'));
    },
    expect: () => [],
  },
  {
    name: 'finds a module still off after the reseller left',
    plant: async (h, c) => {
      ref = randomUUID();
      await plant(h, off((await client(h, c.tenant, 'ended')).link, c.tenant, false));
    },
    expect: found('module'),
  },
  {
    name: 'finds a person who joined without the company approving',
    plant: async (h, c) => {
      ref = randomUUID();
      await plant(h, person((await client(h, c.tenant)).link, c.tenant, 'accepted'));
    },
    expect: found('person'),
  },
  {
    name: 'finds an add-on the reseller did not add',
    plant: async (h, c) => {
      ref = randomUUID();
      await client(h, c.tenant);
      await plant(h, `INSERT INTO platform_subscription_items(id,subscription_id,product_code,related_tenant_id) SELECT '${ref}', id, 'extra_website', tenant_id FROM platform_subscriptions WHERE tenant_id = '${c.tenant}';`);
    },
    expect: found('addon'),
  },
  {
    name: 'finds a ticket left with a reseller that is gone',
    plant: async (h, c) => {
      ref = randomUUID();
      await plant(h, ticket(c.tenant, (await client(h, c.tenant, 'ended')).partner));
    },
    expect: found('ticket'),
  },
]);
