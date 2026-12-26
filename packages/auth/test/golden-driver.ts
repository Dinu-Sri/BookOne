import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { vi } from 'vitest';
import type { Golden, GoldenEvent } from '../../coreguard/src/golden/dsl';
import type { ReportFigures } from '../../coreguard/src/golden/probe';
import type { DriverResult, GoldenDriver } from '../../coreguard/src/golden/replay';

/** Enters the events of a golden company through the actions behind BookOne's screens (guide Step 9). */

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;

type Inputs = Record<string, any>;
const rupees = (cents: number) => cents / 100;
const done: DriverResult = { status: 'done' };
const refused = (reason: string): DriverResult => ({ status: 'refused', reason });
const LOYALTY_LIABILITY = '2430';
const DEFERRED = '2420';
const SUBSCRIPTIONS = '4010';

/** What the person who counts types in. The key gives these only in the summary text. */
const COUNTS: Record<string, { location: string; lines: Record<string, number> }> = {
  'GC-005 E19': { location: 'ST', lines: { 'EB-01': -1 } },
  'GC-009 E07': { location: 'KIT', lines: { VEG: -10 } },
  'GC-010 E08': { location: 'YARD', lines: { 'CEM-50': -5 } },
  'GC-011 E07': { location: 'SHOP', lines: { CARROT: -1765, FISH: -800 } },
};

export interface CompanyDriver extends GoldenDriver {
  setup(): Promise<void>;
  reports(from: string, to: string): Promise<ReportFigures>;
}

