/** Support fixtures (migration 107): a live support partner, a company with its people, and BookOne operators. */
import { randomUUID } from 'node:crypto';
import { must } from './clean-company';
import { liveReferrer, plant } from './partner-fixtures';
import type { Harness } from './pg-harness';

/** A live referrer whose support role BookOne also approved, with an agent and a finance member who are BookOne users. */
export async function liveSupportPartner(h: Harness) {
  const r = await liveReferrer(h);
  const tag = randomUUID().slice(0, 8);
  const p = { id: r.id, owner: r.owner, agentAuth: randomUUID(), agent: randomUUID(), agentMember: randomUUID(), financeAuth: randomUUID() };
  await must(
    h,
    'admin',
    `INSERT INTO partner_terms_acceptances(partner_id,terms_id,text_hash,accepted_by) SELECT '${p.id}', id, text_hash, '${p.owner}' FROM programme_terms WHERE role = 'support' AND version = 1;
     INSERT INTO partner_roles(partner_id,role) VALUES ('${p.id}','support');
     UPDATE partner_roles SET status = 'active', decided_by = 'operator-1', terms_id = (SELECT id FROM programme_terms WHERE role = 'support' AND version = 1) WHERE partner_id = '${p.id}' AND role = 'support';
     INSERT INTO auth_users(id,name,email) VALUES ('${p.agentAuth}','Agent','agent-${tag}@partner.test'),('${p.financeAuth}','Finance','finance-${tag}@partner.test');
     INSERT INTO users(id,email) VALUES ('${p.agent}','agent-${tag}@partner.test');
     INSERT INTO partner_members(id,partner_id,user_id,email,hub_role,added_by) VALUES
       ('${p.agentMember}','${p.id}','${p.agentAuth}','agent-${tag}@partner.test','agent','${p.owner}'),
       ('${randomUUID()}','${p.id}','${p.financeAuth}','finance-${tag}@partner.test','finance','${p.owner}');`,
  );
  return p;
}
export type SupportPartner = Awaited<ReturnType<typeof liveSupportPartner>>;

/** A company with an owner, an admin and two viewers. */
export async function clientCompany(h: Harness) {
  const id = () => randomUUID();
  const c = { tenant: id(), owner: id(), admin: id(), viewer: id(), other: id(), roles: { owner: id(), admin: id(), viewer: id() } };
  const tag = c.tenant.slice(0, 8);
  await plant(
    h,
    `INSERT INTO tenants(id,name) VALUES ('${c.tenant}','Client ${tag}');
     INSERT INTO users(id,email) VALUES ('${c.owner}','owner-${tag}@client.test'),('${c.admin}','admin-${tag}@client.test'),('${c.viewer}','viewer-${tag}@client.test'),('${c.other}','other-${tag}@client.test');
     INSERT INTO tenant_roles(id,tenant_id,name,slug,template_key) VALUES ${(['owner', 'admin', 'viewer'] as const).map((k) => `('${c.roles[k]}','${c.tenant}','${k}','${k}','${k}')`).join(',')};
     INSERT INTO tenant_memberships(tenant_id,user_id,role,primary_role_id) VALUES
       ('${c.tenant}','${c.owner}','owner','${c.roles.owner}'),('${c.tenant}','${c.admin}','admin','${c.roles.admin}'),
       ('${c.tenant}','${c.viewer}','viewer','${c.roles.viewer}'),('${c.tenant}','${c.other}','viewer','${c.roles.viewer}');`,
  );
  return c;
}
export type ClientCompany = Awaited<ReturnType<typeof clientCompany>>;

/** A BookOne operator: a sign-in whose BookOne user is a super admin. */
export async function operator(h: Harness) {
  const o = { auth: randomUUID(), user: randomUUID() };
  await must(
    h,
    'admin',
    `INSERT INTO auth_users(id,name,email) VALUES ('${o.auth}','Operator','op-${o.auth}@bookone.test');
     INSERT INTO users(id,email,role) VALUES ('${o.user}','op-${o.auth}@bookone.test','super_admin');`,
  );
  return o;
}

