import { createHash, randomUUID } from 'node:crypto';
import { hashSync } from 'bcryptjs';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertPilotTargets } from '../../../scripts/coreguard/allowlist';
import { ensureAppLogins } from '../../../scripts/coreguard/app-logins';
import { cleanupPilotSeed, seedPilotCompanies, type PilotSeed } from '../../../scripts/coreguard/seed';

/**
 * Guide Step 12: everything that runs before a company is known, or across companies, on the app's restricted login.
 * The real actions, sign-in lookup and permission checks; only Better Auth's own session and Next.js are stubbed.
 */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ email: '', name: 'Pat Example', authId: '', cookies: new Map<string, string>() }));
vi.mock('server-only', () => ({}));
// Better Auth's session carries the sign-in ids; two-factor sign-in (migration 099) checks them.
vi.mock('../src/auth', () => ({
  auth: {
    api: {
      getSession: async () =>
        who.email ? { user: { id: who.authId || `cg-auth-${who.email}`, email: who.email, name: who.name }, session: { id: `cg-sess-${who.email}` } } : null,
    },
  },
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (who.cookies.get(name) ? { value: who.cookies.get(name) } : undefined),
    set: (name: string, value: string) => void who.cookies.set(name, value),
  }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
  notFound: () => {
    throw new Error('not found');
  },
}));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data as never;
};

