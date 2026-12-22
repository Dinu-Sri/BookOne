/**
 * Guard G27 part 2 (migration 107, docs/PARTNER_PROGRAMME_DESIGN.md section 8.6): BookOne's own access. From a ticket the
 * company approves it like any other; in an emergency two different operators open it, read-only, for at most 24 hours.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { plant } from './partner-fixtures';
import { createHarness, runPostgres, type Harness } from './pg-harness';
import { clientCompany, liveSupportPartner, operator, ticket, type ClientCompany } from './support-fixtures';

describe.skipIf(!runPostgres)('G27: BookOne support and emergency access (107)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness('emergency107');
  }, 180_000);
  afterAll(async () => {
    await h?.drop();
  });
  type Op = Awaited<ReturnType<typeof operator>>;
  const askSql = (c: ClientCompany, by: string, id: string, hours = 24) =>
    `INSERT INTO emergency_access_requests(id,tenant_id,reason,caller_name,caller_phone,verified_how,hours,requested_by)
     VALUES ('${id}','${c.tenant}','The owner is locked out of the books.','Nimal','0771234567','Called back on the number in company details.',${hours},'${by}')`;
  const ask = async (c: ClientCompany, o: Op, hours?: number) => {
    const id = randomUUID();
    await must(h, 'admin', askSql(c, o.auth, id, hours));
    return id;
  };
  const join = (c: ClientCompany, o: Op, grant: string, role: 'viewer' | 'owner' = 'viewer') =>
    h.exec('admin', `INSERT INTO tenant_memberships(tenant_id,user_id,role,primary_role_id,kind,grant_id) VALUES ('${c.tenant}','${o.user}','${role}','${c.roles[role]}','external','${grant}')`);

  it('needs a second operator, at most 24 hours, and opens the Viewer job for the one who asked', async () => {
    const [c, a, b, p] = [await clientCompany(h), await operator(h), await operator(h), await liveSupportPartner(h)];
    expect(await h.exec('admin', askSql(c, p.agentAuth, randomUUID()))).toMatch(/BookOne operator/);
    expect(await h.exec('admin', askSql(c, a.auth, randomUUID(), 25))).toMatch(/check/);
    const r = await ask(c, a);
    expect(await h.exec('admin', `SELECT emergency_access_approve('${r}','${a.auth}')`)).toMatch(/second BookOne operator/);
    expect(await h.exec('admin', `SELECT emergency_access_approve('${r}','${p.agentAuth}')`)).toMatch(/second BookOne operator/);
    const g = await h.scalar('admin', `SELECT emergency_access_approve('${r}','${b.auth}')`);
    expect(await h.scalar('admin', `SELECT status || ':' || write_access || ':' || (ends_at - starts_at <= interval '24 hours') FROM access_grants WHERE id = '${g}'`)).toBe('active:false:true');
    expect(await h.exec('admin', `SELECT emergency_access_approve('${r}','${b.auth}')`)).toMatch(/G27/);
    expect(await join(c, b, g)).toMatch(/live grant/);
    expect(await join(c, a, g, 'owner')).toMatch(/job of its grant/);
    expect(await join(c, a, g)).toBeNull();
    // Read-only in the database too, whatever the screens allow.
    const audit = (action: string) => h.exec('admin', `INSERT INTO audit_log(tenant_id,user_id,action,table_name,record_id) VALUES ('${c.tenant}','${a.user}','${action}','transactions','${randomUUID()}')`);
    expect(await audit('CREATE')).toMatch(/emergency access is read-only/);
    expect(await audit('EXPORT')).toBeNull();
    // An operator no more: out at once.
    await must(h, 'admin', `UPDATE users SET role = 'admin' WHERE id = '${a.user}'`);
    expect(await h.scalar('admin', `SELECT access_grant_live('${g}','${a.user}')::text`)).toBe('false');
  });

  it('a grant that says it is an emergency without an approved request is refused', async () => {
    const [c, a, b] = [await clientCompany(h), await operator(h), await operator(h)];
    const r = await ask(c, a);
    const direct = (o: { purpose?: string; hours?: number; request?: string } = {}) =>
      h.exec('admin', `INSERT INTO access_grants(tenant_id,partner_id,member_ids,purpose,purpose_id,role_id,ends_at,status,requested_by_kind,requested_by)
        SELECT '${c.tenant}',bookone_partner_id(),ARRAY[bookone_operator_member('${a.auth}')],'bookone_support','${o.request ?? r}','${c.roles.viewer}',now() + interval '${o.hours ?? 24} hours','active','system','${a.auth}'`);
    expect(await direct()).toMatch(/two BookOne operators/);
    await must(h, 'admin', `UPDATE emergency_access_requests SET status = 'approved', decided_by = '${b.auth}' WHERE id = '${r}'`);
    expect(await direct({ hours: 25 })).toMatch(/at most 24 hours/);
    expect(await direct({ request: randomUUID() })).toMatch(/two BookOne operators/);
    expect(await direct()).toBeNull();
    expect(await direct()).toMatch(/two BookOne operators/);
    expect(await h.exec('admin', `UPDATE emergency_access_requests SET reason = 'Something else entirely' WHERE id = '${r}'`)).toMatch(/never changes/);
    expect(await h.exec('admin', `DELETE FROM emergency_access_requests WHERE id = '${r}'`)).toMatch(/never deleted/);
  });

  it('an old request cannot be approved and lapses; the owner and admins acknowledge, once each', async () => {
    const [c, a, b] = [await clientCompany(h), await operator(h), await operator(h)];
    const old = await ask(c, a);
    await plant(h, `UPDATE emergency_access_requests SET created_at = now() - interval '25 hours' WHERE id = '${old}';`);
    expect(await h.exec('admin', `SELECT emergency_access_approve('${old}','${b.auth}')`)).toMatch(/within 24 hours/);
    await must(h, 'admin', `SELECT support_sweep()`);
    expect(await h.scalar('admin', `SELECT status FROM emergency_access_requests WHERE id = '${old}'`)).toBe('lapsed');
    const r = await ask(c, a, 2);
    const ack = (user: string) => h.exec('admin', `INSERT INTO emergency_access_acks(request_id,user_id) VALUES ('${r}','${user}')`);
    expect(await ack(c.owner)).toMatch(/acknowledged once/);
    await must(h, 'admin', `SELECT emergency_access_approve('${r}','${b.auth}')`);
    expect(await ack(c.viewer)).toMatch(/owner or admin/);
    expect(await ack(c.owner)).toBeNull();
    expect(await ack(c.admin)).toBeNull();
    expect(await ack(c.owner)).toMatch(/duplicate|unique/);
  });

  it('outside an emergency BookOne asks the company from a ticket it is working on', async () => {
    const [c, a, p] = [await clientCompany(h), await operator(h), await liveSupportPartner(h)];
    const t = await ticket(h, c);
    await must(h, 'admin', `SELECT bookone_operator_member('${a.auth}')`);
    const req = (purposeId: string | null, partner = 'bookone_partner_id()', by = a.auth) =>
      h.exec('admin', `INSERT INTO access_grants(id,tenant_id,partner_id,purpose,purpose_id,role_id,ends_at,status,requested_by_kind,requested_by)
        VALUES ('${randomUUID()}','${c.tenant}',${partner},'bookone_support',${purposeId ? `'${purposeId}'` : 'NULL'},'${c.roles.viewer}',now() + interval '2 days','requested','partner','${by}')`);
    expect(await req(null)).toMatch(/open ticket it is working on/);
    expect(await req(t, `'${p.id}'`, p.agentAuth)).toMatch(/only that, is for BookOne support/);
    expect(await req(t)).toBeNull();
    await must(h, 'admin', `UPDATE access_grants SET status = 'active', starts_at = now(), ends_at = now() + interval '1 day', granted_by = '${c.owner}', decided_by = '${c.owner}', decided_at = now() WHERE purpose_id = '${t}'`);
    expect(await h.exec('admin', `INSERT INTO partner_members(partner_id,user_id,email,hub_role,added_by) VALUES (bookone_partner_id(),'${p.agentAuth}','x@x.test','agent','x')`)).toMatch(/only BookOne operators/);
    await must(h, 'admin', `UPDATE support_tickets SET status = 'resolved' WHERE id = '${t}'; UPDATE support_tickets SET status = 'closed' WHERE id = '${t}'`);
    expect(await h.scalar('admin', `SELECT status FROM access_grants WHERE purpose_id = '${t}'`)).toBe('revoked');
  });
});
