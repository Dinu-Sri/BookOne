import { randomUUID } from 'node:crypto';
import { must } from '../clean-company';
import { detector } from '../detector';
import { hex64, liveReferrer, plant } from '../partner-fixtures';
import type { Harness } from '../pg-harness';

/**
 * CG-R06: a company is never attributed to a partner its own people belong to, or with its registration number, and
 * never to two partners at once (migration 103; design 9.8).
 */
let ref = '';
const members = (h: Harness) =>
  must(
    h,
    'admin',
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS email varchar(320);
     CREATE TABLE IF NOT EXISTS tenant_memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
       user_id uuid NOT NULL REFERENCES users(id), role varchar(50) NOT NULL DEFAULT 'owner', status varchar(20) NOT NULL DEFAULT 'active', voided_at timestamptz);`,
  );
const attributeSql = (id: string, tenant: string, partner: string, status = 'pending', reg = 'NULL') =>
  `INSERT INTO referral_attributions(id,tenant_id,partner_id,source,terms_id,rate_bp,status,company_reg_hash,reason,evidence,created_by)
   SELECT '${id}','${tenant}','${partner}','manual',id,1500,'${status}',${reg},'Planted','Planted','operator-1'
     FROM programme_terms WHERE role = 'referrer' AND version = 1;`;

detector('CG-R06', [
  {
    name: 'accepts an attribution to an unrelated partner, and an old void one to a related partner',
    plant: async (h, c) => {
      await members(h);
      const email = `${randomUUID()}@bookone.test`;
      const related = await liveReferrer(h, { email });
      await must(h, 'admin', `UPDATE users SET email = '${email}' WHERE id = '${c.user}'; INSERT INTO tenant_memberships(tenant_id,user_id) VALUES ('${c.tenant}','${c.user}')`);
      await plant(h, attributeSql(randomUUID(), c.tenant, related.id, 'void'));
      await plant(h, attributeSql(randomUUID(), c.tenant, (await liveReferrer(h)).id));
    },
    expect: () => [],
  },
  {
    name: 'finds a partner whose member is a person in the company',
    plant: async (h, c) => {
      await members(h);
      const email = `${randomUUID()}@bookone.test`;
      const p = await liveReferrer(h, { email });
      ref = randomUUID();
      await plant(h, attributeSql(ref, c.tenant, p.id));
      await must(h, 'admin', `UPDATE users SET email = '${email.toUpperCase()}' WHERE id = '${c.user}'; INSERT INTO tenant_memberships(tenant_id,user_id) VALUES ('${c.tenant}','${c.user}')`);
    },
    expect: () => [{ subject: { kind: 'shared_member', ref }, difference: null, severity: 'high' }],
  },
  {
    name: 'finds a partner with the company registration number',
    plant: async (h, c) => {
      const nic = hex64();
      const p = await liveReferrer(h, { nic });
      ref = randomUUID();
      await plant(h, attributeSql(ref, c.tenant, p.id, 'pending', `'${nic}'`));
    },
    expect: () => [{ subject: { kind: 'shared_registration', ref }, difference: null }],
  },
  {
    name: 'finds two live attributions for one company',
    plant: async (h, c) => {
      ref = randomUUID();
      await plant(
        h,
        `DROP INDEX IF EXISTS referral_attributions_live_uq;
         ${attributeSql(randomUUID(), c.tenant, (await liveReferrer(h)).id)}
         ${attributeSql(ref, c.tenant, (await liveReferrer(h)).id)}`,
      );
    },
    expect: (c) => [{ subject: { kind: 'two_live', ref: c.tenant }, difference: null }],
    // Put the shared database back: void the second one and restore the unique index.
    restore: async (h) => {
      await plant(
        h,
        `UPDATE referral_attributions SET status = 'void', end_reason = 'test' WHERE id = '${ref}';
         CREATE UNIQUE INDEX IF NOT EXISTS referral_attributions_live_uq ON public.referral_attributions (tenant_id) WHERE status IN ('proposed', 'pending', 'active');`,
      );
    },
  },
]);