describe.skipIf(!runPg)('sign-in, workspaces and Control Room on the restricted login', () => {
  let admin: postgres.Sql;
  let seed: PilotSeed;
  let adminUrl: string;
  const before = { app: process.env.DATABASE_URL, platform: process.env.PLATFORM_DATABASE_URL };
  const emails: string[] = [];
  const tenantsMade = new Set<string>();
  const newEmail = () => {
    const email = `cg-${randomUUID().slice(0, 8)}@example.test`;
    emails.push(email);
    return email;
  };
  const userRow = async (email: string) => (await admin`SELECT id, tenant_id, active_tenant_id, role FROM users WHERE email = ${email}`)[0]!;

  beforeAll(async () => {
    adminUrl = assertPilotTargets().databaseUrl;
    const logins = await ensureAppLogins(adminUrl);
    process.env.DATABASE_URL = logins.appUrl;
    process.env.PLATFORM_DATABASE_URL = logins.platformUrl;
    process.env.COREGUARD_ADMIN_DATABASE_URL = adminUrl;
    seed = await seedPilotCompanies(adminUrl);
    admin = postgres(adminUrl, { max: 1 });
  }, 120_000);
  beforeEach(() => {
    who.cookies.clear();
    who.email = seed.companies.alpha.owner.email;
  });
  afterAll(async () => {
    const { closePlatformDb } = await import('@bookone/db');
    await closePlatformDb();
    process.env.DATABASE_URL = before.app;
    if (before.platform === undefined) delete process.env.PLATFORM_DATABASE_URL;
    else process.env.PLATFORM_DATABASE_URL = before.platform;
    if (!admin) return;
    for (const row of await admin`SELECT tenant_id FROM users WHERE email = ANY(${emails}) UNION SELECT m.tenant_id FROM tenant_memberships m JOIN users u ON u.id = m.user_id WHERE u.email = ANY(${[...emails, seed.companies.alpha.owner.email]})`) {
      tenantsMade.add(String(row.tenant_id));
    }
    for (const c of Object.values(seed.companies)) tenantsMade.delete(c.tenantId);
    // The owner's home must be a seeded company again before the others can go.
    await admin`UPDATE users SET tenant_id = ${seed.companies.alpha.tenantId}, active_tenant_id = NULL WHERE id = ${seed.companies.alpha.owner.id}`;
    seed.extraTenantIds = [...tenantsMade];
    await admin`DELETE FROM tenant_invites WHERE email = ANY(${emails})`;
    await admin`DELETE FROM platform_audit_events WHERE actor_user_id = ${seed.companies.alpha.owner.id}`;
    await admin.end({ timeout: 5 });
    await cleanupPilotSeed(adminUrl, seed);
  }, 120_000);

  it('a new person gets one workspace, and finds it again on the next sign-in', async () => {
    who.email = newEmail();
    const { getSession } = await import('../src/session');
    const first = await getSession();
    expect(first?.user.role).toBe('owner');
    const second = await getSession();
    expect(second?.user.tenantId).toBe(first?.user.tenantId);
    expect((await admin`SELECT count(*)::int AS n FROM users WHERE email = ${who.email}`)[0]!.n).toBe(1);
    expect((await admin`SELECT count(*)::int AS n FROM accounts WHERE tenant_id = ${first!.user.tenantId}`)[0]!.n).toBeGreaterThan(5);
  });

  it('a lookup that fails signs nobody in and makes no workspace', async () => {
    who.email = seed.companies.beta.owner.email;
    await admin`ALTER FUNCTION bookone_lookup_user_by_email(text) RENAME TO bookone_lookup_user_hidden`;
    try {
      const { getSession } = await import('../src/session');
      expect(await getSession()).toBeNull();
      expect((await admin`SELECT count(*)::int AS n FROM users WHERE email = ${who.email}`)[0]!.n).toBe(1);
    } finally {
      await admin`ALTER FUNCTION bookone_lookup_user_hidden(text) RENAME TO bookone_lookup_user_by_email`;
    }
  });

  it('an old login moves to the new sign-in with its own password only', async () => {
    const email = newEmail();
    await admin`INSERT INTO users (tenant_id, email, name, password_hash, role) VALUES (${seed.companies.beta.tenantId}, ${email}, 'Old Login', ${hashSync('old-test-password', 4)}, 'member')`;
    const { migrateLegacyCredentials } = await import('../src/legacy-login');
    expect((await migrateLegacyCredentials(email, 'wrong')).ok).toBe(false);
    expect(await migrateLegacyCredentials(email, 'old-test-password')).toEqual({ ok: true });
    await admin`DELETE FROM auth_accounts WHERE "userId" IN (SELECT id FROM auth_users WHERE email = ${email})`;
    await admin`DELETE FROM auth_users WHERE email = ${email}`;
    await admin`DELETE FROM users WHERE email = ${email}`;
  });

  it('an additional company is made, listed and opened; a company without membership is not', async () => {
    const { createCompany, switchActiveCompany } = await actions('company-settings');
    const { listMyWorkspaces, switchWorkspace } = await actions('workspace-switch');
    const slug = `cg-second-${randomUUID().slice(0, 8)}`;
    await createCompany!(form({ name: 'Second Company', slug }));
    const made = String((await admin`SELECT id FROM tenants WHERE slug = ${slug}`)[0]!.id);
    tenantsMade.add(made);
    await expect(createCompany!(form({ name: 'Second Company', slug }))).rejects.toThrow('slug already exists');
    expect((await listMyWorkspaces!()).map((w: { tenantId: string }) => w.tenantId).sort()).toEqual([made, seed.companies.alpha.tenantId].sort());
    expect(await switchWorkspace!(made as never)).toMatchObject({ ok: true });
    expect((await userRow(who.email)).active_tenant_id).toBe(made);
    expect(await switchWorkspace!(seed.companies.beta.tenantId as never)).toMatchObject({ ok: false });
    await expect(switchActiveCompany!(form({ tenantId: seed.companies.alpha.tenantId }))).rejects.toThrow('redirect /login');
    expect((await userRow(who.email)).active_tenant_id).toBe(seed.companies.alpha.tenantId);
  });

  it('an invited person joins the company of the invite', async () => {
    const email = newEmail();
    const alpha = seed.companies.alpha.tenantId;
    const [role] = await admin`SELECT id FROM tenant_roles WHERE tenant_id = ${alpha} AND slug = 'viewer'`;
    const token = randomUUID();
    await admin`INSERT INTO tenant_invites (tenant_id, email, role_id, token_hash, status, expires_at, invited_by)
                VALUES (${alpha}, ${email}, ${role!.id}, ${createHash('sha256').update(token).digest('hex')}, 'pending', now() + interval '1 day', ${seed.companies.alpha.owner.id})`;
    const { peekInvite, continueInvite, acceptInvite } = await actions('invite-accept');
    expect(await peekInvite!('wrong' as never)).toMatchObject({ ok: false });
    expect(await peekInvite!(token as never)).toMatchObject({ ok: true, company: seed.companies.alpha.name, email });
    who.email = email;
    // Without Continue there is no remembered invitation, so nothing is joined.
    expect(await acceptInvite!()).toMatchObject({ ok: false });
    await expect(continueInvite!(form({ token }))).rejects.toThrow('redirect /invite/complete');
    expect(await acceptInvite!()).toMatchObject({ ok: true });
    // The sign-in page can finish twice; the second time changes nothing.
    expect(await acceptInvite!()).toMatchObject({ ok: true });
    expect((await userRow(email)).active_tenant_id).toBe(alpha);
    expect((await admin`SELECT status FROM tenant_invites WHERE email = ${email}`)[0]!.status).toBe('accepted');
    const { listTeamPeople } = await actions('team');
    who.email = seed.companies.alpha.owner.email;
    expect((await listTeamPeople!()).map((p: { email: string }) => p.email)).toContain(email);
  });

  it('an email that already belongs to another company cannot be added as a new team member', async () => {
    const { createTeamMember } = await actions('team');
    const [role] = await admin`SELECT id FROM tenant_roles WHERE tenant_id = ${seed.companies.alpha.tenantId} AND slug = 'viewer'`;
    const result = await createTeamMember!(form({ email: seed.companies.beta.owner.email, name: 'Someone', password: 'long-test-password', confirmPassword: 'long-test-password', roleId: String(role!.id) }));
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/already/i) });
  });

  it('accounts, entries and the upgrade of a personal workspace work', async () => {
    const { getActiveAccounts } = await actions('accounts');
    expect((await getActiveAccounts!()).length).toBeGreaterThan(20);
    who.email = newEmail();
    const { getSession } = await import('../src/session');
    const { tenantId } = (await getSession())!.user;
    await admin`UPDATE tenants SET entity_kind = 'personal' WHERE id = ${tenantId}`;
    const lifecycle = await actions('entity-lifecycle');
    expect(await lifecycle.getLifecycleOptions!()).toMatchObject({ canUpgradeToSole: true });
    expect(await lifecycle.upgradePersonalToSoleLite!({} as never)).toMatchObject({ ok: true });
    expect(await lifecycle.upgradeSoleLiteToFull!()).toMatchObject({ ok: true });
    expect(await lifecycle.downgradeSoleFullToLite!()).toMatchObject({ ok: true });
    const made = await lifecycle.incorporateSoleToCompany!({ companyName: 'Pat Pvt Ltd', operationKey: randomUUID() } as never);
    expect(made).toMatchObject({ ok: true });
    const user = await userRow(who.email);
    expect(user.tenant_id).not.toBe(tenantId);
    tenantsMade.add(tenantId);
    expect((await admin`SELECT status FROM tenants WHERE id = ${tenantId}`)[0]!.status).toBe('archived');
  });

  it('Control Room: companies, people, a new company, its history and the Health check', async () => {
    await admin`UPDATE users SET role = 'super_admin' WHERE id = ${seed.companies.alpha.owner.id}`;
    // An operator must use two-factor sign-in: without it there is no session; with a confirmed session there is.
    const { getSession } = await import('../src/session');
    expect(await getSession()).toBeNull();
    // Reuse a sign-in (and authenticator) the database already has for this person; remove only what the test adds.
    const [existing] = await admin`SELECT id FROM auth_users WHERE lower(email) = ${who.email.toLowerCase()}`;
    const authId = existing ? String(existing.id) : `cg-auth-${who.email}`;
    who.authId = authId;
    const sessionId = `cg-sess-${who.email}`;
    if (!existing) await admin`INSERT INTO auth_users (id, name, email) VALUES (${authId}, 'Operator', ${who.email})`;
    await admin`INSERT INTO auth_sessions (id, "userId", token, "expiresAt") VALUES (${sessionId}, ${authId}, ${randomUUID()}, now() + interval '1 day')`;
    const [live] = await admin`SELECT id FROM auth_user_mfa WHERE user_id = ${authId} AND status = 'active'`;
    let mfaId = live?.id as string | undefined;
    if (!mfaId) {
      const [made] = await admin`INSERT INTO auth_user_mfa (user_id, secret_enc) VALUES (${authId}, 'v1.aXYxMjM0NTY3OA.dGFnMTIzNDU2Nzg5MA.Y2lwaGVydGV4dA') RETURNING id`;
      mfaId = String(made!.id);
      await admin`UPDATE auth_user_mfa SET status = 'active', enabled_at = now(), last_step = 1 WHERE id = ${mfaId}`;
    }
    expect(await getSession()).toBeNull(); // on, but this session has not given its code
    await admin`INSERT INTO auth_session_mfa (session_id, user_id, mfa_id, method) VALUES (${sessionId}, ${authId}, ${mfaId}, 'totp')`;
    expect((await getSession())?.user.platformRole).toBe('super_admin');
    const platform = await actions('platform');
    expect((await platform.listPlatformCompanies!()).map((c: { id: string }) => c.id)).toContain(seed.companies.beta.tenantId);
    expect((await platform.listPlatformUsers!()).map((u: { email: string }) => u.email)).toContain(seed.companies.beta.owner.email);
    const slug = `cg-room-${randomUUID().slice(0, 8)}`;
    await expect(platform.createPlatformCompanyFromForm!(form({ name: 'Room Company', slug, ownerEmail: newEmail(), plan: 'starter' }))).rejects.toThrow('redirect /control-room/companies/');
    const id = String((await admin`SELECT id FROM tenants WHERE slug = ${slug}`)[0]!.id);
    tenantsMade.add(id);
    expect(await platform.listPlatformAudit!()).toEqual(expect.arrayContaining([expect.objectContaining({ targetTenantId: id, targetName: 'Room Company', actorEmail: who.email })]));
    const health = await import('../../../apps/web/src/lib/coreguard-health');
    expect((await health.getHealthOverview()).companies.map((c) => c.id)).toContain(seed.companies.beta.tenantId);
    const { requestCheck } = await actions('coreguard');
    expect(await requestCheck!(id as never)).toMatchObject({ ok: true });
    expect((await admin`DELETE FROM coreguard.run_requests WHERE tenant_id = ${id} RETURNING id`).length).toBe(1);
    await admin`DELETE FROM auth_sessions WHERE id = ${sessionId}`;
    if (!live) await admin`DELETE FROM auth_user_mfa WHERE id = ${mfaId}`;
    if (!existing) await admin`DELETE FROM auth_users WHERE id = ${authId}`;
    who.authId = '';
  });

  it('a shared invoice link opens without a sign-in, a wrong one does not', async () => {
    const token = randomUUID();
    const beta = seed.companies.beta;
    const [party] = await admin`INSERT INTO parties (tenant_id, name, kind) VALUES (${beta.tenantId}, 'Walk-in', 'customer') RETURNING id`;
    const [doc] = await admin`
      INSERT INTO business_documents (tenant_id, user_id, party_id, document_type, document_number, issue_date, subtotal, total, balance_due, public_token)
      VALUES (${beta.tenantId}, ${beta.owner.id}, ${party!.id}, 'quotation', 'Q-CG-1', '2026-04-02', 10, 10, 0, ${token}) RETURNING id`;
    who.email = '';
    const { getPublicPrintModel } = await actions('document-print');
    expect(await getPublicPrintModel!(token as never)).toMatchObject({ meta: { number: 'Q-CG-1' } });
    expect(await getPublicPrintModel!('wrong' as never)).toBeNull();
    await admin`DELETE FROM business_documents WHERE id = ${doc!.id}`;
  });
});
