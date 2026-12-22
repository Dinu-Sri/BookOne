/**
 * The support share (migration 108, docs/PARTNER_PROGRAMME_DESIGN.md 10.3, 9.4-9.7, 13.1). Guard G26 part 5: what a
 * client's payment earns its support partner, month by month; the quality gate; the cap with referral commission; refunds;
 * the monthly booking of each programme on its own; the start date; and never for the partner's own company.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, seedCleanCompany, type Company } from './clean-company';
import { liveReferrer, plant } from './partner-fixtures';
import { createHarness, runPostgres, type Harness } from './pg-harness';
import { clientCompany, liveSupportPartner, paidInvoice, plantAttribution, plantLink, plantTickets, proposeSql, refundOf, shareFrom, today } from './support-fixtures';

describe.skipIf(!runPostgres)('support share (108)', () => {
  let h: Harness;
  let b: Company;
  const run = () => h.scalar('admin', `SELECT public.referral_run_once()::text`);
  /** kind:month:rate:amount of a partner's support rows; months counted from `from`. */
  const rows = (partner: string, kind = 'accrue') =>
    h.scalar('admin', `SELECT coalesce(string_agg(rate_bp || ':' || amount, ',' ORDER BY service_month, created_at), '') FROM partner_commission_entries WHERE partner_id = '${partner}' AND programme = 'support' AND kind = '${kind}'`);
  const sum = (partner: string, kind: string) =>
    h.scalar('admin', `SELECT coalesce(sum(amount), 0) FROM partner_commission_entries WHERE partner_id = '${partner}' AND programme = 'support' AND kind = '${kind}'`);

  beforeAll(async () => {
    h = await createHarness('support108', ['sentinel_tables.sql']);
    b = await seedCleanCompany(h);
    await shareFrom(h, `DATE '2020-01-01'`);
  }, 180_000);
  afterAll(() => h?.drop());

  describe('what a payment earns', () => {
    it('gives 20 % of the licence, once, to the partner in force on the first day of the month, held 45 days', async () => {
      const p = await liveSupportPartner(h);
      const c = await clientCompany(h);
      await plantLink(h, c.tenant, p.id, `${today} - 90`);
      const inv = await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 5`, cleared: `${today} - 2` });
      await run();
      await run();
      expect(await rows(p.id)).toBe('2000:1500.00');
      expect(await h.scalar('admin', `SELECT release_on - ${today} FROM partner_commission_entries WHERE payment_id = '${inv.payment}' AND programme = 'support'`)).toBe('43');
      expect(await rows(p.id, 'release')).toBe('');
    });

    it('releases the whole month after the hold', async () => {
      const p = await liveSupportPartner(h);
      const c = await clientCompany(h);
      await plantLink(h, c.tenant, p.id, `${today} - 90`);
      await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 60` });
      await run();
      await run();
      expect(await sum(p.id, 'release')).toBe('1500.00');
      expect(await h.scalar('admin', `SELECT public.partner_payable_balance('${p.id}')`)).toBe('1500.00');
    });

    it('gives nothing before the start date, without a link, for AI credits, or to a link that began after the month', async () => {
      const p = await liveSupportPartner(h);
      const c = await clientCompany(h);
      const other = await clientCompany(h);
      await plantLink(h, c.tenant, p.id, `${today} - 10`);
      await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 20` });
      await paidInvoice(h, other.tenant, b.tenant, { start: `${today} - 5` });
      const ai = await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 5` });
      await plant(h, `UPDATE platform_invoice_lines SET product_code = (SELECT code FROM platform_products WHERE kind = 'ai_pack' LIMIT 1) WHERE invoice_id = '${ai.invoice}';`);
      await run();
      expect(await rows(p.id)).toBe('');
      await shareFrom(h, `${today} + 1`);
      await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 1` });
      await run();
      expect(await rows(p.id)).toBe('');
      await shareFrom(h, null);
      await run();
      expect(await rows(p.id)).toBe('');
      await shareFrom(h, `DATE '2020-01-01'`);
      await run();
      expect(await rows(p.id)).toBe('2000:1500.00');
    });

    it('splits a yearly payment by month to the cent, between the partners in force, and only months that have begun', async () => {
      const p = await liveSupportPartner(h);
      const q = await liveSupportPartner(h);
      const c = await clientCompany(h);
      const start = `(${today} - interval '4 months')::date`;
      await plantLink(h, c.tenant, p.id, `${today} - 200`, `(${today} - interval '2 months')::date`);
      await plantLink(h, c.tenant, q.id, `(${today} - interval '2 months')::date`);
      const inv = await paidInvoice(h, c.tenant, b.tenant, { start, period: 'year', net: 10000 });
      await run();
      const month = (id: string) => h.scalar('admin', `SELECT string_agg(to_char(service_month, 'YYYY-MM-DD'), ',' ORDER BY service_month) FROM partner_commission_entries WHERE partner_id = '${id}' AND kind = 'accrue'`);
      const day = (n: number) => h.scalar('admin', `SELECT to_char(${start} + interval '${n} months', 'YYYY-MM-DD')`);
      expect(await month(p.id)).toBe([await day(0), await day(1)].join(','));
      expect((await month(q.id)).split(',').length).toBeGreaterThanOrEqual(2);
      expect((await month(q.id)).split(',')[0]).toBe(await day(2));
      expect(await h.scalar('admin', `SELECT string_agg(basis || ':' || amount, ',' ORDER BY service_month) FROM partner_commission_entries WHERE partner_id = '${p.id}'`)).toBe('833.33:166.67,833.34:166.67');
      expect(await h.scalar('admin', `SELECT sum(coreguard.half_up_share(1000000, k + 1, 12) - coreguard.half_up_share(1000000, k, 12)) FROM generate_series(0, 11) k`)).toBe('1000000');
      expect(await h.scalar('admin', `SELECT count(*) FROM partner_commission_entries WHERE payment_id = '${inv.payment}' AND service_month > ${today}`)).toBe('0');
    });

    it('gives way to the referral commission at the 35 % cap', async () => {
      const p = await liveSupportPartner(h);
      const r = await liveReferrer(h);
      for (const [rate, expected] of [[1500, '2000:1500.00'], [2500, '1000:750.00'], [3500, '']] as const) {
        const q = await liveSupportPartner(h);
        const c = await clientCompany(h);
        await plantLink(h, c.tenant, q.id, `${today} - 90`);
        await plantAttribution(h, c.tenant, r.id, rate);
        await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 5` });
        await run();
        expect(await rows(q.id), `referral at ${rate}`).toBe(expected);
      }
      // One partner earns both.
      const c = await clientCompany(h);
      await plantLink(h, c.tenant, p.id, `${today} - 90`);
      await plantAttribution(h, c.tenant, p.id);
      await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 5` });
      await run();
      expect(await h.scalar('admin', `SELECT string_agg(programme || ':' || amount, ',' ORDER BY programme) FROM partner_commission_entries WHERE partner_id = '${p.id}' AND kind = 'accrue'`)).toBe('referral:1125.00,support:1500.00');
    });
  });

  describe('refunds', () => {
    it('takes back the refunded part, once, and leaves the referral clawback as it was', async () => {
      const p = await liveSupportPartner(h);
      const c = await clientCompany(h);
      await plantLink(h, c.tenant, p.id, `${today} - 90`);
      await plantAttribution(h, c.tenant, p.id);
      const inv = await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 60` });
      await run();
      await refundOf(h, c.tenant, b.tenant, inv.invoice, 2950);
      await run();
      await run();
      const back = () => h.scalar('admin', `SELECT string_agg(programme || ':' || s, ',' ORDER BY programme) FROM (SELECT programme, sum(amount) AS s FROM partner_commission_entries WHERE partner_id = '${p.id}' AND kind = 'clawback' GROUP BY 1) x`);
      expect(await back()).toBe('referral:375.00,support:500.00');
      await refundOf(h, c.tenant, b.tenant, inv.invoice, 5900);
      await run();
      expect(await back()).toBe('referral:1125.00,support:1500.00');
      expect(await h.scalar('admin', `SELECT public.partner_payable_balance('${p.id}')`)).toBe('0.00');
    });

    it('takes back a second refund of the same day, or with an earlier date, whatever its id', async () => {
      const p = await liveSupportPartner(h);
      const c = await clientCompany(h);
      await plantLink(h, c.tenant, p.id, `${today} - 90`);
      const inv = await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 60` });
      await run();
      const tail = p.id.slice(8);
      await refundOf(h, c.tenant, b.tenant, inv.invoice, 2950, today, `ffffffff${tail}`);
      await run();
      expect(await sum(p.id, 'clawback')).toBe('500.00');
      await refundOf(h, c.tenant, b.tenant, inv.invoice, 2950, today, `00000000${tail}`);
      await run();
      expect(await sum(p.id, 'clawback')).toBe('1000.00');
      await refundOf(h, c.tenant, b.tenant, inv.invoice, 2950, `${today} - 3`, `11111111${tail}`);
      await run();
      await run();
      expect(await sum(p.id, 'clawback')).toBe('1500.00');
    });

    it('takes back every month of a refunded year and gives nothing for its later months', async () => {
      const p = await liveSupportPartner(h);
      const c = await clientCompany(h);
      await plantLink(h, c.tenant, p.id, `${today} - 200`);
      const inv = await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 70`, period: 'year', net: 12000 });
      await run();
      expect(await rows(p.id)).toBe('2000:200.00,2000:200.00,2000:200.00');
      await refundOf(h, c.tenant, b.tenant, inv.invoice, inv.total / 2);
      await run();
      expect(await sum(p.id, 'clawback')).toBe('300.00');
      await refundOf(h, c.tenant, b.tenant, inv.invoice, inv.total / 2);
      await run();
      expect(await sum(p.id, 'clawback')).toBe('600.00');
      expect(await h.scalar('admin', `SELECT count(*) FROM public.support_share_due('${inv.payment}')`)).toBe('0');
    });
  });

  describe('the guard', () => {
    it('refuses a share with another rate, amount, month, partner or release day, and any change', async () => {
      const p = await liveSupportPartner(h);
      const other = await liveSupportPartner(h);
      const c = await clientCompany(h);
      const l = await plantLink(h, c.tenant, p.id, `${today} - 90`);
      const inv = await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 5` });
      const accrue = (o: { partner?: string; month?: string; basis?: string; rate?: number; amount?: string; release?: string } = {}) =>
        h.exec(
          'admin',
          `INSERT INTO partner_commission_entries(partner_id,kind,programme,support_link_id,service_month,payment_id,basis,rate_bp,amount,release_on,created_by)
           VALUES ('${o.partner ?? p.id}','accrue','support','${l}',${o.month ?? `${today} - 5`},'${inv.payment}',${o.basis ?? '7500'},${o.rate ?? 2000},${o.amount ?? '1500'},${o.release ?? `${today} + 40`},'x')`,
        );
      expect(await accrue({ partner: other.id })).toMatch(/G26.*support partner on the first day/);
      expect(await accrue({ month: `${today}` })).toMatch(/support partner on the first day/);
      expect(await accrue({ rate: 2500, amount: '1875' })).toMatch(/G26.*rate/);
      expect(await accrue({ amount: '1600' })).toMatch(/G26.*month's part/);
      expect(await accrue({ basis: '8850', amount: '1770' })).toMatch(/month's part/);
      expect(await accrue({ release: `${today}` })).toMatch(/released the hold after/);
      expect(await accrue()).toBeNull();
      expect(await accrue()).toMatch(/partner_support_accrue_uq/);
      expect(await h.exec('admin', `UPDATE partner_commission_entries SET amount = 1 WHERE payment_id = '${inv.payment}'`)).toMatch(/never changed or deleted/);
      const e = await h.scalar('admin', `SELECT id FROM partner_commission_entries WHERE payment_id = '${inv.payment}'`);
      const act = (kind: string, programme: string, payment = 'NULL') =>
        h.exec('admin', `INSERT INTO partner_commission_entries(partner_id,kind,programme,accrue_id,payment_id,amount,created_by) VALUES ('${p.id}','${kind}','${programme}','${e}',${payment},1,'x')`);
      expect(await act('release', 'referral')).toMatch(/same partner and attribution/);
      expect(await act('release', 'support')).toMatch(/G26|shape_ck/);
    });

    it('starts once, today or later, and never moves after that', async () => {
      const set = (v: string) => h.exec('admin', `UPDATE partner_programme_settings SET support_share_from = ${v} WHERE id = 1`);
      expect(await set(`${today} + 5`)).toMatch(/G26.*has started/);
      await shareFrom(h, null);
      expect(await set(`${today} - 1`)).toMatch(/never in the past/);
      expect(await set(`${today} + 5`)).toBeNull();
      expect(await set(`${today} + 9`)).toBeNull();
      expect(await set('NULL')).toBeNull();
      expect(await set(today)).toBeNull();
      expect(await set('NULL')).toMatch(/has started/);
      await shareFrom(h, `DATE '2020-01-01'`);
    });

    it('refuses a partner supporting its own company, but not one whose person is an ordinary member', async () => {
      const p = await liveSupportPartner(h);
      const own = await clientCompany(h);
      const client = await clientCompany(h);
      await plant(
        h,
        `UPDATE tenant_memberships SET user_id = '${p.agent}' WHERE tenant_id = '${own.tenant}' AND user_id = '${own.owner}';
         UPDATE tenant_memberships SET user_id = '${p.agent}' WHERE tenant_id = '${client.tenant}' AND user_id = '${client.viewer}';`,
      );
      expect(await h.exec('admin', proposeSql(own, p, { by: own.admin }))).toMatch(/G26.*its own company/);
      const id = randomUUID();
      expect(await h.exec('admin', proposeSql(client, p, { id }))).toBeNull();
      expect(await h.scalar('admin', `SELECT support_link_accept('${id}','${p.owner}')`)).toBe('active');
      const v1 = await h.scalar('admin', `SELECT id FROM programme_terms WHERE role = 'support' AND version = 1`);
      expect(await h.scalar('admin', `SELECT terms_id FROM support_links WHERE id = '${id}'`)).toBe(v1);
      expect(await h.exec('admin', `UPDATE support_links SET terms_id = NULL WHERE id = '${id}'`)).toMatch(/keeps the terms/);
    });
  });

  describe('the quality gate', () => {
    const q0 = `date_trunc('quarter', now() AT TIME ZONE 'Asia/Colombo')::date`;
    const lastQuarter = `(${q0} - interval '3 months')::date`;
    const review = (partner: string, quarter: string, outcome: string) =>
      plant(
        h,
        `INSERT INTO support_quality_reviews(partner_id,quarter,effective_from,terms_id,answers_due,answers_on_time,ratings,ratings_good,met,outcome)
         VALUES ('${partner}',${quarter},(${quarter} + interval '3 months')::date,public.support_partner_terms('${partner}'),10,5,10,5,${outcome === 'ok'},'${outcome}');`,
      );
    const outcome = (partner: string) =>
      h.scalar('admin', `SELECT outcome || ':' || answers_on_time || '/' || answers_due || ':' || ratings_good || '/' || ratings FROM support_quality_reviews WHERE partner_id = '${partner}' AND quarter = ${lastQuarter}`);
    const world = async () => {
      const p = await liveSupportPartner(h);
      const c = await clientCompany(h);
      await plantLink(h, c.tenant, p.id, `${today} - 400`);
      return { p, c };
    };

    it('warns after a quarter below, reduces after a second, and restores when a quarter meets both levels', async () => {
      const first = await world();
      await plantTickets(h, first.c.tenant, first.p.id, `${lastQuarter} + 10`, { count: 10, late: 2 });
      const second = await world();
      await review(second.p.id, `(${q0} - interval '6 months')::date`, 'warning');
      await plantTickets(h, second.c.tenant, second.p.id, `${lastQuarter} + 10`, { count: 10, bad: 3 });
      const back = await world();
      await review(back.p.id, `(${q0} - interval '6 months')::date`, 'reduced');
      await plantTickets(h, back.c.tenant, back.p.id, `${lastQuarter} + 10`, { count: 20, late: 3, bad: 4 });
      const quiet = await world();
      await plantTickets(h, quiet.c.tenant, quiet.p.id, `${lastQuarter} + 10`, { count: 4, late: 4, bad: 4 });
      await run();
      await run();
      expect(await outcome(first.p.id)).toBe('warning:8/10:10/10');
      expect(await outcome(second.p.id)).toBe('reduced:10/10:7/10');
      expect(await outcome(back.p.id)).toBe('ok:17/20:16/20');
      expect(await outcome(quiet.p.id)).toBe('ok:0/4:0/4');
    });

    it('pays 10 % for months after a reduced review and the full share for months before it', async () => {
      const { p, c } = await world();
      await review(p.id, `(${q0} - interval '6 months')::date`, 'warning');
      await plantTickets(h, c.tenant, p.id, `${lastQuarter} + 10`, { count: 10, late: 5 });
      await paidInvoice(h, c.tenant, b.tenant, { start: `${q0} - 20` });
      await paidInvoice(h, c.tenant, b.tenant, { start: q0 });
      await run();
      expect(await rows(p.id)).toBe('2000:1500.00,1000:750.00');
    });

    it('refuses a review with other figures or another outcome, too early, and any change', async () => {
      const { p, c } = await world();
      await plantTickets(h, c.tenant, p.id, `${lastQuarter} + 10`, { count: 10, late: 5 });
      const insert = (o: { quarter?: string; onTime?: number; met?: boolean; outcome?: string } = {}) =>
        h.exec(
          'admin',
          `INSERT INTO support_quality_reviews(partner_id,quarter,effective_from,terms_id,answers_due,answers_on_time,ratings,ratings_good,met,outcome)
           VALUES ('${p.id}',${o.quarter ?? lastQuarter},(${o.quarter ?? lastQuarter} + interval '3 months')::date,public.support_partner_terms('${p.id}'),10,${o.onTime ?? 5},10,10,${o.met ?? false},'${o.outcome ?? 'warning'}')`,
        );
      expect(await insert({ quarter: q0 })).toMatch(/once it has ended/);
      expect(await insert({ onTime: 10, met: true, outcome: 'ok' })).toMatch(/figures of the partner/);
      expect(await insert({ outcome: 'reduced' })).toMatch(/outcome follows/);
      expect(await insert({ met: true, outcome: 'ok' })).toMatch(/outcome follows/);
      expect(await insert()).toBeNull();
      expect(await h.exec('admin', `UPDATE support_quality_reviews SET outcome = 'ok' WHERE partner_id = '${p.id}'`)).toMatch(/never changed/);
      expect(await h.exec('admin', `DELETE FROM support_quality_reviews WHERE partner_id = '${p.id}'`)).toMatch(/never changed/);
      expect(await h.exec('admin', `UPDATE support_quality_reviews SET told_at = now() WHERE partner_id = '${p.id}'`)).toBeNull();
    });
  });

  describe('booking and adjustments', () => {
    it('books commission and support share of one month on their own bills', async () => {
      const r = await liveReferrer(h);
      const party = randomUUID();
      const month = await h.scalar('admin', `SELECT to_char(date_trunc('month', ${today} - interval '1 month'), 'YYYY-MM-DD')`);
      await must(h, 'admin', `INSERT INTO parties(id,tenant_id,name) VALUES ('${party}','${b.tenant}','P'); INSERT INTO partner_billing_parties(partner_id,billing_tenant_id,party_id,created_by) VALUES ('${r.id}','${b.tenant}','${party}','o')`);
      await plant(
        h,
        `INSERT INTO partner_commission_entries(partner_id,kind,programme,amount,reason,created_by,approved_by,created_at) VALUES
           ('${r.id}','adjust','referral',1000,'x','o1','o2','${month} 10:00+05:30'),('${r.id}','adjust','support',-300,'x','o1','o2','${month} 10:00+05:30');`,
      );
      const doc = async (type: string, total: number) => {
        const id = randomUUID();
        await must(h, 'admin', `INSERT INTO business_documents(id,tenant_id,party_id,document_type,document_number,status,posted_at,total) VALUES ('${id}','${b.tenant}','${party}','${type}','B-${id.slice(0, 6)}','open',now(),${total})`);
        return id;
      };
      const book = (programme: string, kind: string, amount: number, id: string) =>
        h.exec('admin', `INSERT INTO partner_commission_bookings(partner_id,billing_tenant_id,month,programme,kind,amount,document_id,created_by) VALUES ('${r.id}','${b.tenant}','${month}','${programme}','${kind}',${amount},'${id}','o')`);
      expect(await book('referral', 'bill', 700, await doc('purchase', 700))).toMatch(/net commission \(1000/);
      const bill = await doc('purchase', 1000);
      expect(await book('referral', 'bill', 1000, bill)).toBeNull();
      expect(await book('support', 'debit_note', 300, await doc('purchase_return', 300))).toBeNull();
      expect(await book('support', 'debit_note', 300, await doc('purchase_return', 300))).toMatch(/partner_commission_bookings_uq_programme/);
    });

    it('keeps an adjustment and its entry in one programme', async () => {
      const r = await liveReferrer(h);
      const id = randomUUID();
      await must(h, 'admin', `INSERT INTO partner_commission_adjustments(id,partner_id,programme,amount,reason,proposed_by) VALUES ('${id}','${r.id}','support',50,'Fix it','o1')`);
      const approve = (programme: string) => {
        const e = randomUUID();
        return h.exec(
          'admin',
          `BEGIN; INSERT INTO partner_commission_entries(id,partner_id,kind,programme,amount,reason,created_by,approved_by) VALUES ('${e}','${r.id}','adjust','${programme}',50,'Fix it','o1','o2');
           UPDATE partner_commission_adjustments SET status = 'approved', decided_by = 'o2', decided_at = now(), entry_id = '${e}' WHERE id = '${id}'; COMMIT;`,
        );
      };
      expect(await approve('referral')).toMatch(/same programme/);
      expect(await approve('support')).toBeNull();
    });
  });

  it('shows a partner only its own reviews, and a company none', async () => {
    expect(await h.scalar('app', `SELECT count(*) FROM support_quality_reviews`)).toBe('0');
    const p = await h.scalar('admin', `SELECT partner_id FROM support_quality_reviews LIMIT 1`);
    const n = await h.scalar('admin', `SELECT count(*) FROM support_quality_reviews WHERE partner_id = '${p}'`);
    const sql = h.connect('app');
    try {
      const got = await sql.begin(async (tx) => {
        await tx`SELECT set_config('app.current_partner_id', ${p}, true)`;
        return tx`SELECT count(*)::text AS n FROM support_quality_reviews`;
      });
      expect(got[0]!.n).toBe(n);
    } finally {
      await sql.end();
    }
  });
});