export function goldenDriver(input: { golden: Golden; sql: postgres.Sql; tenantId: string; userId: string }): CompanyDriver {
  const { golden, sql, tenantId, userId } = input;
  const { company } = golden.scenario;
  const products = new Map<string, string>();
  const places = new Map<string, string>();
  const people = new Map<string, string>();
  /** Document number of the key → what BookOne made of it. */
  const docs = new Map<string, { id: string; transactionId?: string }>();
  const entries = new Map<string, string>();
  const product = (sku: string) => company.products.find((p) => p.sku === sku)!;
  /** Loyalty points (GC-011): what one point pays, in cents, from the key's events; 100 when the key gives none. */
  /** Input VAT apportionment from the key's claims: null when every purchase claims all its VAT. */
  const apportionment = ((): { method: 'fixed' | 'month_to_date'; percent: number | null } | null => {
    const fractions = golden.scenario.events.map((e) => String(e.inputs?.inputVatClaim ?? '')).filter((c) => /^\d+\/\d+$/.test(c));
    const none = golden.scenario.events.some((e) => e.inputs?.inputVatClaim === 'none');
    if (fractions.length === 0 && !none) return null;
    const hundredths = fractions.length > 0 && fractions.every((c) => c.endsWith('/100')) && new Set(fractions).size === 1;
    return hundredths ? { method: 'fixed', percent: Number(fractions[0]!.split('/')[0]) } : { method: fractions.length ? 'month_to_date' : 'fixed', percent: fractions.length ? null : 0 };
  })();
  const pointValueCents = () => Number(golden.scenario.events.find((e) => e.type === 'loyalty_points_issued')?.inputs.pointValue ?? 100);

  const result = (r: any): DriverResult => ((r?.ok ?? r?.success) ? done : refused(String(r?.error ?? JSON.stringify(r))));
  const form = (values: Record<string, string>) => {
    const data = new FormData();
    for (const [k, v] of Object.entries(values)) data.set(k, v);
    return data as never;
  };
  /** Form actions end in a redirect, or throw what the user sees. */
  const submit = async (run: Promise<any>): Promise<DriverResult> => {
    try {
      const r = await run;
      return r?.ok === false ? refused(r.error) : done;
    } catch (e: any) {
      return String(e?.digest).startsWith('NEXT_REDIRECT') ? done : refused(String(e?.message ?? e));
    }
  };
  const all = async (...steps: (() => Promise<DriverResult>)[]): Promise<DriverResult> => {
    for (const step of steps) {
      const r = await step();
      if (r.status !== 'done') return r;
    }
    return done;
  };
  const doc = (number: string) => {
    const found = docs.get(number);
    if (!found) throw new Error(`The replay has no document ${number}.`);
    return found;
  };

  const foreignCompany = golden.scenario.events.some((e) => e.requiresModule?.startsWith('foreign currency'));
  /** An event in another currency (IT-04, GA-01): its currency and rate as typed. GC-008 E02 has them only in the line's text. */
  const foreign = (e: GoldenEvent): { currency: string; rate: string } | null => {
    if (e.inputs.currency && e.inputs.currency !== 'LKR') return { currency: e.inputs.currency, rate: e.inputs.rate };
    if (!e.requiresModule?.startsWith('foreign currency')) return null;
    const said = /([A-Z]{3}) [\d.,]+ at ([\d.]+)/.exec(String((e.inputs.lines as Inputs[] | undefined)?.[0]?.description ?? ''));
    return said ? { currency: said[1]!, rate: said[2]! } : null;
  };
  /** The key gives LKR; the person types the price in the document's currency. */
  const typed = (cents: number, fx: { rate: string } | null) => (fx ? Math.round((cents / Number(fx.rate)) * 100) / 10_000 : rupees(cents));

  const newProduct = async (sku: string, opening?: { location: string; qty: string; unitCost: number }, openingDate = '') => {
    const p = product(sku);
    // The key names the account, or only what kind of goods it is (the chart then has an account of that name).
    const account = /account (\d{4})/i.exec(p.note)?.[1] ?? company.accounts.find((a) => p.note && a.name.toLowerCase().startsWith(`${p.note.toLowerCase()}s`))?.code;
    const r = await submit(
      (await actions('inventory')).createProductFromForm!(
        form({
          idempotencyKey: randomUUID(), sku, name: p.name, productType: 'physical', unit: p.unit, sellable: 'on', purchasable: 'on',
          taxStatus: /exempt/i.test(p.vat) ? 'exempt' : 'standard',
          ...(account ? { inventoryAccountCode: account } : {}),
          ...(opening ? { unitCost: String(rupees(opening.unitCost)), openingQty: opening.qty, openingLocationId: places.get(opening.location)!, openingDate } : {}),
        }),
      ),
    );
    if (r.status === 'done') products.set(sku, String((await sql`SELECT id FROM inventory_products WHERE tenant_id = ${tenantId} AND sku = ${sku}`)[0]!.id));
    return r;
  };

  const commercial = async (number: string, body: Inputs): Promise<DriverResult> => {
    const r = await (await actions('commercial-docs')).createCommercialDocument!({ idempotencyKey: randomUUID(), ...body } as never);
    if (r.ok) docs.set(number, { id: r.id, transactionId: String((await sql`SELECT transaction_id FROM business_documents WHERE id = ${r.id}`)[0]!.transaction_id) });
    return result(r);
  };
  const header = (e: GoldenEvent, documentType: string) => {
    const i = e.inputs;
    const due = i.termsDays ? new Date(Date.parse(`${e.date}T00:00:00Z`) + i.termsDays * 86_400_000).toISOString().slice(0, 10) : undefined;
    return {
      documentType, partyName: i.party, issueDate: e.date, ...(due ? { dueDate: due } : {}),
      // Where the key names no place, the user's screen still asks for one when the company has places.
      locationId: places.get(i.location ?? (i.lines as Inputs[]).find((l) => l.location)?.location) ?? [...places.values()][0] ?? null,
    };
  };

  const sale = (e: GoldenEvent, documentType: 'sales_invoice' | 'pos_sale', paymentAccountCode?: string, otherPayments?: Inputs[], extra: Inputs = {}) => {
    const lines: Inputs[] = [];
    const fx = foreign(e);
    for (const l of e.inputs.lines as Inputs[]) {
      // A negative line in the key is a discount on the line before it: BookOne has a discount field instead.
      if (l.unitPrice < 0) lines[lines.length - 1]!.discountAmount = -rupees(l.unitPrice);
      else {
        lines.push({
          productId: l.product ? products.get(l.product) : null, description: l.description ?? l.product, quantity: Number(l.qty), unitPrice: typed(l.unitPrice, fx),
          // Billed in advance: the key posts it to deferred revenue; the person says over which months it is earned (IT-02).
          ...(l.product ? {} : l.revenueAccount === DEFERRED ? { accountCode: SUBSCRIPTIONS, earnOver: { firstMonth: e.date.slice(0, 7), months: Number(l.qty), method: 'by_month' } } : { accountCode: l.revenueAccount }),
        });
      }
    }
    // Exempt goods cannot be on a tax invoice (guard G30): a sale of only those goes on a commercial invoice.
    const onlyExempt = documentType === 'sales_invoice' && (e.inputs.lines as Inputs[]).every((l) => l.product && /exempt/i.test(product(l.product).vat));
    return commercial(e.inputs.document ?? e.id, {
      ...header(e, documentType), partyName: e.inputs.party ?? 'Walk-in', invoiceKind: company.vatRegistered && !onlyExempt ? 'tax_invoice' : 'commercial', ...(fx ? { currency: fx.currency, fxRate: fx.rate, saleChannel: 'export' } : {}), ...(paymentAccountCode ? { paymentAccountCode } : {}), ...(otherPayments?.length ? { otherPayments } : {}), ...extra, lines,
    });
  };

  const purchase = (e: GoldenEvent, documentType: 'purchase' | 'cash_purchase' | 'goods_receipt') => {
    const i = e.inputs;
    const goods = (i.lines as Inputs[]).filter((l) => !l.charge);
    const fx = foreign(e);
    // Input VAT apportionment (design section 8): full → taxable, none → exempt (VAT added to cost), a fraction → common. The fraction
    // itself is never passed: BookOne reaches it from the month's sales or the provisional ratio.
    const apportioned = apportionment !== null && (i.inputVatClaim === 'none' || /^\d+\/\d+$/.test(String(i.inputVatClaim ?? '')));
    const inputVatUse = i.inputVatClaim === 'none' ? 'exempt' : /^\d+\/\d+$/.test(String(i.inputVatClaim ?? '')) ? 'common' : 'taxable';
    const taxed =
      documentType !== 'goods_receipt' && company.vatRegistered && (i.inputVatClaim !== 'none' || apportioned) && goods.every((l) => (l.vatCategory ?? 'std') === 'std');
    const charges = (i.lines as Inputs[]).filter((l) => l.charge).reduce((s, l) => s + l.amount, 0);
    return commercial(i.document, {
      ...header(e, documentType),
      supplierInvoiceNumber: i.supplierInvoice ?? i.document,
      invoiceKind: taxed ? 'tax_invoice' : 'commercial',
      ...(fx ? { currency: fx.currency, fxRate: fx.rate } : {}),
      ...(taxed && apportioned ? { inputVatUse } : {}),
      ...(i.paidFrom ? { paymentAccountCode: i.paidFrom } : {}),
      ...(i.grn ? { sourceDocumentId: doc(i.grn).id } : {}),
      ...(charges ? { freightAmount: rupees(charges) } : {}),
      lines: goods.map((l) => ({
        productId: l.product ? products.get(l.product) : null, description: l.description ?? l.service ?? l.product, quantity: Number(l.qty ?? 1),
        unitPrice: typed(l.unitPrice ?? l.unitCost ?? l.amount, fx), ...(l.product ? {} : { accountCode: l.account ?? l.expenseAccount }),
      })),
    });
  };

  const entry = async (e: GoldenEvent, account: string, body: Inputs): Promise<DriverResult> => {
    const r = await (await actions('record-entry')).recordEntry!({
      operationKey: randomUUID(), currency: 'LKR', party: 'Various', description: e.summary, date: e.date,
      paymentMethod: account === '1000' ? 'Cash' : account.startsWith('12') ? 'Card' : 'Bank', paymentAccount: { kind: 'code', value: account }, ...body,
    } as never);
    if (r.success) entries.set(e.id, r.transactionId);
    return result(r);
  };
  const move = (e: GoldenEvent, from: string, to: string, cents: number) =>
    entry(e, to, { direction: 'move_money', amount: rupees(cents), fromAccount: { kind: 'code', value: from }, toAccount: { kind: 'code', value: to } });
  const spend = (e: GoldenEvent, from: string, category: string, cents: number, party?: string) =>
    entry(e, from, { direction: 'money_out', amount: rupees(cents), categoryOverride: category, ...(party ? { party } : {}) });

  /** Entries the key gives only as lines: out of one account, into one or more others. */
  const byLines = (e: GoldenEvent) => {
    const lines = e.inputs.lines as Inputs[];
    const [from, ...more] = lines.filter((l) => l.side === 'C');
    if (!from || more.length) throw new Error(`${e.id}: expected one credit line.`);
    return all(
      ...lines.filter((l) => l.side === 'D').map((l) => () => (/^1[012]/.test(l.account) ? move(e, from.account, l.account, l.amount) : spend(e, from.account, l.account, l.amount))),
    );
  };

  const adjust = async (e: GoldenEvent, location: string, lines: Record<string, number>, reason: string, account: string) => {
    const rows = Object.entries(lines);
    return submit(
      (await actions('inventory')).createStockDocFromForm!(
        form({
          idempotencyKey: randomUUID(), docType: 'adjustment', docDate: e.date, reason, fromLocationId: places.get(location)!, lineCount: String(rows.length), accountCode: account,
          ...Object.fromEntries(rows.flatMap(([sku, qty], n) => [[`line_${n}_productId`, products.get(sku)!], [`line_${n}_quantity`, String(qty)]])),
        }),
      ),
    );
  };

  const allocateMore = async (from: string, invoice: string, cents: number): Promise<DriverResult> => {
    const { allocateOperation } = await import('../../ledger-core/src');
    const { withTenantContext } = await import('@bookone/db');
    try {
      await withTenantContext(tenantId, () =>
        allocateOperation({
          tenantId, userId, operationKey: randomUUID(), paymentTransactionId: doc(from).transactionId!, invoiceTransactionId: doc(invoice).transactionId!, amount: rupees(cents).toFixed(2),
        }),
      );
      return done;
    } catch (error) {
      return refused(String((error as Error).message));
    }
  };

  /** A post-dated cheque whose date has come is banked from the register (cheque management), not typed in again. */
  const depositDueCheque = async (e: GoldenEvent): Promise<DriverResult | null> => {
    const i = e.inputs;
    const cheques = await actions('cheques');
    const due = (await cheques.listCheques!({ status: 'due', partyId: people.get(i.party) } as never)) as Inputs[];
    const cheque = due.find((c) => c.chequeDate === e.date && Math.round(c.amount * 100) === i.amount);
    if (!cheque) return null;
    return result(
      await cheques.depositCheque!({
        chequeId: cheque.id, expectedVersion: cheque.version, date: e.date, accountCode: i.account, operationKey: randomUUID(),
        allocations: (i.allocations as Inputs[]).map((a) => ({ documentId: doc(a.invoice ?? a.document).id, amount: rupees(a.amount) })),
      } as never),
    );
  };

  /** Open customer items the cheque screens make (returned cheque, debit note), by the number BookOne gave them. */
  const keepItem = async (documentNumber: string) => {
    const [row] = await sql`SELECT id, transaction_id FROM business_documents WHERE tenant_id = ${tenantId} AND document_number = ${documentNumber}`;
    docs.set(documentNumber, { id: String(row!.id), transactionId: String(row!.transaction_id) });
  };

  const foreignPaid = (i: Inputs) => (i.currency && i.currency !== 'LKR' ? { fx: { amount: rupees(i.foreignAmount), rate: i.rate } } : {});
  const receipt = async (e: GoldenEvent): Promise<DriverResult> => {
    const i = e.inputs;
    const banked = await depositDueCheque(e);
    if (banked) return banked;
    const rows = i.allocations as Inputs[];
    const onAccount = () => entry(e, i.account, { direction: 'money_in', moneyInType: 'customer_payment', amount: rupees(i.amount), party: i.party });
    if (!rows.length) return onAccount();
    if (!i.currency && rows.reduce((s, a) => s + a.amount, 0) < i.amount) {
      // The money first, then a part of it against the invoice.
      return all(onAccount, () => {
        docs.set(i.document, { id: '', transactionId: entries.get(e.id) });
        return allocateMore(i.document, rows[0]!.invoice, rows[0]!.amount);
      });
    }
    return result(
      await (await actions('documents')).receiveCustomerPayments!({
        // The same key means the same form; the key of the scenario may be short.
        paymentDate: e.date, paymentAccountCode: i.account, idempotencyKey: i.operationKey === undefined ? randomUUID() : i.operationKey ? `golden-replay-${i.operationKey}` : '',
        allocations: rows.map((a) => ({ documentId: doc(a.invoice ?? a.document).id, amount: rupees(a.amount), ...foreignPaid(i) })),
        ...(i.payer ? { paidBy: { partyId: people.get(i.payer), reason: i.thirdParty?.reason, reference: i.thirdParty?.reference, note: i.thirdParty?.note } } : {}),
      } as never),
    );
  };

  const newAdvance = async (e: GoldenEvent, kind: 'customer' | 'staff'): Promise<DriverResult> => {
    const i = e.inputs;
    const r = await (await actions('advances')).issuePartyAdvance!({
      kind, partyId: people.get(i.party), amount: rupees(i.amount), date: e.date, cashCode: i.account, taxable: Boolean(i.vatInclusive), idempotencyKey: randomUUID(),
    } as never);
    if (r.ok) docs.set(i.document, { id: r.data.id });
    return result(r);
  };
  const useAdvance = async (e: GoldenEvent, number: string, body: Inputs): Promise<DriverResult> => {
    const advances = await actions('advances');
    const now = (await advances.listPartyAdvances!()).find((a: Inputs) => a.id === doc(number).id);
    return result(await advances.applyPartyAdvance!({ advanceId: now.id, expectedVersion: now.version, operationKey: randomUUID(), date: e.date, ...body } as never));
  };

  /** A hire deposit hangs on an order with hire dates; the key only says "deposit". */
  const hireOrder = async (party: string, date: string) => {
    if (docs.has('hire order')) return doc('hire order').id;
    const made = await submit(
      (await actions('inventory')).createProductFromForm!(form({ idempotencyKey: randomUUID(), sku: 'HIRE', name: 'Hire chairs', productType: 'rental', unit: 'each', sellable: 'on', openingQty: '0' })),
    );
    if (made.status !== 'done') throw new Error(made.reason);
    const id = String((await sql`SELECT id FROM inventory_products WHERE tenant_id = ${tenantId} AND sku = 'HIRE'`)[0]!.id);
    const order = await commercial('hire order', {
      documentType: 'sales_order', partyName: party, issueDate: date, hireFrom: '2026-04-20', hireTo: '2026-04-20', confirmOverlap: true, overlapOverrideReason: 'Golden replay',
      lines: [{ productId: id, description: 'Chair hire', quantity: 1, unitPrice: 150 }],
    });
    if (order.status !== 'done') throw new Error(order.reason);
    return doc('hire order').id;
  };

  const payout = async (e: GoldenEvent, kind: 'gateway' | 'courier', clearing: string, p: { bank: string; net: number; feeAccount: string; feeNet: number; feeVat: number; invoice: string | null }): Promise<DriverResult> => {
    const screen = await actions('settlements');
    const lib = await import('../../../apps/web/src/lib/settlements');
    const { withTenantContext } = await import('@bookone/db');
    const channelOf = async () => (await withTenantContext(tenantId, () => lib.listChannels(tenantId))).find((c) => c.clearing.code === clearing);
    if (!(await channelOf())) {
      const made = await screen.saveSettlementChannel!({ kind, name: `${kind} ${clearing}`, clearingCode: clearing, feeCode: p.feeAccount, bankCode: p.bank, feeRate: null, feeVat: p.feeVat ? 18 : 0, overdueDays: 30, startsOn: '2026-04-01', active: true } as never);
      if (!made.ok) return refused(made.error);
    }
    const channel = (await channelOf())!;
    const open = await withTenantContext(tenantId, () => lib.openItems(tenantId, channel));
    const draft = await screen.savePayoutDraft!({
      channelId: channel.id, reference: e.inputs.document ?? e.id, settledOn: e.date, bankCode: p.bank, feeNet: rupees(p.feeNet), feeVat: rupees(p.feeVat), feeInvoiceNumber: p.invoice, net: rupees(p.net),
      transactionIds: open.map((i) => i.transactionId), operationKey: randomUUID(),
    } as never);
    if (!draft.ok) return refused(draft.error);
    return result(await screen.postPayout!({ id: draft.id, version: 1, operationKey: randomUUID() } as never));
  };

  const perform: Record<string, (e: GoldenEvent) => Promise<DriverResult>> = {
    opening_balances: async (e) =>
      result(
        await (await actions('opening-balances')).postOpeningBalances!({
          effectiveDate: e.date, operationKey: randomUUID(),
          lines: (e.inputs.lines as Inputs[]).map((l) => ({
            accountCode: l.account, debit: rupees(l.debit ?? (l.side === 'D' ? l.amount : 0)), credit: rupees(l.credit ?? (l.side === 'C' ? l.amount : 0)),
          })),
        } as never),
      ),
    opening_stock: (e) => newProduct(e.inputs.product, e.inputs as never, e.date),
    move_money: (e) => move(e, e.inputs.fromAccount, e.inputs.toAccount, e.inputs.amount),
    owner_drawings: (e) => spend(e, e.inputs.account, '3100', e.inputs.amount),
    simple_entry: (e) => {
      const i = e.inputs;
      if (i.lines) return byLines(e);
      return i.direction === 'money_out'
        ? spend(e, i.account, i.category, i.amount, i.party)
        : entry(e, i.account, { direction: 'money_in', moneyInType: 'new_sale', amount: rupees(i.amount), categoryOverride: i.category });
    },
    payroll_payment: async (e) => byLines(e),
    bank_charge: async (e) => byLines(e),
    cash_count: async (e) => byLines(e),
    bank_reconciliation: async (e) => {
      const i = e.inputs;
      if (i.lines) return byLines(e);
      if (i.create) return spend(e, i.bankAccount, i.create.account, i.create.amount);
      return all(
        () => move(e, i.match.clearingAccount, i.bankAccount, i.statementLine.amount),
        () => spend(e, i.match.clearingAccount, i.match.feeAccount, i.match.fee),
      );
    },
    import_vat: (e) => spend(e, '1100', '2300', (e.inputs.cifValue * e.inputs.vatRateBp) / 10_000),
    reversal: async (e) => result(await (await actions('record-entry')).reverseTransactionById!(entries.get(e.inputs.reverses) as never, randomUUID() as never)),
    purchase_bill: (e) => purchase(e, 'purchase'),
    cash_purchase: (e) => purchase(e, 'cash_purchase'),
    goods_received_note: (e) => purchase(e, 'goods_receipt'),
    sales_invoice: (e) => sale(e, 'sales_invoice'),
    pos_sale: (e) => {
      // A payment to the points liability is loyalty points paying part of the bill (GC-011 E11): the till takes points, not an account.
      const paid = e.inputs.payment as Inputs[];
      const points = paid.filter((p) => p.account === LOYALTY_LIABILITY).reduce((s, p) => s + p.amount, 0);
      const [first, ...rest] = paid.filter((p) => p.account !== LOYALTY_LIABILITY);
      return sale(e, 'pos_sale', first!.account, rest.map((p) => ({ accountCode: p.account, amount: rupees(p.amount) })), {
        // The key gives points as their own events (loyalty_points_issued), so the sale earns none at the till.
        loyaltyEarn: false,
        ...(points ? { loyaltyPoints: Math.round(points / pointValueCents()) } : {}),
      });
    },
    loyalty_points_issued: async (e) => {
      const r = await (await actions('loyalty')).issuePointsForBill!({ documentId: doc(e.inputs.bill).id, operationKey: randomUUID() } as never);
      if (!r.ok) return refused(String(r.error));
      const want = Number(e.inputs.pointsIssued);
      return r.points === want ? done : refused(`BookOne gave ${r.points} points; the key gives ${want}.`);
    },
    sales_return: (e) => {
      const i = e.inputs;
      return commercial(i.document, {
        ...header(e, 'sales_return'), sourceDocumentId: doc(i.invoice).id, invoiceKind: 'tax_invoice', ...(i.refundFrom ? { paymentAccountCode: i.refundFrom } : {}),
        lines: (i.lines as Inputs[]).map((l) => ({
          productId: l.product ? products.get(l.product) : null, description: l.description ?? l.product, quantity: Number(l.qty), unitPrice: rupees(l.unitPrice),
          // The user picks the account of a discount line on the credit note screen; the key gives it only in the text.
          ...(!l.product && /discount/i.test(l.description ?? '') ? { accountCode: company.accounts.find((a) => /discounts? allowed/i.test(a.name))?.code } : {}),
        })),
      });
    },
    supplier_rebate: async (e) =>
      result(
        await (await actions('supplier-rebate')).recordSupplierRebate!({
          billId: doc(e.inputs.bill).id, percent: e.inputs.rebateBp / 100, date: e.date, supplierCreditNote: e.inputs.document, operationKey: randomUUID(),
        } as never),
      ),
    purchase_return: (e) => {
      const i = e.inputs;
      return commercial(i.document, {
        ...header(e, 'purchase_return'), sourceDocumentId: doc(i.bill).id, supplierInvoiceNumber: i.supplierCreditNote, invoiceKind: 'tax_invoice',
        lines: (i.lines as Inputs[]).map((l) => ({ productId: products.get(l.product), description: l.product, quantity: Number(l.qty), unitPrice: rupees(l.unitPrice) })),
      });
    },
    stock_transfer: async (e) =>
      result(
        await (await actions('inventory')).createStockTransfer!({
          docDate: e.date, fromLocationId: places.get(e.inputs.fromLocation), toLocationId: places.get(e.inputs.toLocation), operationKey: randomUUID(),
          lines: (e.inputs.lines as Inputs[]).map((l) => ({ productId: products.get(l.product), quantity: Number(l.qty) })),
        } as never),
      ),
    stock_adjustment: (e) => {
      const i = e.inputs;
      const count = COUNTS[`${company.code} ${e.id}`];
      return count
        ? adjust(e, count.location, count.lines, e.summary.slice(0, 120), i.lines[0].account)
        : adjust(e, i.location, Object.fromEntries((i.lines as Inputs[]).map((l) => [l.product, Number(l.qtyDelta)])), i.reason, i.expenseAccount);
    },
    stocktake: async (e) => {
      // Release B (docs/STOCKTAKE_DESIGN.md 11.2): start, count, finish, hand over, post — the screens in order.
      const i = e.inputs;
      const st = await actions('stocktakes');
      const started = await st.startStocktake!({
        locationId: places.get(i.location), countType: i.countType, productIds: (i.lines as Inputs[]).map((l) => products.get(l.product)), accountingDate: e.date,
      } as never);
      if (!started.ok) return refused(started.error);
      const sessionId = started.id as string;
      const detail = async () => (await st.getStocktake!(sessionId as never)) as Inputs;
      for (const l of i.lines as Inputs[]) {
        const line = ((await detail()).lines as Inputs[]).find((x) => x.sku === l.product);
        if (!line) return refused(`The count has no line for ${l.product}.`);
        const r = await st.saveCount!({ sessionId, lineId: line.id, qtyGood: l.good, qtyDamaged: l.damaged, clientOpId: randomUUID() } as never);
        if (!r.ok) return refused(r.error);
      }
      for (const step of ['finishCounting', 'handOverForPosting'] as const) {
        const r = await st[step]!({ sessionId, expectedVersion: (await detail()).version } as never);
        if (!r.ok) return refused(r.error);
      }
      const now = await detail();
      const writeDowns = (i.lines as Inputs[])
        .filter((l) => l.nrvUnit != null)
        .map((l) => ({ lineId: (now.lines as Inputs[]).find((x) => x.sku === l.product)!.id, nrvUnit: String(rupees(l.nrvUnit)) }));
      return result(
        await st.postStocktake!({ sessionId, expectedVersion: now.version, accounts: i.accounts, writeDowns, operationKey: randomUUID() } as never),
      );
    },
    customer_receipt: receipt,
    pdc_received: async (e) => {
      const i = e.inputs;
      return result(
        await (await actions('cheques')).recordCheque!({
          partyId: people.get(i.party), chequeNumber: i.chequeNo, bankName: i.bank, chequeDate: i.chequeDate, receivedOn: e.date, amount: rupees(i.amount),
          forDocumentId: i.forDocument ? doc(i.forDocument).id : null, operationKey: randomUUID(),
        } as never),
      );
    },
    cheque_dishonoured: async (e) => {
      const i = e.inputs;
      const cheques = await actions('cheques');
      const cheque = ((await cheques.listCheques!({ status: 'deposited' } as never)) as Inputs[]).find((c) => c.chequeNumber === i.chequeNo);
      if (!cheque) return refused(`There is no deposited cheque ${i.chequeNo}.`);
      const r = await cheques.dishonourCheque!({ chequeId: cheque.id, expectedVersion: cheque.version, date: e.date, reason: i.reason, operationKey: randomUUID() } as never);
      if (r.ok) await keepItem(r.returnedDocumentNumber);
      return result(r);
    },
    customer_debit_note: async (e) => {
      const i = e.inputs;
      // The key names the account only in its chart: the income account for charges recovered.
      const income = company.accounts.find((a) => /other income/i.test(a.name))?.code ?? '4300';
      const r = await (await actions('cheques')).recordCustomerDebitNote!({
        partyId: people.get(i.party), date: e.date, amount: rupees(i.amount), incomeAccountCode: income, reason: e.summary.slice(0, 200), operationKey: randomUUID(),
      } as never);
      if (r.ok) docs.set(i.document, { id: r.documentId, transactionId: String((await sql`SELECT transaction_id FROM business_documents WHERE id = ${r.documentId}`)[0]!.transaction_id) });
      return result(r);
    },
    allocation: (e) => allocateMore(e.inputs.receipt, e.inputs.invoice, e.inputs.amount),
    supplier_payment: async (e) => {
      const i = e.inputs;
      // E12x names the bill and the full amount only: the person tried to pay without keeping the tax.
      const allocations = ((i.allocations as Inputs[] | undefined) ?? [{ bill: i.bill, amount: i.amount }]).map((a) => ({
        documentId: doc(a.bill ?? a.document).id,
        amount: rupees(a.amount),
        ...foreignPaid(i),
      }));
      // Paid less than the bills it settles: the difference is the withholding tax kept (rule IT-06).
      const kept = i.allocations && !i.currency ? Math.round((allocations.reduce((s, a) => s + a.amount, 0) - rupees(i.amount)) * 100) / 100 : 0;
      return result(
        await (await actions('documents')).payVendorBills!({
          paymentDate: e.date, paymentAccountCode: i.account ?? '1100', operationKey: randomUUID(), allocations,
          withholding: kept > 0 ? [{ documentId: allocations[0]!.documentId, amount: kept }] : undefined,
        } as never),
      );
    },
    tax_payment: async (e) => {
      // Withholding tax kept last month, paid to the IRD (GC-006 E22).
      const [y, m] = e.date.split('-').map(Number) as [number, number];
      const month = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
      const bank = (e.inputs.lines as Inputs[]).find((l) => l.side === 'C')!.account;
      return result(
        await (await actions('withholding')).remitWithholding!({
          month, paymentAccountCode: bank, date: e.date, reference: e.inputs.operationKey, operationKey: randomUUID(),
        } as never),
      );
    },
    customer_refund: async (e) => {
      // Money back on a sale without a credit note yet (GC-005 E10x): the screen makes the credit note, paid from the account named.
      if (e.inputs.invoice) {
        return commercial(e.id, {
          documentType: 'sales_return', partyName: 'WEB-C1', issueDate: e.date, locationId: [...places.values()][0] ?? null, sourceDocumentId: doc(e.inputs.invoice).id, invoiceKind: 'tax_invoice', paymentAccountCode: e.inputs.via,
          lines: [{ description: e.summary, quantity: 1, unitPrice: Math.round(e.inputs.amount / 1.18) / 100, accountCode: '4100' }],
        });
      }
      return result(
        await (await actions('third-party-payments')).refundCustomerCredit!({
          creditNoteId: doc(e.inputs.creditNote).id, payeePartyId: people.get(e.inputs.payee), amount: rupees(e.inputs.amount), date: e.date,
          paymentAccountCode: e.inputs.account, operationKey: randomUUID(),
        } as never),
      );
    },
    customer_advance: (e) => newAdvance(e, 'customer'),
    staff_advance: (e) => newAdvance(e, 'staff'),
    apply_advance: (e) => useAdvance(e, e.inputs.advance, { kind: 'apply', amount: rupees(e.inputs.amount), documentId: doc(e.inputs.invoice).id }),
    staff_advance_settlement: (e) => {
      const i = e.inputs;
      return all(
        ...(i.expenses as Inputs[]).map((x) => () => useAdvance(e, i.advance, { kind: 'expense_settle', amount: rupees(x.amount), expenseCode: x.account })),
        () => useAdvance(e, i.advance, { kind: 'return_cash', amount: rupees(i.cashReturned.amount), cashCode: i.cashReturned.account }),
      );
    },
    customer_deposit: async (e) =>
      result(
        await (await actions('rental-money')).collectRentalDeposit!({
          documentId: await hireOrder(e.inputs.party, e.date), amount: rupees(e.inputs.amount), paymentAccountCode: e.inputs.account, operationKey: randomUUID(),
        } as never),
      ),
    deposit_refund: async (e) =>
      result(
        await (await actions('rental-money')).refundRentalDeposit!({
          documentId: doc('hire order').id, amount: rupees(e.inputs.amount ?? e.inputs.lines[0].amount), paymentAccountCode: '1100', operationKey: randomUUID(),
        } as never),
      ),
    apply_deposit: async (e) => {
      // The key names the invoice only in the summary text.
      const invoice = /INV-\d+/.exec(e.summary)?.[0];
      if (!invoice) return refused('The key names no invoice.');
      const amount = (e.inputs.lines as Inputs[]).find((l) => l.side === 'D')!.amount;
      return result(
        await (await actions('rental-money')).applyRentalDepositToInvoice!({
          documentId: doc('hire order').id, invoiceId: doc(invoice).id, amount: rupees(amount), date: e.date, operationKey: randomUUID(),
        } as never),
      );
    },
    asset_purchase: async (e) => {
      const i = e.inputs;
      const lines = i.lines as Inputs[];
      const bought = await purchase({ ...e, inputs: { ...i, lines: lines.map((l) => ({ ...l, account: i.assetAccount })) } } as GoldenEvent, i.paidFrom ? 'cash_purchase' : 'purchase');
      if (bought.status !== 'done') return bought;
      const categoryId = await assetCategory(i.assetAccount, i.usefulLifeMonths);
      const assets = await actions('assets');
      for (const l of lines) {
        const r = await assets.addAssetFromPurchase!({
          transactionId: doc(i.document).transactionId, categoryId, name: l.description, quantity: Number(l.qty),
          cost: rupees(Number(l.qty) * l.unitPrice), lifeMonths: i.usefulLifeMonths, operationKey: randomUUID(),
        } as never);
        if (!r.ok) return refused(r.error);
      }
      return done;
    },
    asset_write_off: async (e) => {
      // The key gives the entry; the screen asks which asset and how many units: those whose unit cost makes the amount.
      const cost = (e.inputs.lines as Inputs[]).find((l) => l.side === 'C')!.amount;
      const assets = await actions('assets');
      const { assets: all } = await assets.listAssets!();
      const asset = all.find((a: Inputs) => {
        const unit = Math.round((a.now.cost * 100) / a.now.units);
        const word = String(a.name).toLowerCase().split(' ').at(-1);
        return a.status === 'active' && cost % unit === 0 && e.summary.toLowerCase().includes(word);
      });
      if (!asset) return refused('No asset in the register matches this write-off.');
      return result(
        await assets.disposeAsset!({
          assetId: asset.id, kind: 'write_off', units: cost / Math.round((asset.now.cost * 100) / asset.now.units), date: e.date, reason: e.summary, operationKey: randomUUID(),
        } as never),
      );
    },
    // Web orders (GC-005, rules EC-02 and EC-03): the payout settles everything open on the channel's clearing account that day.
    gateway_settlement: (e) => {
      const lines = e.inputs.lines as Inputs[];
      const bank = lines.find((l) => l.side === 'D' && /^1[01]/.test(l.account))!;
      const fee = lines.find((l) => l.side === 'D' && l !== bank)!;
      return payout(e, 'gateway', lines.find((l) => l.side === 'C')!.account, { bank: bank.account, net: bank.amount, feeAccount: fee.account, feeNet: fee.amount, feeVat: 0, invoice: null });
    },
    courier_remittance: (e) => {
      const kept = e.inputs.deductions as Inputs[];
      const [feeNet, feeVat] = [kept.reduce((s, d) => s + d.net, 0), kept.reduce((s, d) => s + d.vat, 0)];
      return payout(e, 'courier', '1220', { bank: '1100', net: e.inputs.codCollected - feeNet - feeVat, feeAccount: '6450', feeNet, feeVat, invoice: e.inputs.document });
    },
    // Income earned over time (GC-006 rule IT-02): the month-end release of Sales → Deferred revenue.
    revenue_release: async (e) => result(await (await actions('deferred-revenue')).releaseRevenue!({ month: e.date.slice(0, 7), operationKey: randomUUID() } as never)),
    // Month end in another currency (IT-04, GA-01): the closing rate is in the key's text. BookOne takes it back itself on the next day.
    fx_revaluation: async (e) =>
      result(await (await actions('foreign-currency')).revalueMonth!({ month: e.date.slice(0, 7), rates: { USD: / at (\d+\.\d+)/.exec(e.summary)![1]! }, operationKey: randomUUID() } as never)),
    fx_revaluation_reversal: async () => done,
    depreciation: async (e) => result(await (await actions('assets')).runDepreciation!({ month: e.date.slice(0, 7), operationKey: randomUUID() } as never)),
    close_period: async (e) => {
      // BookOne asks for the closing rate of what is open before a month closes. The key has no difference in this month, so the rate is
      // still the one of the invoice: nothing may post, which the replay then checks.
      const view = foreignCompany ? await (await actions('foreign-currency')).revalueMonth!({ month: e.inputs.period, rates: { USD: '300.00' }, operationKey: randomUUID() } as never) : null;
      if (view && !view.ok && !/nothing was open|already valued/i.test(view.error ?? '')) return result(view);
      return result(await (await actions('period-close')).closeMonth!(e.inputs.period as never));
    },
    reopen_period: async (e) => result(await (await actions('period-close')).reopenMonth!(e.inputs.period as never, e.inputs.reason as never)),
  };
  // Goods thrown away and goods missing at a count are stock adjustments in BookOne.
  perform.wastage = perform.stock_adjustment!;
  perform.stock_count = perform.stock_adjustment!;

  /** Fixed assets: one category per cost account, its accounts found by name in the key's chart. */
  const assetCategory = async (costCode: string, lifeMonths: number): Promise<string> => {
    const assets = await actions('assets');
    const setup = await assets.getAssetSetup!();
    const found = setup.categories.find((c: Inputs) => c.cost.code === costCode);
    if (found) return found.id;
    const byName = (re: RegExp) => company.accounts.find((a) => re.test(a.name))?.code;
    const made = await assets.saveAssetCategory!({
      name: company.accounts.find((a) => a.code === costCode)!.name.replace(/\s*\(cost\)\s*$/i, ''),
      kind: 'equipment', method: 'straight_line', lifeMonths, costAccountCode: costCode,
      accumulatedAccountCode: byName(/^accumulated depreciation/i), expenseAccountCode: byName(/^depreciation/i), disposalAccountCode: byName(/write-off|disposal/i),
    } as never);
    if (!made.ok) throw new Error(made.error);
    return made.id;
  };

  return {
    async setup() {
      const { classifiedSeedValues } = await import('@bookone/accounting');
      await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
      await sql`UPDATE tenants SET modules = ${sql.json({ sales: true, purchase: true, inventory: true, pos: true, rental: true, assets: true, hr: true })} WHERE id = ${tenantId}`;
      // GC-001 sells a product without stock on purpose: its refusal must be about the cost.
      await sql`INSERT INTO inventory_settings (tenant_id, costing_method, negative_stock_policy) VALUES (${tenantId}, 'fifo', ${company.code === 'GC-001' ? 'allow' : 'block'})`;
      await sql`INSERT INTO purchase_settings (tenant_id, post_grni_on_receipt) VALUES (${tenantId}, '1')`;
      await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${tenantId}, ${company.vatRegistered ? '1' : '0'}, '18')`;
      for (const a of company.accounts) {
        if ((await sql`SELECT 1 FROM accounts WHERE tenant_id = ${tenantId} AND code = ${a.code}`).length) continue;
        const s = classifiedSeedValues(a);
        await sql`INSERT INTO accounts (tenant_id, code, name, type, normal_side, subtype, purpose, is_group, is_system, is_contra, cash_flow_class, liquidity, reconcilable, control_role, is_active, version)
          VALUES (${tenantId}, ${s.code}, ${s.name}, ${s.type}, ${s.normalSide}, ${s.subtype}, ${s.purpose}, '0', '0', ${s.isContra}, ${s.cashFlowClass}, ${s.liquidity}, ${s.reconcilable}, ${s.controlRole}, '1', 1)`;
      }
      for (const l of company.locations) {
        places.set(l.code, String((await sql`INSERT INTO locations (tenant_id, name, location_type) VALUES (${tenantId}, ${l.code}, 'shop') RETURNING id`)[0]!.id));
      }
      for (const p of company.parties) {
        people.set(
          p.id,
          String(
            (
              await sql`INSERT INTO parties (tenant_id, name, kind, is_customer, is_vendor)
                VALUES (${tenantId}, ${p.id}, ${p.kind === 'supplier' ? 'vendor' : p.kind}, ${p.kind === 'customer' ? '1' : '0'}, ${p.kind === 'supplier' ? '1' : '0'}) RETURNING id`
            )[0]!.id,
          ),
        );
        // Withholding tax (rule IT-06): the key's resident individual paid above a monthly amount, at the company's WHT rate.
        const above = /resident individual.*above LKR ([\d,]+) a month/i.exec(String((p as Inputs).note ?? ''));
        const rate = (company as Inputs).rates?.WHT as number | undefined;
        if (p.kind === 'supplier' && above && rate) {
          await sql`UPDATE parties SET wht_rate_bp = ${Math.round(rate * 10_000)}, wht_threshold = ${above[1]!.replace(/,/g, '')},
            wht_kind = 'a resident individual service provider' WHERE id = ${people.get(p.id)!}`;
        }
      }
      // Loyalty points (GC-011, rule SM-04): "earn 1 point per LKR 100 spent", points at face value, VAT on the full price.
      const earn = /earn (\d+) points? per LKR ([\d,]+)/i.exec(company.parties.map((p) => String((p as Inputs).note ?? '')).join(' '));
      if (golden.scenario.events.some((e) => e.type === 'loyalty_points_issued') && earn) {
        const r = await (await actions('loyalty')).saveLoyaltySettings!({
          enabled: true, earnUnit: Number(earn[2]!.replace(/,/g, '')), pointsPerUnit: Number(earn[1]), pointValue: rupees(pointValueCents()),
          earnBase: 'total_incl_vat', earnOnExempt: true, earnOnPointsPaid: false, allocation: 'face_value', breakageRateBp: 0,
          expiryMonths: 12, minRedeemPoints: 0, vatOnPoints: 'full_price', liabilityAccountCode: LOYALTY_LIABILITY, deferralAccountCode: '4070',
        } as never);
        if (!r.ok) throw new Error(`Loyalty settings: ${r.error}`);
      }
      // Input VAT apportionment (GC-011 rule SM-02, GC-012 rule PR-03): a fixed provisional ratio when every key fraction is
      // n/100 (GC-012, 40 %), otherwise the month's sales so far (GC-011). Blocked VAT goes on the cost line, as both keys do.
      if (apportionment) {
        const r = await (await actions('input-vat')).saveInputVatSettings!({
          enabled: true, ratioMethod: apportionment.method, provisionalRatioPercent: apportionment.percent, deMinimis: 0,
          blockedTo: 'cost', blockedAccountCode: null, adjustmentAccountCode: '6970',
        } as never);
        if (!r.ok) throw new Error(`Input VAT settings: ${r.error}`);
      }
      if (foreignCompany) {
        const r = await (await actions('foreign-currency')).saveForeignCurrencySettings!({ on: true, revalue: 'monthly' } as never);
        if (!r.ok) throw new Error(`Foreign currency settings: ${r.error}`);
      }
      const opened = new Set(golden.scenario.events.filter((e) => e.type === 'opening_stock').map((e) => e.inputs.product));
      for (const p of company.products) {
        if (opened.has(p.sku) || !/^[A-Z0-9-]+$/.test(p.sku)) continue;
        const r = await newProduct(p.sku);
        if (r.status !== 'done') throw new Error(`${p.sku}: ${r.reason}`);
      }
    },

    async perform(event) {
      const run = perform[event.type];
      if (!run) return refused(`BookOne has no screen for "${event.type}".`);
      vi.setSystemTime(new Date(`${event.performedOn}T06:00:00Z`));
      return run(event);
    },

    async reports(from, to) {
      const period = `${from}_${to}`;
      const cents = (n: number) => Math.round(n * 100);
      const pack = await (await actions('financial-statements')).getFinancialStatements!(period as never);
      const line = (s: { lines: { key: string; amount: number }[] }, key: string) => cents(s.lines.find((l) => l.key === key)?.amount ?? 0);
      const { vat } = await (await actions('workspace')).getReports!(period as never);
      const aging = await actions('commercial-docs');
      return {
        'profit for the month': line(pack.profitOrLoss, 'profit_for_period'),
        'total assets': line(pack.financialPosition, 'total_assets'),
        'total equity': line(pack.financialPosition, 'total_equity'),
        'closing cash': line(pack.cashFlows, 'closing_cash'),
        'net cash from operating activities': line(pack.cashFlows, 'net_operating'),
        'output VAT': cents(vat.outputVat),
        'input VAT': cents(vat.inputVat),
        'customer balances': cents((await aging.getArAgingSummary!(to as never)).grandTotal),
        'supplier balances': cents((await aging.getApAgingSummary!(to as never)).grandTotal),
      };
    },
  };
}
