/**
 * Partner registry, programme terms and the notification outbox (migration 102, docs/PARTNER_PROGRAMME_DESIGN.md 7, 9.2,
 * 15.1, 17). Guard G26 part 6 (terms and acceptances never change) and the registry rules a role must meet to go live.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const ENC = 'v1.aXYxMjM0NTY3OA.dGFnMTIzNDU2Nzg5MA.Y2lwaGVydGV4dA';
const hex = () => (randomUUID() + randomUUID()).replace(/-/g, '').slice(0, 64);

describe.skipIf(!runPostgres)('partner registry (102)', () => {
  let h: Harness;
  let referralTerms: string;
  let agreement: string;

  const person = async (withMfa = false) => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO auth_users(id,name,email) VALUES ('${id}','P','${id}@bookone.test')`);
    if (withMfa) {
      const m = randomUUID();
      await must(h, 'admin', `INSERT INTO auth_user_mfa(id,user_id,secret_enc) VALUES ('${m}','${id}','${ENC}')`);
      await must(h, 'admin', `UPDATE auth_user_mfa SET status = 'active', enabled_at = now(), last_step = 1 WHERE id = '${m}'`);
    }
    return id;
  };

  /** An individual partner with its owner, as the Hub's Apply step creates it. */
  const partner = async (owner: string, nicHash = hex()) => {
    const id = randomUUID();
    await must(
      h,
      'admin',
      `INSERT INTO partner_orgs(id,kind,legal_name,nic_enc,nic_hash,email,phone,address,created_by)
       VALUES ('${id}','individual','Kasun Perera','${ENC}','${nicHash}','k@bookone.test','0771234567','Colombo','${owner}')`,
    );
    await must(h, 'admin', `INSERT INTO partner_members(partner_id,user_id,email,hub_role,added_by) VALUES ('${id}','${owner}','o@bookone.test','owner','${owner}')`);
    return id;
  };
  const accept = (p: string, terms: string, by: string) =>
    h.exec('admin', `INSERT INTO partner_terms_acceptances(partner_id,terms_id,text_hash,accepted_by)
                     SELECT '${p}', id, text_hash, '${by}' FROM programme_terms WHERE id = '${terms}'`);
  const doc = async (p: string, kind: string, by: string) => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO partner_documents(id,partner_id,kind,storage_key,file_name,content_type,size_bytes,uploaded_by)
       VALUES ('${id}','${p}','${kind}','partners/${p}/documents/${id}.pdf','x.pdf','application/pdf',1000,'${by}')`);
    return id;
  };
  const role = async (p: string) => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO partner_roles(id,partner_id,role) VALUES ('${id}','${p}','referrer')`);
    return id;
  };
  const approve = (r: string) =>
    h.exec('admin', `UPDATE partner_roles SET status = 'active', terms_id = '${referralTerms}', decided_by = 'operator-1' WHERE id = '${r}'`);

  beforeAll(async () => {
    h = await createHarness('partners102');
    referralTerms = await h.scalar('admin', `SELECT id FROM programme_terms WHERE role = 'referrer' AND version = 1`);
    agreement = await h.scalar('admin', `SELECT id FROM programme_terms WHERE role = 'partner' AND version = 1`);
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('seeds the partner agreement and the referral terms with the design defaults', async () => {
    expect(await h.scalar('admin', `SELECT rates->>'commission_bp' || '/' || (settings->>'hold_days') FROM programme_terms WHERE id = '${referralTerms}'`)).toBe('1500/45');
    expect(await h.scalar('admin', `SELECT count(*) FROM programme_terms WHERE text_hash = encode(sha256(convert_to(body,'UTF8')),'hex')`)).toBe('6');
  });

  it('G26: terms are never changed or deleted; a new version follows the last and hashes its text', async () => {
    expect(await h.exec('admin', `UPDATE programme_terms SET title = 'x' WHERE id = '${referralTerms}'`)).toMatch(/never changed or deleted/);
    expect(await h.exec('admin', `DELETE FROM programme_terms WHERE id = '${referralTerms}'`)).toMatch(/never changed or deleted/);
    const body = 'Referral terms version three, which skips a version and must be refused.';
    expect(
      await h.exec('admin', `INSERT INTO programme_terms(role,version,title,body,text_hash,effective_from)
                             VALUES ('referrer',3,'T','${body}',encode(sha256(convert_to('${body}','UTF8')),'hex'),'2027-01-01')`),
    ).toMatch(/follows the previous one/);
    expect(
      await h.exec('admin', `INSERT INTO programme_terms(role,version,title,body,text_hash,effective_from)
                             VALUES ('referrer',2,'T','${body}','${hex()}','2027-01-01')`),
    ).toMatch(/hash of the text/);
    expect(
      await h.exec('admin', `INSERT INTO programme_terms(role,version,title,body,text_hash,effective_from)
                             VALUES ('referrer',2,'T','${body}',encode(sha256(convert_to('${body}','UTF8')),'hex'),'2026-11-01')`),
    ).toMatch(/follows the previous one/);
  });

  it('G26: an acceptance is by an owner or admin, names the accepted text, and never changes', async () => {
    const o = await person();
    const p = await partner(o);
    const agent = await person();
    await must(h, 'admin', `INSERT INTO partner_members(partner_id,user_id,email,hub_role,added_by) VALUES ('${p}','${agent}','a@bookone.test','agent','${o}')`);
    expect(await accept(p, agreement, agent)).toMatch(/owner or admin/);
    expect(
      await h.exec('admin', `INSERT INTO partner_terms_acceptances(partner_id,terms_id,text_hash,accepted_by) VALUES ('${p}','${agreement}','${hex()}','${o}')`),
    ).toMatch(/names the text/);
    expect(await accept(p, agreement, o)).toBeNull();
    expect(await accept(p, agreement, o)).toMatch(/partner_terms_acceptances_uq/);
    expect(await h.exec('admin', `UPDATE partner_terms_acceptances SET ip = '1.1.1.1' WHERE partner_id = '${p}'`)).toMatch(/never changed or deleted/);
    expect(await h.exec('admin', `DELETE FROM partner_terms_acceptances WHERE partner_id = '${p}'`)).toMatch(/never changed or deleted/);
  });

  it('keeps one live partner per NIC, fixed identity numbers, allowed status moves with reasons, and a history', async () => {
    const o = await person();
    const nic = hex();
    const p = await partner(o, nic);
    const again = await h.exec(
      'admin',
      `INSERT INTO partner_orgs(kind,legal_name,nic_enc,nic_hash,email,phone,address,created_by) VALUES ('individual','Kasun','${ENC}','${nic}','k@x.lk','077','C','${o}')`,
    );
    expect(again).toMatch(/partner_orgs_nic_uq/);
    expect(
      await h.exec('admin', `INSERT INTO partner_orgs(kind,legal_name,email,phone,address,created_by) VALUES ('business','No Reg','b@x.lk','077','C','${o}')`),
    ).toMatch(/partner_orgs_identity_ck/);
    expect(await h.exec('admin', `UPDATE partner_orgs SET nic_hash = '${hex()}' WHERE id = '${p}'`)).toMatch(/never change/);
    expect(await h.exec('admin', `UPDATE partner_orgs SET status = 'suspended', status_reason = 'x' WHERE id = '${p}'`)).toMatch(/cannot go from applied to suspended/);
    expect(await h.exec('admin', `UPDATE partner_orgs SET status = 'needs_info' WHERE id = '${p}'`)).toMatch(/reason is needed/);
    await must(h, 'admin', `UPDATE partner_orgs SET status = 'needs_info', status_reason = 'Upload your NIC' WHERE id = '${p}'`);
    await must(h, 'admin', `UPDATE partner_orgs SET status = 'applied' WHERE id = '${p}'`);
    await must(h, 'admin', `UPDATE partner_orgs SET status = 'refused', status_reason = 'Not eligible' WHERE id = '${p}'`);
    expect(await h.exec('admin', `UPDATE partner_orgs SET status = 'active' WHERE id = '${p}'`)).toMatch(/refused partner is final/);
    expect(await h.exec('admin', `DELETE FROM partner_orgs WHERE id = '${p}'`)).toMatch(/never deleted/);
    expect(await h.scalar('admin', `SELECT string_agg(to_status, ',' ORDER BY seq) FROM partner_org_events WHERE partner_id = '${p}'`)).toBe(
      'applied,needs_info,applied,refused',
    );
    expect(await h.exec('admin', `DELETE FROM partner_org_events WHERE partner_id = '${p}'`)).toMatch(/never changed or deleted/);
    // A refused NIC may apply again.
    expect(await partner(o, nic)).toBeTruthy();
  });

  it('keeps an active owner; a removed member stays removed', async () => {
    const o = await person();
    const p = await partner(o);
    expect(await h.exec('admin', `UPDATE partner_members SET hub_role = 'admin' WHERE partner_id = '${p}'`)).toMatch(/at least one active owner/);
    expect(
      await h.exec('admin', `UPDATE partner_members SET status = 'removed', removed_at = now(), removed_by = 'x' WHERE partner_id = '${p}'`),
    ).toMatch(/at least one active owner/);
    const a = await person();
    await must(h, 'admin', `INSERT INTO partner_members(partner_id,user_id,email,hub_role,added_by) VALUES ('${p}','${a}','a@x.lk','finance','${o}')`);
    expect(await h.exec('admin', `UPDATE partner_members SET status = 'removed' WHERE user_id = '${a}'`)).toMatch(/records when and by whom/);
    await must(h, 'admin', `UPDATE partner_members SET status = 'removed', removed_at = now(), removed_by = '${o}' WHERE user_id = '${a}'`);
    expect(await h.exec('admin', `UPDATE partner_members SET status = 'active' WHERE user_id = '${a}'`)).toMatch(/stays removed/);
    expect(await h.exec('admin', `DELETE FROM partner_members WHERE user_id = '${a}'`)).toMatch(/removed, never deleted/);
  });

  it('lets a role go live only with an active partner, accepted terms and agreement, a verified ID, an owner with two-factor and a decision', async () => {
    const o = await person();
    const p = await partner(o);
    const r = await role(p);
    expect(await approve(r)).toMatch(/only for an active partner/);
    await must(h, 'admin', `UPDATE partner_orgs SET status = 'active' WHERE id = '${p}'`);
    expect(await approve(r)).toMatch(/terms of that role the partner accepted/);
    expect(await accept(p, referralTerms, o)).toBeNull();
    expect(await approve(r)).toMatch(/partner agreement is accepted/);
    expect(await accept(p, agreement, o)).toBeNull();
    expect(await approve(r)).toMatch(/verified identity document/);
    const id = await doc(p, 'nic', o);
    await must(h, 'admin', `UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-1' WHERE id = '${id}'`);
    expect(await approve(r)).toMatch(/two-factor/);
    const m = randomUUID();
    await must(h, 'admin', `INSERT INTO auth_user_mfa(id,user_id,secret_enc) VALUES ('${m}','${o}','${ENC}')`);
    await must(h, 'admin', `UPDATE auth_user_mfa SET status = 'active', enabled_at = now(), last_step = 1 WHERE id = '${m}'`);
    expect(await h.exec('admin', `UPDATE partner_roles SET status = 'active', terms_id = '${referralTerms}' WHERE id = '${r}'`)).toMatch(/BookOne decision/);
    expect(await approve(r)).toBeNull();
    expect(await h.scalar('admin', `SELECT (decided_at IS NOT NULL)::text FROM partner_roles WHERE id = '${r}'`)).toBe('true');
    expect(await h.exec('admin', `UPDATE partner_roles SET terms_id = NULL WHERE id = '${r}'`)).toMatch(/never change/);
    expect(await h.exec('admin', `UPDATE partner_roles SET status = 'suspended' WHERE id = '${r}'`)).toMatch(/reason is needed/);
    await must(h, 'admin', `UPDATE partner_roles SET status = 'suspended', decision_reason = 'Review' WHERE id = '${r}'`);
    await must(h, 'admin', `UPDATE partner_roles SET status = 'active' WHERE id = '${r}'`);
    // Terminating the organisation ends its roles.
    await must(h, 'admin', `UPDATE partner_orgs SET status = 'terminated', status_reason = 'Left the programme' WHERE id = '${p}'`);
    expect(await h.scalar('admin', `SELECT status FROM partner_roles WHERE id = '${r}'`)).toBe('terminated');
    expect(await h.exec('admin', `UPDATE partner_roles SET status = 'active' WHERE id = '${r}'`)).toMatch(/terminated role is final/);
    expect(await h.exec('admin', `INSERT INTO partner_roles(partner_id,role,status) VALUES ('${p}','support','active')`)).toMatch(/starts as applied/);
  });

  it('reviews a document once, under the partner folder, and never deletes it', async () => {
    const o = await person();
    const p = await partner(o);
    const other = await partner(await person());
    expect(
      await h.exec('admin', `INSERT INTO partner_documents(partner_id,kind,storage_key,file_name,content_type,size_bytes,uploaded_by)
                             VALUES ('${p}','nic','partners/${other}/documents/x.pdf','x.pdf','application/pdf',10,'${o}')`),
    ).toMatch(/partner_documents_key_ck/);
    const d = await doc(p, 'nic', o);
    expect(await h.exec('admin', `UPDATE partner_documents SET status = 'rejected', reviewed_by = 'op' WHERE id = '${d}'`)).toMatch(/says why/);
    await must(h, 'admin', `UPDATE partner_documents SET status = 'rejected', reviewed_by = 'op', review_note = 'Blurred' WHERE id = '${d}'`);
    expect(await h.exec('admin', `UPDATE partner_documents SET status = 'verified', reviewed_by = 'op' WHERE id = '${d}'`)).toMatch(/reviewed once/);
    expect(await h.exec('admin', `UPDATE partner_documents SET file_name = 'y.pdf' WHERE id = '${d}'`)).toMatch(/never changes/);
    expect(await h.exec('admin', `DELETE FROM partner_documents WHERE id = '${d}'`)).toMatch(/never deleted/);
  });

  it('verifies a payout account only with a verified bank proof, not by a member; a change replaces it and waits', async () => {
    const o = await person();
    const p = await partner(o);
    const nic = await doc(p, 'nic', o);
    expect(
      await h.exec('admin', `INSERT INTO partner_payout_accounts(partner_id,bank_name,branch,account_name,account_no_enc,account_no_hash,account_last4,proof_document_id,created_by)
                             VALUES ('${p}','BOC','Colombo','Kasun Perera','${ENC}','${hex()}','1234','${nic}','${o}')`),
    ).toMatch(/bank letter or statement/);
    const account = async () => {
      const proof = await doc(p, 'bank_proof', o);
      const id = randomUUID();
      await must(h, 'admin', `INSERT INTO partner_payout_accounts(id,partner_id,bank_name,branch,account_name,account_no_enc,account_no_hash,account_last4,proof_document_id,created_by)
        VALUES ('${id}','${p}','BOC','Colombo','Kasun Perera','${ENC}','${hex()}','1234','${proof}','${o}')`);
      return { id, proof };
    };
    const a = await account();
    expect(await h.exec('admin', `UPDATE partner_payout_accounts SET status = 'verified', reviewed_by = 'op' WHERE id = '${a.id}'`)).toMatch(/verify the bank letter/);
    await must(h, 'admin', `UPDATE partner_documents SET status = 'verified', reviewed_by = 'op' WHERE id = '${a.proof}'`);
    expect(await h.exec('admin', `UPDATE partner_payout_accounts SET status = 'verified', reviewed_by = '${o}' WHERE id = '${a.id}'`)).toMatch(/does not verify its own/);
    await must(h, 'admin', `UPDATE partner_payout_accounts SET status = 'verified', reviewed_by = 'op' WHERE id = '${a.id}'`);
    expect(await h.scalar('admin', `SELECT (usable_from = public.colombo_today())::text FROM partner_payout_accounts WHERE id = '${a.id}'`)).toBe('true');
    expect(await h.exec('admin', `UPDATE partner_payout_accounts SET account_last4 = '9999' WHERE id = '${a.id}'`)).toMatch(/never change/);
    const b = await account();
    await must(h, 'admin', `UPDATE partner_documents SET status = 'verified', reviewed_by = 'op' WHERE id = '${b.proof}'`);
    await must(h, 'admin', `UPDATE partner_payout_accounts SET status = 'verified', reviewed_by = 'op' WHERE id = '${b.id}'`);
    expect(await h.scalar('admin', `SELECT status FROM partner_payout_accounts WHERE id = '${a.id}'`)).toBe('replaced');
    expect(await h.scalar('admin', `SELECT (usable_from - public.colombo_today())::text FROM partner_payout_accounts WHERE id = '${b.id}'`)).toBe('7');
    expect(await h.exec('admin', `UPDATE partner_payout_accounts SET status = 'verified' WHERE id = '${a.id}'`)).toMatch(/cannot go from replaced/);
  });

  it('keeps sent notifications final and unchanged; queues an event once', async () => {
    const key = `test:${randomUUID()}`;
    const ins = `INSERT INTO notification_outbox(dedupe_key,recipient_email,template,subject,body_text) VALUES ('${key}','a@bookone.test','t','S','B')`;
    await must(h, 'admin', ins);
    expect(await h.exec('admin', ins)).toMatch(/notification_outbox_dedupe_uq/);
    expect(await h.exec('admin', `UPDATE notification_outbox SET subject = 'x' WHERE dedupe_key = '${key}'`)).toMatch(/never changes/);
    await must(h, 'admin', `UPDATE notification_outbox SET status = 'sent', sent_at = now(), attempts = 1 WHERE dedupe_key = '${key}'`);
    expect(await h.exec('admin', `UPDATE notification_outbox SET status = 'queued' WHERE dedupe_key = '${key}'`)).toMatch(/sent message is final/);
    expect(await h.exec('admin', `DELETE FROM notification_outbox WHERE dedupe_key = '${key}'`)).toMatch(/keeps what was sent/);
  });

  it('is invisible to a company connection, and a Hub connection sees only its own partner', async () => {
    const tables = [
      'notification_outbox', 'user_notifications', 'programme_terms', 'partner_orgs', 'partner_org_events', 'partner_members',
      'partner_roles', 'partner_documents', 'partner_payout_accounts', 'partner_terms_acceptances', 'partner_programme_settings',
    ];
    for (const t of tables) expect(await h.scalar('app', `SELECT count(*) FROM ${t}`), t).toBe('0');
    const mine = await partner(await person());
    const sql = h.connect('app');
    try {
      const rows = await sql.begin(async (tx) => {
        await tx`SELECT set_config('app.current_partner_id', ${mine}, true)`;
        const orgs = await tx`SELECT id FROM partner_orgs`;
        const terms = await tx`SELECT count(*)::int AS n FROM programme_terms`;
        return { orgs: orgs.map((r) => String(r.id)), terms: Number(terms[0]!.n) };
      });
      expect(rows.orgs).toEqual([mine]);
      expect(rows.terms).toBeGreaterThanOrEqual(2);
    } finally {
      await sql.end();
    }
  });
});
