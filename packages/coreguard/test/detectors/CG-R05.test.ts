import { randomUUID } from 'node:crypto';
import type { Harness } from '../pg-harness';
import type { Company } from '../clean-company';
import { detector } from '../detector';
import { liveReferrer, plant } from '../partner-fixtures';
import { operator } from '../support-fixtures';

/**
 * CG-R05: outside access only with a live grant (migration 106; design section 8). Runs on every company: an external
 * membership whose grant is over, a grant active past its end, an access log row outside its grant's time.
 */
let ref = '';
let change = '';
let tenant = '';

/** A partner agent with a BookOne user, a viewer job in the company, and a live grant the owner gave (planted). */
async function grantWorld(h: Harness, c: Company, o: { member?: boolean } = {}) {
  tenant = c.tenant;
  const r = await liveReferrer(h);
  const tag = randomUUID().slice(0, 8);
  const ids = { agentAuth: randomUUID(), agent: randomUUID(), role: randomUUID(), grant: randomUUID(), membership: randomUUID() };
  await plant(
    h,
    `INSERT INTO auth_users(id,name,email) VALUES ('${ids.agentAuth}','Agent','agent-${tag}@partner.test');
     INSERT INTO partner_members(partner_id,user_id,email,hub_role,added_by) VALUES ('${r.id}','${ids.agentAuth}','agent-${tag}@partner.test','agent','${r.owner}');
     INSERT INTO users(id,email) VALUES ('${ids.agent}','agent-${tag}@partner.test');
     UPDATE users SET email = 'owner-${tag}@client.test' WHERE id = '${c.user}';
     INSERT INTO tenant_roles(id,tenant_id,name,slug,template_key) VALUES ('${ids.role}','${c.tenant}','Viewer ${tag}','viewer-${tag}','viewer');
     INSERT INTO access_grants(id,tenant_id,partner_id,purpose,role_id,starts_at,ends_at,status,requested_by_kind,requested_by,granted_by,decided_by,decided_at)
     VALUES ('${ids.grant}','${c.tenant}','${r.id}','engagement','${ids.role}',now() - interval '1 day',now() + interval '29 days','active','company','${c.user}','${c.user}','${c.user}',now() - interval '1 day');
     ${o.member === false ? '' : `INSERT INTO tenant_memberships(id,tenant_id,user_id,role,primary_role_id,kind,grant_id) VALUES ('${ids.membership}','${c.tenant}','${ids.agent}','viewer-${tag}','${ids.role}','external','${ids.grant}');`}
     INSERT INTO external_access_log(grant_id,tenant_id,user_id,kind,what,at) VALUES ('${ids.grant}','${c.tenant}','${ids.agent}','page','/sales',now());`,
  );
  return ids;
}
/** Ends what a case planted, so the next case starts clean. */
const endAll = (tenant: string) =>
  `UPDATE tenant_memberships SET status = 'ended', voided_at = now() WHERE tenant_id = '${tenant}' AND kind = 'external' AND voided_at IS NULL;
   UPDATE access_grants SET status = 'revoked', ended_at = now(), ended_by = 'test', end_reason = 'test' WHERE tenant_id = '${tenant}' AND status = 'active';
   UPDATE external_access_log SET at = (SELECT g.starts_at + interval '1 minute' FROM access_grants g WHERE g.id = grant_id) WHERE tenant_id = '${tenant}';`;

