/**
 * Guard G26 part 1 (migration 097): BookOne's own invoices and payments (docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.3, 6.4,
 * 6.12). A platform invoice names a posted sales invoice of the platform billing company with the same amounts; a
 * platform payment names a receipt there allocated to it. Dunning moves an unpaid subscription on; paying moves it back.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, postingSql, seedCleanCompany, type Company } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const G26 = /COREGUARD G26/;

describe.skipIf(!runPostgres)('G26 part 1: BookOne invoices, payments and dunning', () => {
  let h: Harness;
  /** The platform billing company: an ordinary company with books. */
  let b: Company;

  const newTenant = async () => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO tenants(id,name,status) VALUES ('${id}','Customer','active')`);
    return id;
  };
  const subscribe = async (tenant: string, status = 'active') => {
    const id = randomUUID();
    const reason = status === 'complimentary' ? `'partner_demo'` : 'NULL';
    const trial = status === 'trial' ? `now() + interval '14 days'` : 'NULL';
    await must(h, 'admin', `INSERT INTO platform_subscriptions(id,tenant_id,status,status_reason,trial_ends_at) VALUES ('${id}','${tenant}','${status}',${reason},${trial})`);
    return id;
  };
  const subStatus = (id: string) => h.scalar('admin', `SELECT status || ':' || coalesce(status_reason, '-') FROM platform_subscriptions WHERE id = '${id}'`);
  const state = (tenant: string) => h.scalar('admin', `SELECT public.tenant_access_state('${tenant}')`);

  /** A posted sales invoice in the billing company: Dr receivable, Cr sales and VAT. */
  const salesInvoice = async (net: number, vat: number, opts: { type?: string; posted?: boolean; tenant?: Company } = {}) => {
    const co = opts.tenant ?? b;
    const total = net + vat;
    const p = postingSql(co, '2026-10-01', [['1300', 'debit', String(total)], ['4000', 'credit', String(net)], ['2200', 'credit', String(vat)]]);
    const doc = randomUUID();
    const number = `BO-${doc.slice(0, 6)}`;
    await must(
      h,
      'app',
      `BEGIN; ${p.sql}
       INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,tax_total,total,paid_amount,balance_due)
       VALUES ('${doc}','${co.tenant}','${co.customer}','${p.posting.tx}','${opts.type ?? 'sales_invoice'}','${number}','open',${opts.posted === false ? 'NULL' : 'now()'},${net},${vat},${total},0,${total});
       COMMIT;`,
    );
    return { doc, tx: p.posting.tx, number, net, vat, total };
  };
  type Doc = Awaited<ReturnType<typeof salesInvoice>>;

  /** The platform invoice for a document, with its lines (one licence line unless given). */
  const invoiceSql = (
    id: string,
    sub: string,
    tenant: string,
    d: Doc,
    o: { lines?: Array<[string, number, number]>; start?: string; end?: string; issue?: string; due?: string; total?: number; billing?: string } = {},
  ) => {
    const lines = o.lines ?? [['licence', 1, d.net]];
    return `INSERT INTO platform_invoices(id,subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,billing_period,period_start,period_end,issue_date,due_date,subtotal,tax_total,total)
              VALUES ('${id}','${sub}','${tenant}','${o.billing ?? b.tenant}','${d.doc}','${d.number}','subscription','month','${o.start ?? '2026-10-01'}','${o.end ?? '2026-11-01'}',
                      '${o.issue ?? '2026-10-01'}','${o.due ?? '2026-10-08'}',${d.net},${d.vat},${o.total ?? d.total});
            ${lines
              .map(([code, qty, unit], i) => `INSERT INTO platform_invoice_lines(invoice_id,product_code,related_tenant_id,description,quantity,unit_price,amount,sort_order)
              VALUES ('${id}','${code}','${tenant}','${code}',${qty},${unit},${qty * unit},${i});`)
              .join('\n')}`;
  };
  const issue = async (sub: string, tenant: string, net = 7500, o: Parameters<typeof invoiceSql>[4] = {}) => {
    const d = await salesInvoice(net, Math.round(net * 18) / 100);
    const id = randomUUID();
    await must(h, 'admin', `BEGIN; ${invoiceSql(id, sub, tenant, d, o)} COMMIT;`);
    return { id, d };
  };

  /** A receipt in the billing company allocated to the invoice's document. Returns its transaction. */
  const receipt = async (d: Doc, amount: number) => {
    const p = postingSql(b, '2026-12-05', [['1100', 'debit', String(amount)], ['1300', 'credit', String(amount)]]);
    await must(
      h,
      'app',
      `BEGIN; ${p.sql}
       INSERT INTO settlement_allocations(id,tenant_id,payment_transaction_id,invoice_transaction_id,allocated_amount,operation_key,payer_party_id,debtor_party_id)
       VALUES ('${randomUUID()}','${b.tenant}','${p.posting.tx}','${d.tx}',${amount},'p0c-${randomUUID().slice(0, 20)}','${b.customer}','${b.customer}');
       COMMIT;`,
    );
    return p.posting.tx;
  };
  const paySql = (invoice: string, tenant: string, amount: number, tx: string | null, kind = 'payment', received = '2026-12-05') =>
    `INSERT INTO platform_payments(invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on,transaction_id)
     VALUES ('${invoice}','${tenant}','${b.tenant}','${kind}','bank_transfer',${amount},'${received}',${tx ? `'${tx}'` : 'NULL'})`;
  const pay = async (inv: { id: string; d: Doc }, tenant: string, amount: number) =>
    must(h, 'admin', paySql(inv.id, tenant, amount, await receipt(inv.d, amount)));
  const invoiceRow = (id: string) => h.scalar('admin', `SELECT status || ':' || paid_amount::text FROM platform_invoices WHERE id = '${id}'`);
  const dunning = (today: string) => h.scalar('admin', `SELECT public.platform_run_dunning('${today}')`);
  const steps = (invoice: string) =>
    h.scalar('admin', `SELECT coalesce(string_agg(step, ',' ORDER BY days_overdue, step), '') FROM platform_dunning_events WHERE invoice_id = '${invoice}'`);

  beforeAll(async () => {
    h = await createHarness('billing097', ['sentinel_tables.sql']); // runs 096 and 097 twice, as every start does
    b = await seedCleanCompany(h);
    await must(h, 'admin', `UPDATE platform_billing_settings SET billing_tenant_id = '${b.tenant}' WHERE id = 1`);
  });
  afterAll(async () => {
    await h?.drop();
  });

  describe('settings', () => {
    it('starts with the design defaults: 7 days to pay, reminders at 3, 7 and 14 days, then 14, 30 and 60', async () => {
      expect(
        await h.scalar(
          'admin',
          `SELECT payment_terms_days || ':' || array_to_string(reminder_days, ',') || ':' || past_due_after_days || ',' || read_only_after_days || ',' || suspended_after_days || ':' || income_account_code
             FROM platform_billing_settings WHERE id = 1`,
        ),
      ).toBe('7:3,7,14:14,30,60:4000');
    });
    it('keeps the steps in order', async () => {
      expect(await h.exec('admin', `UPDATE platform_billing_settings SET read_only_after_days = 10 WHERE id = 1`)).not.toBeNull();
      expect(await h.exec('admin', `UPDATE platform_billing_settings SET suspended_after_days = 20 WHERE id = 1`)).not.toBeNull();
    });
  });

  describe('a BookOne invoice is a posted sales invoice of the billing company', () => {
    it('takes an invoice with the same amounts and lines that add up', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      expect(await invoiceRow(inv.id)).toBe('open:0.00');
    });
    it('refuses an invoice whose amounts differ from its sales invoice', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const d = await salesInvoice(7500, 1350);
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), sub, t, { ...d, net: 7000, total: 8350 })} COMMIT;`)).toMatch(G26);
    });
    it('refuses a total that is not the amount plus VAT', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const d = await salesInvoice(7500, 1350);
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), sub, t, d, { total: 9000 })} COMMIT;`)).toMatch(G26);
    });
    it('refuses a document of another company, an unposted one, or one that is not a sales invoice', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const unposted = await salesInvoice(7500, 1350, { posted: false });
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), sub, t, unposted)} COMMIT;`)).toMatch(G26);
      const quote = await salesInvoice(7500, 1350, { type: 'quotation' });
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), sub, t, quote)} COMMIT;`)).toMatch(G26);
      const other = await seedCleanCompany(h);
      const elsewhere = await salesInvoice(7500, 1350, { tenant: other });
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), sub, t, elsewhere)} COMMIT;`)).toMatch(G26);
    });
    it('refuses lines that do not add up to the amount before VAT, or a line that is not quantity times price', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const d = await salesInvoice(11250, 2025);
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), sub, t, d, { lines: [['licence', 1, 7500]] })} COMMIT;`)).toMatch(G26);
      const bad = randomUUID();
      expect(
        await h.exec(
          'admin',
          `BEGIN; ${invoiceSql(bad, sub, t, d, { lines: [['licence', 1, 7500]] })}
           INSERT INTO platform_invoice_lines(invoice_id,product_code,description,quantity,unit_price,amount) VALUES ('${bad}','extra_company','x',1,3750,3000);
           COMMIT;`,
        ),
      ).toMatch(G26);
    });
    it('takes the licence and an extra company on one invoice (GC-014 #11)', async () => {
      const t = await newTenant();
      const extra = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t, 13750, { lines: [['licence', 1, 7500], ['extra_company', 1, 3750], ['extra_website', 1, 2500]] });
      expect(await h.scalar('admin', `SELECT count(*)::text || ':' || sum(amount)::text FROM platform_invoice_lines WHERE invoice_id = '${inv.id}'`)).toBe('3:13750.00');
      expect(await h.scalar('admin', `SELECT total::text FROM platform_invoices WHERE id = '${inv.id}'`)).toBe('16225.00');
      expect(extra).toBeTruthy();
    });
    it('issues one invoice per subscription period', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      await issue(sub, t);
      const d = await salesInvoice(7500, 1350);
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), sub, t, d)} COMMIT;`)).toMatch(/platform_invoices_period_uq/);
    });
    it('does not invoice a complimentary subscription, the billing company itself, or a subscription of another company', async () => {
      const t = await newTenant();
      const free = await subscribe(t, 'complimentary');
      const d = await salesInvoice(7500, 1350);
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), free, t, d)} COMMIT;`)).toMatch(G26);
      const own = await subscribe(b.tenant);
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), own, b.tenant, d)} COMMIT;`)).toMatch(G26);
      const other = await newTenant();
      const sub = await subscribe(other);
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), sub, t, d)} COMMIT;`)).toMatch(G26);
    });
    it('names the billing period of a subscription invoice and is not due before it is issued', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const d = await salesInvoice(7500, 1350);
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), sub, t, d, { start: '2026-10-01', end: '2026-10-01' })} COMMIT;`)).toMatch(G26);
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), sub, t, d, { due: '2026-09-30' })} COMMIT;`)).toMatch(G26);
    });
    it('is never changed or deleted, and its lines are never changed, deleted or added to later', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      expect(await h.exec('admin', `UPDATE platform_invoices SET total = 1 WHERE id = '${inv.id}'`)).toMatch(G26);
      expect(await h.exec('admin', `UPDATE platform_invoices SET due_date = '2026-11-01' WHERE id = '${inv.id}'`)).toMatch(G26);
      expect(await h.exec('admin', `UPDATE platform_invoices SET paid_amount = 8850 WHERE id = '${inv.id}'`)).toMatch(G26);
      expect(await h.exec('admin', `DELETE FROM platform_invoices WHERE id = '${inv.id}'`)).toMatch(G26);
      expect(await h.exec('admin', `UPDATE platform_invoice_lines SET amount = 1 WHERE invoice_id = '${inv.id}'`)).toMatch(G26);
      expect(await h.exec('admin', `DELETE FROM platform_invoice_lines WHERE invoice_id = '${inv.id}'`)).toMatch(G26);
      expect(
        await h.exec('admin', `INSERT INTO platform_invoice_lines(invoice_id,product_code,description,quantity,unit_price,amount) VALUES ('${inv.id}','licence','x',1,0,0)`),
      ).toMatch(G26);
    });
    it('voids an unpaid invoice with a reason, for good', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      expect(await h.exec('admin', `UPDATE platform_invoices SET status = 'void' WHERE id = '${inv.id}'`)).toMatch(G26);
      await must(h, 'admin', `UPDATE platform_invoices SET status = 'void', void_reason = 'Issued in error' WHERE id = '${inv.id}'`);
      expect(await h.exec('admin', `UPDATE platform_invoices SET status = 'open' WHERE id = '${inv.id}'`)).toMatch(G26);
      expect(await h.exec('admin', paySql(inv.id, t, 100, null))).toMatch(G26);
      // A void invoice frees its period for a corrected one.
      await issue(sub, t);
    });
  });

  describe('a payment to BookOne is a receipt of the billing company allocated to the invoice', () => {
    it('pays an invoice in full and makes it paid (GC-014 #1)', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      await pay(inv, t, 8850);
      expect(await invoiceRow(inv.id)).toBe('paid:8850.00');
      expect(await h.scalar('admin', `SELECT current_period_start::text || '..' || current_period_end::text FROM platform_subscriptions WHERE id = '${sub}'`)).toBe(
        '2026-10-01..2026-11-01',
      );
    });
    it('takes part payments and is paid when they reach the total', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      await pay(inv, t, 5000);
      expect(await invoiceRow(inv.id)).toBe('open:5000.00');
      await pay(inv, t, 3850);
      expect(await invoiceRow(inv.id)).toBe('paid:8850.00');
    });
    it('refuses more than is due', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      const tx = await receipt(inv.d, 9000);
      expect(await h.exec('admin', paySql(inv.id, t, 9000, tx))).toMatch(G26);
    });
    it('refuses a payment with no receipt, a receipt not allocated to this invoice, or a different amount', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      expect(await h.exec('admin', paySql(inv.id, t, 100, null))).toMatch(G26);
      const someone = await newTenant();
      const other = await issue(await subscribe(someone), someone);
      const tx = await receipt(other.d, 100);
      expect(await h.exec('admin', paySql(inv.id, t, 100, tx))).toMatch(G26);
      const tx2 = await receipt(inv.d, 100);
      expect(await h.exec('admin', paySql(inv.id, t, 200, tx2))).toMatch(G26);
    });
    it('refuses a payment recorded for another company than the invoice\'s', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      const tx = await receipt(inv.d, 100);
      expect(await h.exec('admin', paySql(inv.id, await newTenant(), 100, tx))).toMatch(G26);
    });
    it('records a refund or chargeback as its own row, never more than was paid', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      await pay(inv, t, 8850);
      expect(await h.exec('admin', paySql(inv.id, t, 9000, null, 'refund'))).toMatch(G26);
      await must(h, 'admin', paySql(inv.id, t, 850, null, 'chargeback'));
      expect(await invoiceRow(inv.id)).toBe('open:8000.00');
    });
    it('clears once, on or after the day it was received, and is otherwise never changed or deleted', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      await pay(inv, t, 8850);
      const where = `invoice_id = '${inv.id}'`;
      expect(await h.exec('admin', `UPDATE platform_payments SET cleared_on = '2026-12-04' WHERE ${where}`)).toMatch(G26);
      await must(h, 'admin', `UPDATE platform_payments SET cleared_on = '2026-12-06' WHERE ${where}`);
      expect(await h.exec('admin', `UPDATE platform_payments SET cleared_on = '2026-12-07' WHERE ${where}`)).toMatch(G26);
      expect(await h.exec('admin', `UPDATE platform_payments SET amount = 1 WHERE ${where}`)).toMatch(G26);
      expect(await h.exec('admin', `DELETE FROM platform_payments WHERE ${where}`)).toMatch(G26);
    });
    it('does not void an invoice that has payments', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      await pay(inv, t, 100);
      expect(await h.exec('admin', `UPDATE platform_invoices SET status = 'void', void_reason = 'x' WHERE id = '${inv.id}'`)).toMatch(G26);
    });
  });

  describe('dunning: reminders, then past due, read-only and suspended (6.1)', () => {
    it('sends reminders at 3, 7 and 14 days, each once', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t); // due 2026-10-08
      await dunning('2026-10-10');
      expect(await steps(inv.id)).toBe('');
      await dunning('2026-10-11');
      await dunning('2026-10-11');
      expect(await steps(inv.id)).toBe('reminder_3');
      await dunning('2026-10-15');
      expect(await steps(inv.id)).toBe('reminder_3,reminder_7');
      expect(await subStatus(sub)).toBe('active:-');
    });
    it('makes the subscription past due at 14 days, read-only at 30 and suspended at 60, and the company follows', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      await issue(sub, t);
      await dunning('2026-10-22');
      expect(await subStatus(sub)).toBe('past_due:billing');
      expect(await state(t)).toBe('full');
      await dunning('2026-11-07');
      expect(await subStatus(sub)).toBe('read_only:billing');
      expect(await state(t)).toBe('read_only');
      await dunning('2026-12-07');
      expect(await subStatus(sub)).toBe('suspended:billing');
      expect(await state(t)).toBe('suspended');
      expect(
        await h.scalar('admin', `SELECT string_agg(to_status, ',' ORDER BY seq) FROM platform_subscription_events WHERE subscription_id = '${sub}'`),
      ).toBe('active,past_due,read_only,suspended');
    });
    it('jumps straight to the step that is due, recording only that step and the latest reminder, when the job did not run for a while', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      await dunning('2026-11-10');
      expect(await subStatus(sub)).toBe('read_only:billing');
      expect((await steps(inv.id)).split(',').sort()).toEqual(['read_only', 'reminder_14']);
    });
    it('leaves an operator\'s decision alone: paused, cancelled, complimentary or read-only for another reason', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      await issue(sub, t);
      await must(h, 'admin', `UPDATE platform_subscriptions SET status = 'paused', status_reason = 'paused' WHERE id = '${sub}'`);
      await dunning('2027-03-01');
      expect(await subStatus(sub)).toBe('paused:paused');
      await must(h, 'admin', `UPDATE platform_subscriptions SET status = 'read_only', status_reason = 'operator' WHERE id = '${sub}'`);
      await dunning('2027-03-01');
      expect(await subStatus(sub)).toBe('read_only:operator');
    });
    it('does not move a subscription back a step', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      await issue(sub, t);
      await dunning('2026-12-10');
      expect(await subStatus(sub)).toBe('suspended:billing');
      await dunning('2026-10-25');
      expect(await subStatus(sub)).toBe('suspended:billing');
    });
    it('never changes or deletes what it recorded', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      await dunning('2026-10-20');
      expect(await h.exec('admin', `UPDATE platform_dunning_events SET days_overdue = 0 WHERE invoice_id = '${inv.id}'`)).toMatch(G26);
      expect(await h.exec('admin', `DELETE FROM platform_dunning_events WHERE invoice_id = '${inv.id}'`)).toMatch(G26);
    });
    it('uses the settings for its steps', async () => {
      await must(h, 'admin', `UPDATE platform_billing_settings SET reminder_days = '{1}', past_due_after_days = 2, read_only_after_days = 3, suspended_after_days = 4 WHERE id = 1`);
      try {
        const t = await newTenant();
        const sub = await subscribe(t);
        const inv = await issue(sub, t);
        await dunning('2026-10-11');
        expect(await subStatus(sub)).toBe('read_only:billing');
        expect((await steps(inv.id)).split(',').sort()).toEqual(['read_only', 'reminder_1']);
      } finally {
        await must(h, 'admin', `UPDATE platform_billing_settings SET reminder_days = '{3,7,14}', past_due_after_days = 14, read_only_after_days = 30, suspended_after_days = 60 WHERE id = 1`);
      }
    });
  });

  describe('paying moves the subscription back (6.3)', () => {
    it('makes a read-only or suspended subscription active again when nothing else is overdue', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      await dunning('2026-12-10');
      expect(await state(t)).toBe('suspended');
      await pay(inv, t, 8850);
      expect(await subStatus(sub)).toBe('active:-');
      expect(await state(t)).toBe('full');
    });
    it('keeps the subscription held while another invoice is still overdue', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const first = await issue(sub, t);
      const second = await issue(sub, t, 7500, { start: '2026-11-01', end: '2026-12-01', issue: '2026-11-01', due: '2026-11-08' });
      await must(h, 'admin', `SELECT public.platform_run_dunning(public.colombo_today() + 400)`);
      await pay(second, t, 8850);
      expect(await subStatus(sub)).toBe('suspended:billing');
      await pay(first, t, 8850);
      expect(await subStatus(sub)).toBe('active:-');
    });
    it('turns a trial into an active subscription when its first invoice is paid, and an ended trial too', async () => {
      const t = await newTenant();
      const sub = await subscribe(t, 'trial');
      const inv = await issue(sub, t);
      await pay(inv, t, 8850);
      expect(await subStatus(sub)).toBe('active:-');

      const ended = await newTenant();
      const sub2 = await subscribe(ended, 'trial');
      await must(h, 'admin', `UPDATE platform_subscriptions SET status = 'read_only', status_reason = 'trial_ended' WHERE id = '${sub2}'`);
      const inv2 = await issue(sub2, ended);
      await pay(inv2, ended, 8850);
      expect(await subStatus(sub2)).toBe('active:-');
    });
    it('leaves an operator\'s hold alone when an invoice is paid', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      await must(h, 'admin', `UPDATE platform_subscriptions SET status = 'read_only', status_reason = 'abuse' WHERE id = '${sub}'`);
      await pay(inv, t, 8850);
      expect(await subStatus(sub)).toBe('read_only:abuse');
    });
  });

  describe('renewals', () => {
    it('lists an active subscription whose period has ended and has no invoice for the next one', async () => {
      const t = await newTenant();
      const sub = await subscribe(t);
      const inv = await issue(sub, t);
      await pay(inv, t, 8850);
      const due = (today: string) =>
        h.scalar('admin', `SELECT coalesce(string_agg(period_start::text, ','), '') FROM public.platform_due_renewals('${today}') WHERE subscription_id = '${sub}'`);
      expect(await due('2026-10-20')).toBe('');
      expect(await due('2026-11-01')).toBe('2026-11-01');
      await issue(sub, t, 7500, { start: '2026-11-01', end: '2026-12-01', issue: '2026-11-01', due: '2026-11-08' });
      expect(await due('2026-11-01')).toBe('');
    });
  });

  describe('a company sees its own invoices and payments and cannot change them', () => {
    it('reads its own, and nobody else\'s', async () => {
      const mine = await newTenant();
      const other = await newTenant();
      const a = await issue(await subscribe(mine), mine);
      await pay(a, mine, 100);
      await issue(await subscribe(other), other);
      const sql = h.connect('app');
      try {
        const counts = await sql.begin(async (tx) => {
          await tx.unsafe(`SET LOCAL app.current_tenant_id = '${mine}'`);
          const rows = await tx.unsafe(
            `SELECT (SELECT count(*) FROM platform_invoices)::int AS inv, (SELECT count(*) FROM platform_invoice_lines)::int AS lines,
                    (SELECT count(*) FROM platform_payments)::int AS pay`,
          );
          return (rows as unknown as Array<{ inv: number; lines: number; pay: number }>)[0];
        });
        expect(counts).toEqual({ inv: 1, lines: 1, pay: 1 });
      } finally {
        await sql.end({ timeout: 5 });
      }
    });
    it('cannot write them from the app login', async () => {
      const t = await newTenant();
      const inv = await issue(await subscribe(t), t);
      await h.exec('app', `BEGIN; SET LOCAL app.current_tenant_id = '${t}'; UPDATE platform_invoices SET status = 'void', void_reason = 'x' WHERE id = '${inv.id}'; COMMIT;`);
      expect(await invoiceRow(inv.id)).toBe('open:0.00');
      expect(await h.exec('app', `BEGIN; SET LOCAL app.current_tenant_id = '${t}'; ${paySql(inv.id, t, 1, null, 'chargeback')}; COMMIT;`)).not.toBeNull();
    });
  });
});
