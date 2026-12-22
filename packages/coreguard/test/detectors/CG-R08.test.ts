import { detector } from '../detector';
import { plant } from '../partner-fixtures';
import type { Harness } from '../pg-harness';
import type { Company } from '../clean-company';
import { liveSupportPartner, paidInvoice, plantLink, refundOf, shareFrom, today } from '../support-fixtures';

/**
 * CG-R08: each month a cleared payment pays for earns the support partner in force on its first day its share, once;
 * refunds take back their part; and an owner's partnership does not support its own company (migration 108; design 10.3).
 */
let ref = '';
let at = '';
const day = (h: Harness, sql: string) => h.scalar('admin', `SELECT (${sql})::text`);

/** A client since 90 days with one month paid 10 days ago: LKR 1,500.00 due at 20 %. */
async function world(h: Harness, c: Company) {
  await shareFrom(h, `${today} - 80`);
  const p = await liveSupportPartner(h);
  const link = await plantLink(h, c.tenant, p.id, `${today} - 90`);
  const inv = await paidInvoice(h, c.tenant, c.tenant, { start: `${today} - 10` });
  return { p, link, ...inv };
}
const accrue = (w: Awaited<ReturnType<typeof world>>, amount: string, month = `${today} - 10`, payment = w.payment) =>
  `INSERT INTO partner_commission_entries(partner_id,kind,programme,support_link_id,service_month,payment_id,basis,rate_bp,amount,release_on,created_by)
   VALUES ('${w.p.id}','accrue','support','${w.link}',${month},'${payment}',7500,2000,${amount},${today} + 35,'job');`;
const entryOf = (h: Harness, payment: string) => h.scalar('admin', `SELECT id FROM partner_commission_entries WHERE payment_id = '${payment}' AND kind = 'accrue'`);
const restore = (h: Harness) => shareFrom(h, null);

detector('CG-R08', [
  {
    name: 'accepts what the commission job writes, a refund included, and a payment that cleared today',
    plant: async (h, c) => {
      const w = await world(h, c);
      await h.scalar('admin', `SELECT public.referral_run_once()::text`);
      await refundOf(h, c.tenant, c.tenant, w.invoice, 2950, `${today} - 5`);
      await h.scalar('admin', `SELECT public.referral_run_once()::text`);
      await paidInvoice(h, c.tenant, c.tenant, { start: today });
    },
    expect: () => [],
    restore,
  },
  {
    name: 'finds a month without its support share, with the amount due',
    plant: async (h, c) => {
      const w = await world(h, c);
      at = await day(h, `${today} - 10`);
      ref = `${w.payment}:${at}`;
    },
    expect: () => [{ subject: { kind: 'missing', ref }, difference: '150000', severity: 'high' }],
    restore,
  },
  {
    name: 'finds a share of the wrong amount, by how much',
    plant: async (h, c) => {
      const w = await world(h, c);
      await plant(h, accrue(w, '1600'));
      ref = await entryOf(h, w.payment);
    },
    expect: () => [{ subject: { kind: 'wrong', ref }, difference: '10000' }],
    restore,
  },
  {
    name: 'finds a share for a month before the link and before the share started',
    plant: async (h, c) => {
      const w = await world(h, c);
      await plant(h, accrue(w, '1500'));
      const early = await paidInvoice(h, c.tenant, c.tenant, { start: `${today} - 120` });
      await plant(h, accrue(w, '1500', `${today} - 120`, early.payment));
      ref = await entryOf(h, early.payment);
    },
    expect: () => [{ subject: { kind: 'outside', ref }, difference: '150000' }],
    restore,
  },
  {
    name: 'finds a refund that did not take its part back',
    plant: async (h, c) => {
      const w = await world(h, c);
      await plant(h, accrue(w, '1500'));
      await refundOf(h, c.tenant, c.tenant, w.invoice, 2950, `${today} - 5`);
      ref = `${w.invoice}:${await day(h, `${today} - 10`)}`;
    },
    expect: () => [{ subject: { kind: 'clawback', ref }, difference: '-50000' }],
    restore,
  },
  {
    name: 'finds a company whose owner joined its support partner afterwards',
    plant: async (h, c) => {
      await shareFrom(h, null);
      const p = await liveSupportPartner(h);
      ref = await plantLink(h, c.tenant, p.id, `${today} - 90`);
      await plant(h, `INSERT INTO tenant_memberships(tenant_id,user_id,role) VALUES ('${c.tenant}','${p.agent}','owner');`);
    },
    expect: () => [{ subject: { kind: 'own_company', ref }, difference: null }],
    restore,
  },
]);