export const proposeSql = (c: ClientCompany, p: SupportPartner, o: { id?: string; kind?: 'company' | 'partner'; by?: string } = {}) =>
  `INSERT INTO support_links(id,tenant_id,partner_id,proposed_by_kind,proposed_by) VALUES ('${o.id ?? randomUUID()}','${c.tenant}','${p.id}','${o.kind ?? 'company'}','${o.by ?? (o.kind === 'partner' ? p.owner : c.owner)}')`;

/** The company chooses the partner and the partner accepts. Returns the link and its status. */
export async function link(h: Harness, c: ClientCompany, p: SupportPartner) {
  const id = randomUUID();
  await must(h, 'admin', proposeSql(c, p, { id }));
  return { id, status: await h.scalar('admin', `SELECT support_link_accept('${id}','${p.owner}')`) };
}

export const ticketSql = (c: ClientCompany, o: { id?: string; kind?: 'company' | 'partner'; by?: string; category?: string; priority?: string } = {}) =>
  `INSERT INTO support_tickets(id,tenant_id,raised_by_kind,raised_by,category,priority,subject,description)
   VALUES ('${o.id ?? randomUUID()}','${c.tenant}','${o.kind ?? 'company'}','${o.by ?? c.viewer}','${o.category ?? 'how_to'}','${o.priority ?? 'normal'}','Cannot print','The invoice does not print.')`;

export async function ticket(h: Harness, c: ClientCompany, o: Parameters<typeof ticketSql>[1] = {}) {
  const id = randomUUID();
  await must(h, 'admin', ticketSql(c, { ...o, id }));
  return id;
}

export const messageSql = (t: string, kind: string, by: string | null, o: { internal?: boolean; event?: boolean } = {}) =>
  `INSERT INTO support_ticket_messages(ticket_id,tenant_id,kind,author_kind,author_id,author_name,internal,body)
   SELECT id,tenant_id,'${o.event ? 'event' : 'message'}','${kind}',${by ? `'${by}'` : 'NULL'},'X',${o.internal ?? false},'Hello' FROM support_tickets WHERE id = '${t}'`;

export const escalateSql = (t: string, by: string, summary = 'Tried two browsers and another printer.') =>
  `UPDATE support_tickets SET handler = 'bookone', status = 'escalated', escalated_at = now(), escalated_by = '${by}', escalation_summary = '${summary}' WHERE id = '${t}'`;

// ---------- Support share (migration 108) ----------

export const today = `(now() AT TIME ZONE 'Asia/Colombo')::date`;

/** The support share runs from this day (SQL date), set past the guard: tests judge months that have already begun. */
export const shareFrom = (h: Harness, from: string | null) => plant(h, `UPDATE partner_programme_settings SET support_share_from = ${from ?? 'NULL'} WHERE id = 1;`);

/** A support link in force since `from` (SQL date), planted; `to`: ended on that day. */
export async function plantLink(h: Harness, tenant: string, partner: string, from: string, to?: string) {
  const id = randomUUID();
  await plant(
    h,
    `INSERT INTO support_links(id,tenant_id,partner_id,status,proposed_by_kind,proposed_by,decided_by,decided_at,starts_on,started_at,ended_at,ended_by,end_reason,terms_id)
     VALUES ('${id}','${tenant}','${partner}','${to ? 'ended' : 'active'}','company','x','x',now(),${from},(${from})::timestamp AT TIME ZONE 'Asia/Colombo',
             ${to ? `(${to})::timestamp AT TIME ZONE 'Asia/Colombo','x','Changed'` : 'NULL,NULL,NULL'},public.support_partner_terms('${partner}'));`,
  );
  return id;
}

/**
 * A BookOne invoice of LKR `net` licence + 18 % VAT for one period from `start` (SQL date), paid in full and cleared on
 * `cleared`. Planted; `billing` is the company the document is in.
 */
