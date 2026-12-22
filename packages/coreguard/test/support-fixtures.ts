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
