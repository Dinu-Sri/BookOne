/**
 * Guard G27 part 2 (migration 107, docs/PARTNER_PROGRAMME_DESIGN.md section 10): one support partner per company, chosen by
 * both sides, changed from the next billing period; tickets routed to it or to BookOne, on Colombo working hours, with a
 * history nobody changes; access asked for from a ticket ends with it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { plant } from './partner-fixtures';
import { createHarness, runPostgres, type Harness } from './pg-harness';
import { clientCompany, escalateSql, link, liveSupportPartner, messageSql, operator, proposeSql, ticket, ticketSql, type ClientCompany, type SupportPartner } from './support-fixtures';

describe.skipIf(!runPostgres)('G27: support partners and tickets (107)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness('support107');
  }, 180_000);
  afterAll(async () => {
    await h?.drop();
  });
  const col = (t: string, expr: string) => h.scalar('admin', `SELECT (${expr})::text FROM support_tickets WHERE id = '${t}'`);
  const linkStatus = (id: string) => h.scalar('admin', `SELECT status FROM support_links WHERE id = '${id}'`);
  const grantSql = (c: ClientCompany, p: SupportPartner, purpose: string, purposeId: string | null, id: string) =>
    `INSERT INTO access_grants(id,tenant_id,partner_id,purpose,purpose_id,role_id,ends_at,status,requested_by_kind,requested_by,granted_by)
     VALUES ('${id}','${c.tenant}','${p.id}','${purpose}',${purposeId ? `'${purposeId}'` : 'NULL'},'${c.roles.viewer}',now() + interval '5 days','active','company','${c.owner}','${c.owner}')`;
  const grantState = (id: string) => h.scalar('admin', `SELECT status || ':' || coalesce(end_reason,'') FROM access_grants WHERE id = '${id}'`);

  it('counts working time in Colombo hours, skipping nights, weekends and holidays', async () => {
    const add = (from: string, minutes: number) =>
      h.scalar('admin', `SELECT to_char(support_business_add('${from}+05:30', ${minutes}) AT TIME ZONE 'Asia/Colombo', 'YYYY-MM-DD HH24:MI')`);
    expect(await add('2027-01-11 09:00', 120)).toBe('2027-01-11 11:00');
    expect(await add('2027-01-11 16:30', 120)).toBe('2027-01-12 09:30');
    expect(await add('2027-01-11 05:00', 540)).toBe('2027-01-11 17:30');
    // Thursday evening before Thai Pongal (a Friday): the next working day is Monday.
    expect(await add('2027-01-14 18:00', 60)).toBe('2027-01-18 09:30');
    expect(await add('2027-01-16 12:00', 60)).toBe('2027-01-18 09:30');
    expect(await h.exec('admin', `UPDATE support_settings SET targets = targets || '{"high": {"first": 240, "fix": 60}}'`)).toMatch(/high tickets/);
    expect(await h.exec('admin', `UPDATE support_settings SET day_end = '08:00'`)).toMatch(/check/);
  });

  it('a support partner is proposed by one side and accepted by the other; only a live one', async () => {
    const [c, p] = [await clientCompany(h), await liveSupportPartner(h)];
    expect(await h.exec('admin', proposeSql(c, p, { by: c.viewer }))).toMatch(/owner or admin of the company/);
    expect(await h.exec('admin', proposeSql(c, p, { kind: 'partner', by: p.agentAuth }))).toMatch(/owner or admin of the partner/);
    expect(await h.exec('admin', proposeSql(c, p).replace('proposed_by)', 'proposed_by,status)').replace(/\)$/, `,'active')`))).toMatch(/starts as a proposal/);
    const id = randomUUID();
    await must(h, 'admin', proposeSql(c, p, { id }));
    expect(await h.exec('admin', proposeSql(c, p, { kind: 'partner' }))).toMatch(/support_links_pair_uq/);
    // The side that asked cannot answer for the other.
    expect(await h.exec('admin', `SELECT support_link_accept('${id}','${c.owner}')`)).toMatch(/partner's owner or admin/);
    expect(await h.scalar('admin', `SELECT support_link_accept('${id}','${p.owner}')`)).toBe('active');
    expect(await h.exec('admin', `SELECT support_link_accept('${id}','${p.owner}')`)).toMatch(/already been answered/);
    expect(await h.exec('admin', `DELETE FROM support_links WHERE id = '${id}'`)).toMatch(/never deleted/);
    expect(await h.exec('admin', `UPDATE support_links SET partner_id = '${(await liveSupportPartner(h)).id}' WHERE id = '${id}'`)).toMatch(/one company and one partner/);
    const q = await liveSupportPartner(h);
    await must(h, 'admin', `UPDATE partner_roles SET status = 'suspended', decision_reason = 'Review' WHERE partner_id = '${q.id}' AND role = 'support'`);
    expect(await h.exec('admin', proposeSql(c, q))).toMatch(/live support partner/);
  });

  it('a change takes effect at the next billing period, hands over the tickets and ends the old access', async () => {
    const [c, p, q] = [await clientCompany(h), await liveSupportPartner(h), await liveSupportPartner(h)];
    await plant(h, `INSERT INTO platform_subscriptions(tenant_id,status,current_period_start,current_period_end) VALUES ('${c.tenant}','active',(now() AT TIME ZONE 'Asia/Colombo')::date - 10,(now() AT TIME ZONE 'Asia/Colombo')::date + 20);`);
    const first = await link(h, c, p);
    expect(first.status).toBe('active');
    const t = await ticket(h, c);
    const g = randomUUID();
    await must(h, 'admin', grantSql(c, p, 'support', null, g));
    expect(await h.exec('admin', grantSql(c, q, 'support', null, randomUUID()))).toMatch(/company's support partner/);
    const second = await link(h, c, q);
    expect(second.status).toBe('scheduled');
    expect(await h.exec('admin', `UPDATE support_links SET status = 'active' WHERE id = '${second.id}'`)).toMatch(/starts on its date/);
    await must(h, 'admin', `SELECT support_sweep()`);
    expect(await linkStatus(first.id)).toBe('active');
    // The company changes its mind, then chooses again.
    await must(h, 'admin', `SELECT support_link_keep('${c.tenant}','${c.owner}')`);
    expect(await linkStatus(second.id)).toBe('withdrawn');
    expect(await h.scalar('admin', `SELECT (ends_on IS NULL)::text FROM support_links WHERE id = '${first.id}'`)).toBe('true');
    const third = await link(h, c, q);
    await plant(h, `UPDATE support_links SET starts_on = public.colombo_today() - 1 WHERE id = '${third.id}'; UPDATE support_links SET ends_on = public.colombo_today() - 1 WHERE id = '${first.id}';`);
    await must(h, 'admin', `SELECT support_sweep()`);
    expect([await linkStatus(first.id), await linkStatus(third.id)]).toEqual(['ended', 'active']);
    expect(await col(t, `partner_id = '${q.id}' AND handler = 'partner'`)).toBe('true');
    expect(await grantState(g)).toBe('revoked:The support partner changed.');
  });

  it('a suspended partner: its companies and their tickets fall back to BookOne at once', async () => {
    const [c, p] = [await clientCompany(h), await liveSupportPartner(h)];
    const l = await link(h, c, p);
    const t = await ticket(h, c);
    await must(h, 'admin', escalateSql(t, p.agentAuth));
    await must(h, 'admin', `UPDATE partner_orgs SET status = 'suspended', status_reason = 'Review' WHERE id = '${p.id}'`);
    expect(await linkStatus(l.id)).toBe('ended');
    expect(await col(t, `partner_id IS NULL AND handler = 'bookone' AND status = 'open'`)).toBe('true');
    expect(await h.scalar('admin', `SELECT count(*) FROM support_ticket_messages WHERE ticket_id = '${t}' AND kind = 'event'`)).toBe('1');
  });

  it('routes a ticket to the partner, and billing and complaints to BookOne only', async () => {
    const [c, p] = [await clientCompany(h), await liveSupportPartner(h)];
    const direct = await ticket(h, c, { priority: 'urgent' });
    expect(await col(direct, `partner_id IS NULL AND handler = 'bookone'`)).toBe('true');
    expect(await col(direct, `first_due = support_business_add(created_at, 120) AND fix_due = support_business_add(created_at, 540)`)).toBe('true');
    await link(h, c, p);
    expect(await col(await ticket(h, c), `partner_id = '${p.id}' AND handler = 'partner'`)).toBe('true');
    expect(await col(await ticket(h, c, { category: 'billing' }), 'partner_id IS NULL')).toBe('true');
    expect(await col(await ticket(h, c, { category: 'partner' }), 'partner_id IS NULL')).toBe('true');
    expect(await col(await ticket(h, c, { kind: 'partner', by: p.agentAuth }), 'first_due IS NULL')).toBe('true');
    expect(await h.exec('admin', ticketSql(c, { kind: 'partner', by: p.financeAuth }))).toMatch(/company it supports/);
    expect(await h.exec('admin', ticketSql(await clientCompany(h), { kind: 'partner', by: p.agentAuth }))).toMatch(/company it supports/);
    expect(await h.exec('admin', ticketSql(c, { by: p.agent }))).toMatch(/own people/);
  });

  it('messages: only the ticket\'s people, never changed; the first answer stops the clock; the partner follows an escalated ticket', async () => {
    const [c, p, op] = [await clientCompany(h), await liveSupportPartner(h), await operator(h)];
    await link(h, c, p);
    const t = await ticket(h, c);
    expect(await h.exec('admin', messageSql(t, 'company', c.viewer))).toBeNull();
    expect(await h.exec('admin', messageSql(t, 'company', c.admin))).toBeNull();
    expect(await h.exec('admin', messageSql(t, 'company', c.other))).toMatch(/person who raised it/);
    expect(await h.exec('admin', messageSql(t, 'company', c.viewer, { internal: true }))).toMatch(/person who raised it/);
    expect(await h.exec('admin', messageSql(t, 'partner', p.financeAuth))).toMatch(/support partner/);
    expect(await h.exec('admin', messageSql(t, 'bookone', p.agentAuth))).toMatch(/BookOne operator/);
    expect(await h.exec('admin', messageSql(t, 'partner', p.agentAuth, { internal: true }))).toBeNull();
    expect(await col(t, 'first_responded_at IS NULL')).toBe('true');
    expect(await h.exec('admin', messageSql(t, 'partner', p.agentAuth))).toBeNull();
    expect(await col(t, `first_responded_at IS NOT NULL AND first_response_partner_id = '${p.id}'`)).toBe('true');
    expect(await h.exec('admin', `UPDATE support_tickets SET first_responded_at = now() - interval '1 day' WHERE id = '${t}'`)).toMatch(/first answer/);
    expect(await h.exec('admin', `UPDATE support_ticket_messages SET body = 'x' WHERE ticket_id = '${t}'`)).toMatch(/never changed/);
    expect(await h.exec('admin', `DELETE FROM support_ticket_messages WHERE ticket_id = '${t}'`)).toMatch(/never changed/);

    expect(await h.exec('admin', escalateSql(t, p.agentAuth, 'help'))).toMatch(/summary/);
    expect(await h.exec('admin', `UPDATE support_tickets SET handler = 'bookone', status = 'open' WHERE id = '${t}'`)).toMatch(/by escalating/);
    expect(await h.exec('admin', escalateSql(t, p.agentAuth))).toBeNull();
    expect(await h.exec('admin', messageSql(t, 'partner', p.agentAuth))).toMatch(/BookOne has this ticket/);
    expect(await h.exec('admin', messageSql(t, 'bookone', op.auth, { internal: true }))).toBeNull();
    await must(h, 'admin', `UPDATE support_tickets SET status = 'waiting_partner' WHERE id = '${t}'`);
    expect(await h.exec('admin', messageSql(t, 'partner', p.agentAuth))).toBeNull();
    expect(await h.exec('admin', `UPDATE support_tickets SET handler = 'partner', status = 'open' WHERE id = '${t}'`)).toBeNull();
    // The company never reads what the partner and BookOne write between them.
    expect(await h.scalar('admin', `SELECT qual FROM pg_policies WHERE policyname = 'support_ticket_messages_company_read'`)).toMatch(/NOT internal/);
  });

  it('status order, rating, closing after its days, and reopening', async () => {
    const c = await clientCompany(h);
    const t = await ticket(h, c);
    const rate = (by: string, score = 4) => h.exec('admin', `UPDATE support_tickets SET csat_score = ${score}, csat_by = '${by}' WHERE id = '${t}'`);
    expect(await h.exec('admin', `UPDATE support_tickets SET status = 'closed' WHERE id = '${t}'`)).toMatch(/does not move from new to closed/);
    expect(await h.exec('admin', `UPDATE support_tickets SET status = 'waiting_partner' WHERE id = '${t}'`)).toMatch(/only BookOne waits/);
    expect(await h.exec('admin', `UPDATE support_tickets SET subject = 'Other' WHERE id = '${t}'`)).toMatch(/never changes/);
    expect(await rate(c.viewer)).toMatch(/once it is resolved/);
    await must(h, 'admin', `UPDATE support_tickets SET status = 'resolved' WHERE id = '${t}'`);
    expect(await rate(c.other)).toMatch(/once it is resolved/);
    expect(await rate(c.viewer, 6)).toMatch(/check/);
    expect(await rate(c.viewer)).toBeNull();
    expect(await rate(c.viewer, 1)).toMatch(/given once/);
    await must(h, 'admin', `UPDATE support_tickets SET status = 'open' WHERE id = '${t}'`);
    expect(await col(t, 'resolved_at IS NULL')).toBe('true');
    await must(h, 'admin', `UPDATE support_tickets SET status = 'resolved' WHERE id = '${t}'`);
    await plant(h, `UPDATE support_tickets SET resolved_at = now() - interval '8 days' WHERE id = '${t}';`);
    await must(h, 'admin', `SELECT support_sweep()`);
    expect(await col(t, 'status')).toBe('closed');
    expect(await h.exec('admin', messageSql(t, 'company', c.viewer))).toMatch(/closed/);
    expect(await h.exec('admin', `UPDATE support_tickets SET status = 'open' WHERE id = '${t}'`)).toMatch(/within 7 days/);
    expect(await h.exec('admin', `DELETE FROM support_tickets WHERE id = '${t}'`)).toMatch(/never deleted/);
  });

  it('access from a ticket needs an open ticket of that company and partner, and ends when it closes', async () => {
    const [c, p] = [await clientCompany(h), await liveSupportPartner(h)];
    await link(h, c, p);
    const t = await ticket(h, c);
    const foreign = await ticket(h, await clientCompany(h));
    expect(await h.exec('admin', grantSql(c, p, 'ticket', null, randomUUID()))).toMatch(/open ticket/);
    expect(await h.exec('admin', grantSql(c, p, 'ticket', foreign, randomUUID()))).toMatch(/open ticket/);
    const [live, asked] = [randomUUID(), randomUUID()];
    await must(h, 'admin', grantSql(c, p, 'ticket', t, live));
    await must(h, 'admin', `INSERT INTO access_grants(id,tenant_id,partner_id,purpose,purpose_id,role_id,ends_at,status,requested_by_kind,requested_by) VALUES ('${asked}','${c.tenant}','${p.id}','ticket','${t}','${c.roles.viewer}',now() + interval '5 days','requested','partner','${p.agentAuth}')`);
    await must(h, 'admin', `UPDATE support_tickets SET status = 'resolved' WHERE id = '${t}'`);
    expect(await grantState(live)).toBe('active:');
    await must(h, 'admin', `UPDATE support_tickets SET status = 'closed' WHERE id = '${t}'`);
    expect([await grantState(live), await grantState(asked)]).toEqual(['revoked:The ticket was closed.', 'lapsed:The ticket was closed.']);
  });
});
