/**
 * Guard G27 (migration 106, docs/PARTNER_PROGRAMME_DESIGN.md section 8): access grants. A company gives a partner access
 * to its books, or approves the partner's request, for a purpose, in one of its jobs, for a limited time; while the grant
 * is live each covered partner member may hold an external membership; when it ends the membership ends with it; what an
 * external member writes carries the grant and goes in the access log, and nothing is written once the grant is over.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { liveReferrer, plant } from './partner-fixtures';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const G27 = /COREGUARD G27/;

describe.skipIf(!runPostgres)('G27: access grants (106)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('access106');
  }, 180_000);
  afterAll(async () => {
    await h?.drop();
  });

  /** A company with an owner, an admin and a viewer; a live partner with an agent who is also a BookOne user. */
  const world = async () => {
    const id = () => randomUUID();
    const w = {
      tenant: id(),
      owner: id(),
      admin: id(),
      viewer: id(),
      roles: { owner: id(), admin: id(), viewer: id(), accountant: id() },
      partner: '',
      partnerOwner: '',
      agentAuth: id(),
      agentMember: id(),
      agent: id(),
      financeMember: id(),
      financeAuth: id(),
      finance: id(),
    };
    const tag = w.tenant.slice(0, 8);
    const r = await liveReferrer(h);
    w.partner = r.id;
    w.partnerOwner = r.owner;
    const role = (k: keyof typeof w.roles) => `('${w.roles[k]}','${w.tenant}','${k}','${k}','${k}')`;
    await plant(
      h,
      `INSERT INTO tenants(id,name) VALUES ('${w.tenant}','Client ${tag}');
       INSERT INTO users(id,email) VALUES ('${w.owner}','owner-${tag}@client.test'),('${w.admin}','admin-${tag}@client.test'),('${w.viewer}','viewer-${tag}@client.test'),
         ('${w.agent}','agent-${tag}@partner.test'),('${w.finance}','finance-${tag}@partner.test');
       INSERT INTO tenant_roles(id,tenant_id,name,slug,template_key) VALUES ${role('owner')},${role('admin')},${role('viewer')},${role('accountant')};
       INSERT INTO tenant_memberships(tenant_id,user_id,role,primary_role_id) VALUES
         ('${w.tenant}','${w.owner}','owner','${w.roles.owner}'),('${w.tenant}','${w.admin}','admin','${w.roles.admin}'),('${w.tenant}','${w.viewer}','viewer','${w.roles.viewer}');
       INSERT INTO auth_users(id,name,email) VALUES ('${w.agentAuth}','Agent','agent-${tag}@partner.test'),('${w.financeAuth}','Finance','finance-${tag}@partner.test');
       INSERT INTO partner_members(id,partner_id,user_id,email,hub_role,added_by) VALUES
         ('${w.agentMember}','${w.partner}','${w.agentAuth}','agent-${tag}@partner.test','agent','${w.partnerOwner}'),
         ('${w.financeMember}','${w.partner}','${w.financeAuth}','finance-${tag}@partner.test','finance','${w.partnerOwner}');`,
    );
    return w;
  };
  type World = Awaited<ReturnType<typeof world>>;

  /** The company gives access (status active) or the partner's agent asks (requested). */
  const grantSql = (
    w: World,
    o: { id?: string; by?: string; role?: keyof World['roles']; sensitive?: boolean; days?: number; purpose?: string; members?: string[]; request?: boolean } = {},
  ) => {
    const by = o.by ?? w.owner;
    const members = o.members ? `ARRAY[${o.members.map((m) => `'${m}'::uuid`).join(',')}]` : 'NULL';
    const head = `INSERT INTO access_grants(id,tenant_id,partner_id,member_ids,purpose,role_id,write_access,sensitive,ends_at,status,requested_by_kind,requested_by,granted_by)`;
    const ends = `now() + interval '${o.days ?? 30} days'`;
    return o.request
      ? `${head} VALUES ('${o.id ?? randomUUID()}','${w.tenant}','${w.partner}',${members},'${o.purpose ?? 'engagement'}','${w.roles[o.role ?? 'viewer']}',false,${o.sensitive ?? false},${ends},'requested','partner','${w.agentAuth}',NULL)`
      : `${head} VALUES ('${o.id ?? randomUUID()}','${w.tenant}','${w.partner}',${members},'${o.purpose ?? 'engagement'}','${w.roles[o.role ?? 'viewer']}',false,${o.sensitive ?? false},${ends},'active','company','${by}','${by}')`;
  };
  const give = async (w: World, o: Parameters<typeof grantSql>[1] = {}) => {
    const id = o?.id ?? randomUUID();
    await must(h, 'admin', grantSql(w, { ...o, id }));
    return id;
  };
  const join = (w: World, grant: string, user = w.agent, role: keyof World['roles'] = 'viewer') =>
    h.exec('admin', `INSERT INTO tenant_memberships(tenant_id,user_id,role,primary_role_id,kind,grant_id) VALUES ('${w.tenant}','${user}','${role}','${w.roles[role]}','external','${grant}')`);
  const membership = (w: World, user = w.agent) =>
    h.scalar('admin', `SELECT coalesce(status || ':' || coalesce(grant_id::text,'') || ':' || (voided_at IS NOT NULL)::text, 'none') FROM tenant_memberships WHERE tenant_id = '${w.tenant}' AND user_id = '${user}' ORDER BY created_at DESC LIMIT 1`);

  it('the company gives access: an owner any job, an admin no sensitive job, nobody else; within the purpose\'s days; only to an active partner', async () => {
    const w = await world();
    await give(w);
    await give(w, { by: w.admin });
    expect(await h.exec('admin', grantSql(w, { by: w.admin, role: 'accountant', sensitive: true }))).toMatch(/only an owner/);
    await give(w, { role: 'accountant', sensitive: true });
    expect(await h.exec('admin', grantSql(w, { by: w.viewer }))).toMatch(G27);
    expect(await h.exec('admin', grantSql(w, { by: w.agent }))).toMatch(G27);
    expect(await h.exec('admin', grantSql(w, { days: 400 }))).toMatch(/at most 366 days/);
    expect(await h.exec('admin', grantSql(w, { purpose: 'bookone_support', days: 4 }))).toMatch(/at most 3 days/);
    expect(await h.exec('admin', grantSql(w, { members: [randomUUID()] }))).toMatch(/named member/);
    await plant(h, `UPDATE partner_orgs SET status = 'suspended', status_reason = 'Review' WHERE id = '${w.partner}';`);
    expect(await h.exec('admin', grantSql(w))).toMatch(/active partner/);
  });

  it('an external membership needs a live grant covering the person, in its job, within the cap', async () => {
    const w = await world();
    const g = await give(w);
    expect(await join(w, randomUUID())).toMatch(/violates foreign key|G27/);
    expect(await join(w, g, w.agent, 'admin')).toMatch(/job of its grant/);
    expect(await join(w, g, w.finance)).toMatch(/live grant/);
    expect(await join(w, g)).toBeNull();
    expect(await membership(w)).toBe(`active:${g}:false`);
    // The job never changes on the membership; a member is never made external.
    expect(await h.exec('admin', `UPDATE tenant_memberships SET primary_role_id = '${w.roles.owner}', role = 'owner' WHERE tenant_id = '${w.tenant}' AND user_id = '${w.agent}'`)).toMatch(G27);
    expect(await h.exec('admin', `UPDATE tenant_memberships SET kind = 'external', grant_id = '${g}' WHERE tenant_id = '${w.tenant}' AND user_id = '${w.viewer}'`)).toMatch(G27);
    expect(await h.exec('admin', `DELETE FROM tenant_memberships WHERE tenant_id = '${w.tenant}' AND user_id = '${w.agent}'`)).toMatch(/never deleted/);
    // Named members only: the finance member is not covered by a grant naming the agent.
    const named = await give(w, { members: [w.agentMember] });
    expect(await h.scalar('admin', `SELECT public.access_grant_covers('${named}','${w.finance}')::text`)).toBe('false');
    // The cap.
    await must(h, 'admin', `UPDATE access_grant_settings SET external_cap = 1 WHERE id = 1`);
    const g2 = await give(w, { members: [w.financeMember] });
    expect(await join(w, g2, w.finance)).toMatch(/at most 1 outside/);
    await must(h, 'admin', `UPDATE access_grant_settings SET external_cap = 10 WHERE id = 1`);
    expect(await join(w, g2, w.finance)).toBeNull();
  });

  it('a request is approved as asked or narrower by an admin, declined with a reason, lapses after its days', async () => {
    const w = await world();
    const asked = randomUUID();
    await must(h, 'admin', grantSql(w, { id: asked, request: true, role: 'accountant', days: 30 }));
    expect(await h.exec('admin', grantSql(w, { request: true, by: w.owner, id: randomUUID() }).replace(`'partner','${w.agentAuth}'`, `'partner','${w.partnerOwner}x'`))).toMatch(/owner, admin or agent/);
    const approve = (by: string, days: number, role: keyof World['roles'] = 'viewer') =>
      h.exec('admin', `UPDATE access_grants SET status = 'active', role_id = '${w.roles[role]}', starts_at = now(), ends_at = now() + interval '${days} days',
                       granted_by = '${by}', decided_by = '${by}', decided_at = now() WHERE id = '${asked}'`);
    expect(await approve(w.admin, 31)).toMatch(/no longer than asked/);
    expect(await approve(w.viewer, 10)).toMatch(G27);
    expect(await approve(w.admin, 10)).toBeNull();
    expect(await h.scalar('admin', `SELECT status || ':' || (SELECT slug FROM tenant_roles WHERE id = role_id) FROM access_grants WHERE id = '${asked}'`)).toBe('active:viewer');
    // Once active it never changes.
    expect(await h.exec('admin', `UPDATE access_grants SET ends_at = ends_at + interval '1 day' WHERE id = '${asked}'`)).toMatch(/never changes/);
    expect(await h.exec('admin', `UPDATE access_grants SET role_id = '${w.roles.owner}' WHERE id = '${asked}'`)).toMatch(/never changes/);
    expect(await h.exec('admin', `DELETE FROM access_grants WHERE id = '${asked}'`)).toMatch(/never deleted/);

    const other = randomUUID();
    await must(h, 'admin', grantSql(w, { id: other, request: true }));
    expect(await h.exec('admin', `UPDATE access_grants SET status = 'declined', decided_by = '${w.admin}', decided_at = now() WHERE id = '${other}'`)).toMatch(/why/);
    expect(await h.exec('admin', `UPDATE access_grants SET status = 'lapsed' WHERE id = '${other}'`)).toMatch(/waited its days/);
    expect(await h.exec('admin', `UPDATE access_grants SET status = 'declined', decided_by = '${w.admin}', decided_at = now(), decline_reason = 'Not now' WHERE id = '${other}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE access_grants SET status = 'active' WHERE id = '${other}'`)).toMatch(/does not move/);
  });

  it('revoking ends the membership in the same transaction, or moves it to another live grant; expiry only at the end', async () => {
    const w = await world();
    const wide = await give(w, { role: 'accountant', sensitive: true });
    const narrow = await give(w);
    expect(await join(w, wide, w.agent, 'accountant')).toBeNull();
    expect(await h.exec('admin', `UPDATE access_grants SET status = 'expired' WHERE id = '${wide}'`)).toMatch(/only at its end/);
    expect(await h.exec('admin', `UPDATE access_grants SET status = 'revoked', ended_at = now(), ended_by = '${w.owner}' WHERE id = '${wide}'`)).toMatch(/why/);
    await must(h, 'admin', `UPDATE access_grants SET status = 'revoked', ended_at = now(), ended_by = '${w.owner}', end_reason = 'Done' WHERE id = '${wide}'`);
    expect(await membership(w)).toBe(`active:${narrow}:false`);
    expect(await h.scalar('admin', `SELECT role FROM tenant_memberships WHERE tenant_id = '${w.tenant}' AND user_id = '${w.agent}' AND voided_at IS NULL`)).toBe('viewer');
    await must(h, 'admin', `UPDATE access_grants SET status = 'revoked', ended_at = now(), ended_by = '${w.owner}', end_reason = 'Done' WHERE id = '${narrow}'`);
    expect(await membership(w)).toBe(`ended:${narrow}:true`);
    expect(await h.exec('admin', `UPDATE tenant_memberships SET status = 'active', voided_at = NULL WHERE tenant_id = '${w.tenant}' AND user_id = '${w.agent}'`)).toMatch(/stays ended/);
  });

  it('what an external member writes carries the grant and is logged; nothing is written once the grant is over', async () => {
    const w = await world();
    const g = await give(w);
    expect(await join(w, g)).toBeNull();
    const audit = (user: string) =>
      h.exec('admin', `INSERT INTO audit_log(tenant_id,user_id,action,table_name,record_id) VALUES ('${w.tenant}','${user}','CREATE','transactions','${randomUUID()}')`);
    expect(await audit(w.agent)).toBeNull();
    expect(await audit(w.owner)).toBeNull();
    expect(await h.scalar('admin', `SELECT count(*) FILTER (WHERE via_grant_id = '${g}') || '/' || count(*) FROM audit_log WHERE tenant_id = '${w.tenant}'`)).toBe('1/2');
    expect(await h.scalar('admin', `SELECT kind || ':' || what FROM external_access_log WHERE grant_id = '${g}'`)).toBe('write:CREATE transactions');
    expect(await h.exec('admin', `UPDATE external_access_log SET what = 'x' WHERE grant_id = '${g}'`)).toMatch(/never changed/);
    expect(await h.exec('admin', `DELETE FROM external_access_log WHERE grant_id = '${g}'`)).toMatch(/never changed/);
    expect(await h.exec('admin', `INSERT INTO external_access_log(grant_id,tenant_id,user_id,kind,what) VALUES ('${g}','${w.tenant}','${w.agent}','page','/sales')`)).toBeNull();
    // Past its end but not swept yet: the database refuses the write and the page log.
    await plant(h, `UPDATE access_grants SET starts_at = now() - interval '2 days', ends_at = now() - interval '1 minute' WHERE id = '${g}';`);
    expect(await audit(w.agent)).toMatch(/access to this company has ended/);
    expect(await h.exec('admin', `INSERT INTO external_access_log(grant_id,tenant_id,user_id,kind,what) VALUES ('${g}','${w.tenant}','${w.agent}','page','/sales')`)).toMatch(/has ended/);
  });

  it('the sweep expires grants at their end, lapses old requests, revokes a suspended partner\'s grants and ends a leaver\'s membership', async () => {
    const w = await world();
    const ended = await give(w);
    expect(await join(w, ended)).toBeNull();
    await plant(h, `UPDATE access_grants SET starts_at = now() - interval '2 days', ends_at = now() - interval '1 minute' WHERE id = '${ended}';`);
    const old = randomUUID();
    await must(h, 'admin', grantSql(w, { id: old, request: true }));
    await plant(h, `UPDATE access_grants SET created_at = now() - interval '8 days' WHERE id = '${old}';`);
    expect(Number(await h.scalar('admin', `SELECT public.access_grants_sweep()`))).toBeGreaterThanOrEqual(2);
    expect(await h.scalar('admin', `SELECT string_agg(status, ',' ORDER BY status) FROM access_grants WHERE id IN ('${ended}','${old}')`)).toBe('expired,lapsed');
    expect(await membership(w)).toBe(`ended:${ended}:true`);

    // A member who leaves the partner: the membership ends at the next sweep (the session already refuses it).
    const g = await give(w);
    expect(await join(w, g)).toBeNull();
    expect(await h.scalar('admin', `SELECT public.access_grant_live('${g}','${w.agent}')::text`)).toBe('true');
    await plant(h, `UPDATE partner_members SET status = 'removed', removed_at = now(), removed_by = 'operator-1' WHERE id = '${w.agentMember}';`);
    expect(await h.scalar('admin', `SELECT public.access_grant_live('${g}','${w.agent}')::text`)).toBe('false');
    await must(h, 'admin', `SELECT public.access_grants_sweep()`);
    expect(await membership(w)).toBe(`ended:${g}:true`);

    // A suspended partner: its live grants are revoked.
    await plant(h, `UPDATE partner_orgs SET status = 'suspended', status_reason = 'Review' WHERE id = '${w.partner}';`);
    await must(h, 'admin', `SELECT public.access_grants_sweep()`);
    expect(await h.scalar('admin', `SELECT status || ':' || ended_by FROM access_grants WHERE id = '${g}'`)).toBe('revoked:system');
  });

  it('settings stay within their limits', async () => {
    expect(await h.exec('admin', `UPDATE access_grant_settings SET max_days = max_days || '{"bookone_support": 5}' WHERE id = 1`)).toMatch(/at most 3 days/);
    expect(await h.exec('admin', `UPDATE access_grant_settings SET max_days = max_days - 'ticket' WHERE id = 1`)).toMatch(/ticket access/);
    expect(await h.exec('admin', `DELETE FROM access_grant_settings`)).toMatch(/never deleted/);
  });
});