detector('CG-R05', [
  {
    name: 'accepts a live grant, its membership and its log',
    plant: async (h, c) => {
      await grantWorld(h, c);
    },
    expect: () => [],
    restore: (h) => plant(h, endAll(tenant)),
  },
  {
    name: 'finds a membership left open after its grant was revoked',
    plant: async (h, c) => {
      const w = await grantWorld(h, c);
      ref = w.membership;
      // Revoking ends the membership in the same transaction (G27); the defect is one reopened past the guard.
      await plant(h, `UPDATE access_grants SET status = 'revoked', ended_at = now() + interval '1 minute', ended_by = 'o', end_reason = 'x' WHERE id = '${w.grant}';
        UPDATE tenant_memberships SET status = 'active', voided_at = NULL WHERE id = '${w.membership}';`);
    },
    expect: () => [{ subject: { kind: 'membership', ref }, difference: null }],
    restore: (h) => plant(h, endAll(tenant)),
  },
  {
    name: 'finds a grant still active hours after its end',
    plant: async (h, c) => {
      const w = await grantWorld(h, c, { member: false });
      ref = w.grant;
      await plant(h, `UPDATE access_grants SET starts_at = now() - interval '3 days', ends_at = now() - interval '2 hours' WHERE id = '${w.grant}';
        UPDATE external_access_log SET at = now() - interval '2 days' WHERE grant_id = '${w.grant}';`);
    },
    expect: () => [{ subject: { kind: 'overdue', ref }, difference: null }],
    restore: (h) => plant(h, endAll(tenant)),
  },
  {
    name: 'finds an access log row outside the time its grant was live',
    plant: async (h, c) => {
      const w = await grantWorld(h, c, { member: false });
      await plant(h, `UPDATE external_access_log SET at = now() - interval '3 days' WHERE grant_id = '${w.grant}';`);
      ref = await h.scalar('admin', `SELECT id::text FROM external_access_log WHERE grant_id = '${w.grant}'`);
    },
    expect: () => [{ subject: { kind: 'action', ref }, difference: null }],
    restore: (h) => plant(h, endAll(tenant)),
  },
  {
    name: 'finds ticket access left active after its ticket was closed',
    plant: async (h, c) => {
      const w = await grantWorld(h, c, { member: false });
      ref = w.grant;
      const t = randomUUID();
      await plant(h, `INSERT INTO support_tickets(id,tenant_id,raised_by_kind,raised_by,category,subject,description,status) VALUES ('${t}','${c.tenant}','company','${c.user}','how_to','Help me','Help me please','closed');
        UPDATE access_grants SET purpose = 'ticket', purpose_id = '${t}' WHERE id = '${w.grant}';`);
    },
    expect: () => [{ subject: { kind: 'ticket', ref }, difference: null }],
    restore: (h) => plant(h, `${endAll(tenant)} DELETE FROM support_tickets WHERE tenant_id = '${tenant}';`),
  },
  {
    name: 'accepts emergency access two operators opened, and finds one that approved itself and changed something',
    plant: async (h, c) => {
      tenant = c.tenant;
      const [a, b] = [await operator(h), await operator(h)];
      const role = randomUUID();
      const good = randomUUID();
      const bad = randomUUID();
      const request = (id: string) =>
        `INSERT INTO emergency_access_requests(id,tenant_id,reason,caller_name,caller_phone,verified_how,hours,requested_by) VALUES ('${id}','${c.tenant}','The owner is locked out.','Nimal','0771234567','Called back on file number.',2,'${a.auth}');`;
      await plant(h, `INSERT INTO tenant_roles(id,tenant_id,name,slug,template_key) VALUES ('${role}','${c.tenant}','Viewer','viewer-${role.slice(0, 8)}','viewer');`);
      const opened = async (id: string) => {
        await plant(h, request(id));
        await plant(h, `SELECT emergency_access_approve('${id}','${b.auth}');`);
        return h.scalar('admin', `SELECT grant_id::text FROM emergency_access_requests WHERE id = '${id}'`);
      };
      await opened(good);
      ref = await opened(bad);
      await plant(h, `UPDATE emergency_access_requests SET decided_by = requested_by WHERE id = '${bad}';
        INSERT INTO external_access_log(grant_id,tenant_id,user_id,kind,what,at) VALUES ('${ref}','${c.tenant}','${a.user}','write','CREATE transactions',now());`);
      change = await h.scalar('admin', `SELECT id::text FROM external_access_log WHERE grant_id = '${ref}'`);
    },
    expect: () => [
      { subject: { kind: 'emergency', ref }, difference: null },
      { subject: { kind: 'emergency_change', ref: change }, difference: null },
    ],
    restore: (h) => plant(h, endAll(tenant)),
  },
]);