export async function paidInvoice(h: Harness, tenant: string, billing: string, o: { start: string; cleared?: string; net?: number; period?: 'month' | 'year' }) {
  const net = o.net ?? 7500;
  const total = Math.round(net * 118) / 100;
  const invoice = randomUUID();
  const payment = randomUUID();
  const doc = randomUUID();
  const cleared = o.cleared ?? o.start;
  await plant(
    h,
    `INSERT INTO platform_subscriptions(tenant_id,status) SELECT '${tenant}','active' WHERE NOT EXISTS (SELECT 1 FROM platform_subscriptions WHERE tenant_id = '${tenant}');
     INSERT INTO business_documents(id,tenant_id,document_type,document_number,status,total) VALUES ('${doc}','${billing}','sales_invoice','BO-${doc.slice(0, 8)}','draft',${total});
     INSERT INTO platform_invoices(id,subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,billing_period,period_start,period_end,issue_date,due_date,subtotal,tax_total,total)
     SELECT '${invoice}',id,'${tenant}','${billing}','${doc}','BO-${doc.slice(0, 8)}','subscription','${o.period ?? 'month'}',${o.start},(${o.start} + interval '${o.period === 'year' ? 12 : 1} months')::date,${o.start},${o.start} + 7,${net},${(total - net).toFixed(2)},${total}
       FROM platform_subscriptions WHERE tenant_id = '${tenant}' LIMIT 1;
     INSERT INTO platform_invoice_lines(invoice_id,product_code,related_tenant_id,description,quantity,unit_price,amount,sort_order) VALUES ('${invoice}','licence','${tenant}','licence',1,${net},${net},0);
     INSERT INTO platform_payments(id,invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on,cleared_on)
     VALUES ('${payment}','${invoice}','${tenant}','${billing}','payment','bank_transfer',${total},${cleared},${cleared});`,
  );
  return { invoice, payment, total };
}

export async function refundOf(h: Harness, tenant: string, billing: string, invoice: string, amount: number, on = today, id: string = randomUUID()) {
  await plant(
    h,
    `INSERT INTO platform_payments(id,invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on) VALUES ('${id}','${invoice}','${tenant}','${billing}','refund','bank_transfer',${amount},${on});`,
  );
  return id;
}

/** A referral attribution in force for the last year (planted, locked). */
export const plantAttribution = (h: Harness, tenant: string, partner: string, rate = 1500) =>
  plant(
    h,
    `INSERT INTO referral_attributions(tenant_id,partner_id,source,terms_id,rate_bp,status,started_at,locked_at,reason,evidence,created_by,approved_by)
     SELECT '${tenant}','${partner}','manual',id,${rate},'active',now() - interval '1 year',now() - interval '1 year','Planted','Planted','operator-1','operator-2'
       FROM programme_terms WHERE role = 'referrer' AND version = 1;`,
  );

/** `count` tickets of a company whose first answers were due, and rated, on a day (SQL date): `late` late, `bad` rated 2. */
export const plantTickets = (h: Harness, tenant: string, partner: string, on: string, o: { count: number; late?: number; bad?: number }) =>
  plant(
    h,
    `INSERT INTO support_tickets(tenant_id,partner_id,handler,raised_by_kind,raised_by,category,subject,description,status,first_due,fix_due,first_responded_at,first_response_partner_id,csat_score,csat_at,created_at)
     SELECT '${tenant}','${partner}','partner','company','x','how_to','Planted ' || n,'Planted','resolved',(${on})::timestamp + interval '12 hours',(${on})::timestamp + interval '1 day',
            (${on})::timestamp + CASE WHEN n <= ${o.late ?? 0} THEN interval '13 hours' ELSE interval '11 hours' END,'${partner}',CASE WHEN n <= ${o.bad ?? 0} THEN 2 ELSE 5 END,(${on})::timestamp + interval '14 hours',(${on})::timestamp
       FROM generate_series(1, ${o.count}) AS n;`,
  );
