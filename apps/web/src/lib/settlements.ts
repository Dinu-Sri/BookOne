import 'server-only';
import { randomUUID } from 'node:crypto';
import { feeWarning, type ReportProfile, settlementPosting, settlementTotals, type SettlementKind, type SettlementLine, type SettlementLineKind } from '@bookone/accounting';
import { accounts, and, asc, db, desc, eq, isNull, settlementBatches, settlementBatchLines, settlementChannels, sql } from '@bookone/db';
import { childKey, postOperation, reverseOperation } from '@bookone/ledger-core';
import { recordCustomerDebitNoteFor } from '@/lib/cheques';
import { ledgerLines } from '@/lib/ledger-lines';
import { sriLankaToday } from '@/lib/sri-lanka-day';

/**
 * Payouts of payment gateways and couriers (docs/ECOMMERCE_SETTLEMENT_DESIGN.md, rules EC-01 to EC-04). What waits in a channel's
 * clearing account comes from the ledger itself: each paid sale, receipt, refund or chargeback there is one item, settled once.
 * Guard G23 and checks CG-A18 and CG-A19 watch it. Callers run inside withTenantContext; the actions add the permission checks.
 */

export const DEFAULT_FEE_ACCOUNT: Record<SettlementKind, string> = { gateway: '6600', courier: '6450' };
const FEE_ROLE_VAT_INPUT = 'vat_input';
const cents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);
const text = (c: number) => (c / 100).toFixed(2);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type SettlementChannel = {
  id: string;
  kind: SettlementKind;
  name: string;
  clearing: { id: string; code: string; name: string };
  fee: { id: string; code: string; name: string };
  bankCode: string | null;
  feeRateBp: number | null;
  feeVatBp: number;
  overdueDays: number;
  startsOn: string;
  active: boolean;
  importProfile: ReportProfile | null;
};

/** One amount waiting in the clearing account. Above zero the channel owes it; below zero it is taken from the next payout. */
export type OpenItem = { transactionId: string; kind: SettlementLineKind; reference: string; order: string | null; party: string; date: string; amount: number; days: number; overdue: boolean };

type ItemRow = { transaction_id: string; date: string; party: string | null; description: string | null; number: string | null; document_type: string | null; order_no: string | null; amount: string };

export async function listChannels(tenantId: string): Promise<SettlementChannel[]> {
  const account = (id: unknown) => sql<{ id: string; code: string; name: string }>`(SELECT jsonb_build_object('id', a.id, 'code', a.code, 'name', a.name) FROM accounts a WHERE a.id = ${id})`;
  const rows = await db()
    .select({ c: settlementChannels, clearing: account(settlementChannels.clearingAccountId), fee: account(settlementChannels.feeAccountId), bank: sql<string | null>`(SELECT a.code FROM accounts a WHERE a.id = ${settlementChannels.bankAccountId})` })
    .from(settlementChannels)
    .where(eq(settlementChannels.tenantId, tenantId))
    .orderBy(desc(settlementChannels.isActive), asc(settlementChannels.name));
  return rows.map(({ c, clearing, fee, bank }) => ({
    id: c.id,
    kind: c.kind as SettlementKind,
    name: c.name,
    clearing,
    fee,
    bankCode: bank,
    feeRateBp: c.expectedFeeRateBp,
    feeVatBp: c.feeVatRateBp,
    overdueDays: c.overdueDays,
    startsOn: c.startsOn,
    active: c.isActive,
    importProfile: (c.importProfile as ReportProfile | null) ?? null,
  }));
}

/**
 * The open items of a channel: every live entry on its clearing account from the channel's first day, less the entries of payouts,
 * less what a live payout already settles (`exceptBatch` leaves its own lines open, for editing a draft).
 */
export async function openItems(tenantId: string, channel: SettlementChannel, exceptBatch: string | null = null, today = sriLankaToday()): Promise<OpenItem[]> {
  const rows = (await db().execute(sql`
    SELECT t.id AS transaction_id, t.date, t.party, t.description, d.document_number AS number, d.document_type,
           coalesce(o.external_id, (SELECT string_agg(coalesce(o2.external_id, d2.document_number), ', ' ORDER BY d2.document_number)
              FROM settlement_allocations sa JOIN business_documents d2 ON d2.transaction_id = sa.invoice_transaction_id AND d2.tenant_id = sa.tenant_id LEFT JOIN commerce_orders o2 ON o2.document_id = d2.id AND o2.tenant_id = ${tenantId}::uuid
             WHERE sa.payment_transaction_id = t.id AND sa.tenant_id = ${tenantId}::uuid AND sa.voided_at IS NULL AND sa.reverses_allocation_id IS NULL)) AS order_no,
           sum(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END)::text AS amount
      FROM transactions t
      JOIN journal_entries je ON je.transaction_id = t.id AND je.tenant_id = t.tenant_id AND je.voided_at IS NULL
      JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL AND jl.account_id = ${channel.clearing.id}::uuid
      LEFT JOIN business_documents d ON d.transaction_id = t.id AND d.tenant_id = t.tenant_id AND d.voided_at IS NULL
      LEFT JOIN commerce_orders o ON o.document_id = d.id AND o.tenant_id = t.tenant_id
     WHERE t.tenant_id = ${tenantId}::uuid AND t.voided_at IS NULL AND t.date >= ${channel.startsOn}
       AND t.reversed_by_transaction_id IS NULL AND t.reverses_transaction_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM settlement_batches b WHERE b.tenant_id = t.tenant_id AND b.transaction_id = t.id)
       AND NOT EXISTS (SELECT 1 FROM settlement_batch_lines l WHERE l.source_transaction_id = t.id AND l.is_live AND l.batch_id IS DISTINCT FROM ${exceptBatch}::uuid)
     GROUP BY t.id, t.date, t.party, t.description, d.document_number, d.document_type, o.external_id
    HAVING sum(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END) <> 0
     ORDER BY t.date, t.id
     LIMIT 5000`)) as unknown as ItemRow[];
  return rows.map((r) => {
    const amount = cents(r.amount);
    const days = Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${r.date}T00:00:00Z`)) / 86_400_000));
    const kind: SettlementLineKind = amount > 0 ? (channel.kind === 'courier' ? 'cod' : 'charge') : r.document_type === 'customer_debit_note' ? 'chargeback' : 'refund';
    return { transactionId: r.transaction_id, kind, reference: r.number ?? (r.description ?? 'Entry').slice(0, 120), order: r.order_no, party: r.party ?? '', date: r.date, amount: Math.abs(amount), days, overdue: amount > 0 && days > channel.overdueDays };
  });
}

export type ChannelInput = { id?: string | null; kind: SettlementKind; name: string; clearingCode: string; feeCode: string; bankCode: string | null; feeRate: number | null; feeVat: number; overdueDays: number; startsOn: string; active: boolean };

export async function saveChannelFor(ctx: { tenantId: string; userId: string }, input: ChannelInput): Promise<string> {
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80) throw new Error('Enter the name of the gateway or courier.');
  if (!DAY.test(input.startsOn)) throw new Error('Choose the first day.');
  if (!Number.isInteger(input.overdueDays) || input.overdueDays < 1 || input.overdueDays > 365) throw new Error('The days before an item is late are from 1 to 365.');
  for (const [label, rate] of [['The usual fee', input.feeRate ?? 0], ['VAT on the fee', input.feeVat]] as const) {
    if (!(rate >= 0 && rate <= 100)) throw new Error(`${label} is from 0 to 100 percent.`);
  }
  const find = async (code: string | null, ok: RegExp, message: string) => {
    if (!code) return null;
    const [a] = await db().select({ id: accounts.id, isGroup: accounts.isGroup, isActive: accounts.isActive }).from(accounts).where(and(eq(accounts.tenantId, ctx.tenantId), eq(accounts.code, code), isNull(accounts.voidedAt))).limit(1);
    if (!a || !ok.test(code) || a.isGroup === '1' || a.isActive !== '1') throw new Error(message);
    return a.id;
  };
  const clearing = await find(input.clearingCode, /^12(0[1-9]|[1-9]\d)$/, 'Choose a clearing account, from 1201 to 1299.');
  const fee = await find(input.feeCode, /^[56]\d{3}$/, 'Choose the expense account for the fee.');
  if (!clearing || !fee) throw new Error('Choose the clearing account and the expense account for the fee.');
  const bank = await find(input.bankCode, /^1[01]\d\d$/, 'Choose the bank account the payouts go to.');
  const values = {
    kind: input.kind, name, clearingAccountId: clearing, feeAccountId: fee, bankAccountId: bank, isActive: input.active, startsOn: input.startsOn, overdueDays: input.overdueDays,
    expectedFeeRateBp: input.feeRate === null ? null : Math.round(input.feeRate * 100), feeVatRateBp: Math.round(input.feeVat * 100), updatedAt: new Date(),
  };
  if (input.id) {
    if (!UUID.test(input.id)) throw new Error('This channel was not found.');
    const [row] = await db().update(settlementChannels).set(values).where(and(eq(settlementChannels.tenantId, ctx.tenantId), eq(settlementChannels.id, input.id))).returning({ id: settlementChannels.id });
    if (!row) throw new Error('This channel was not found.');
    return row.id;
  }
  const [taken] = await db().select({ name: settlementChannels.name }).from(settlementChannels).where(and(eq(settlementChannels.tenantId, ctx.tenantId), eq(settlementChannels.clearingAccountId, clearing))).limit(1);
  if (taken) throw new Error(`${taken.name} already uses this clearing account. Each gateway or courier needs its own.`);
  const [row] = await db().insert(settlementChannels).values({ ...values, tenantId: ctx.tenantId, createdBy: ctx.userId }).returning({ id: settlementChannels.id });
  return row!.id;
}

export type PayoutInput = {
  id?: string | null;
  version?: number;
  channelId: string;
  reference: string;
  settledOn: string;
  bankCode: string;
  feeNet: number;
  feeVat: number;
  feeInvoiceNumber: string | null;
  /** What the bank received. */
  net: number;
  note?: string | null;
  transactionIds: string[];
  /** The columns of the report used, remembered for the next one. */
  columns?: ReportProfile | null;
};

export type Payout = {
  id: string; channelId: string; channelName: string; kind: SettlementKind; reference: string; settledOn: string; bankCode: string; bankName: string; status: 'draft' | 'posted' | 'reversed' | 'cancelled'; version: number;
  charges: number; refunds: number; chargebacks: number; cod: number; feeNet: number; feeVat: number; feeInvoiceNumber: string | null; net: number; note: string | null;
  transactionId: string | null; reversalTransactionId: string | null; banked: boolean; draftedByAgent: string | null; createdAt: string; postedAt: string | null;
};
export type PayoutLine = { transactionId: string | null; kind: SettlementLineKind; reference: string; amount: number };

async function channelOf(tenantId: string, id: string): Promise<SettlementChannel> {
  const found = UUID.test(id) ? (await listChannels(tenantId)).find((c) => c.id === id) : undefined;
  if (!found) throw new Error('Choose the gateway or courier.');
  return found;
}

async function bankAccount(tenantId: string, code: string) {
  const [a] = await db().select({ id: accounts.id, code: accounts.code, isActive: accounts.isActive, isGroup: accounts.isGroup }).from(accounts).where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code), isNull(accounts.voidedAt))).limit(1);
  if (!a || !/^1[01]\d\d$/.test(a.code) || a.isActive !== '1' || a.isGroup === '1') throw new Error('Choose the bank account the payout went to.');
  return a;
}

/** Writes or changes a draft. Nothing posts. The lines are items open right now, so the amounts are BookOne's own. */
export async function savePayoutDraftFor(ctx: { tenantId: string; userId: string; agentLabel?: string | null }, input: PayoutInput): Promise<string> {
  const channel = await channelOf(ctx.tenantId, input.channelId);
  if (!channel.active) throw new Error(`${channel.name} is switched off. Switch it on in the Channels tab first.`);
  const reference = input.reference.trim();
  if (!reference || reference.length > 80) throw new Error('Enter the number of the payout, up to 80 characters.');
  if (!DAY.test(input.settledOn)) throw new Error('Enter the day the bank received the payout.');
  if (input.settledOn > sriLankaToday()) throw new Error('A payout cannot be dated in the future.');
  const wanted = [...new Set(input.transactionIds)];
  if (!wanted.length) throw new Error('Choose the orders this payout pays for.');
  const bank = await bankAccount(ctx.tenantId, input.bankCode);
  // One writer for a channel at a time, so two people cannot put one order in two payouts.
  await db().execute(sql`SELECT id FROM settlement_channels WHERE id = ${channel.id}::uuid FOR UPDATE`);
  const open = new Map((await openItems(ctx.tenantId, channel, input.id ?? null)).map((i) => [i.transactionId, i]));
  const items = wanted.map((id) => open.get(id));
  if (items.some((i) => !i)) throw new Error('One of these orders is no longer open. It may be in another payout. Reload the page and choose again.');
  const late = items.find((i) => i!.date > input.settledOn);
  if (late) throw new Error(`${late.reference} is dated ${late.date}, after this payout.`);
  const [feeNet, feeVat, net] = [input.feeNet, input.feeVat, input.net].map((v) => Math.round(v * 100)) as [number, number, number];
  const totals = settlementTotals({ lines: items.map((i) => ({ kind: i!.kind, reference: i!.reference, amount: i!.amount, matched: true })), feeNet, feeVat });
  if (feeNet < 0 || feeVat < 0 || feeVat > feeNet) throw new Error('Check the fee and its VAT.');
  if (feeVat > 0 && !input.feeInvoiceNumber?.trim()) throw new Error('VAT on the fee can be claimed only with the number of its tax invoice.');
  if (totals.net !== net) throw new Error(`The lines come to ${text(totals.net)}, but the bank received ${text(net)}. The difference is ${text(net - totals.net)}.`);
  const values = {
    reference, settledOn: input.settledOn, bankAccountId: bank.id, chargesAmount: text(totals.charges), refundsAmount: text(totals.refunds), chargebacksAmount: text(totals.chargebacks), codAmount: text(totals.cod),
    feeNet: text(feeNet), feeVat: text(feeVat), feeInvoiceNumber: input.feeInvoiceNumber?.trim() || null, netAmount: text(net), note: input.note?.trim().slice(0, 500) || null,
  };
  let id = input.id ?? null;
  if (id) {
    const row = await lockPayout(ctx.tenantId, id, input.version ?? -1);
    if (row.status !== 'draft') throw new Error('Only a draft can be changed. Undo the payout and enter it again.');
    if (row.channelId !== channel.id) throw new Error('A payout stays with its gateway or courier.');
    await db().delete(settlementBatchLines).where(eq(settlementBatchLines.batchId, id));
    await db().update(settlementBatches).set({ ...values, version: row.version + 1 }).where(eq(settlementBatches.id, id));
  } else {
    const [same] = await db().select({ status: settlementBatches.status }).from(settlementBatches)
      .where(and(eq(settlementBatches.channelId, channel.id), sql`lower(btrim(${settlementBatches.reference})) = lower(${reference})`, sql`${settlementBatches.status} IN ('draft', 'posted')`)).limit(1);
    if (same) throw new Error(`Payout ${reference} of ${channel.name} is already in BookOne${same.status === 'draft' ? ' as a draft' : ''}.`);
    id = randomUUID();
    await db().insert(settlementBatches).values({ ...values, id, tenantId: ctx.tenantId, channelId: channel.id, createdBy: ctx.userId, draftedByAgent: ctx.agentLabel ?? null });
  }
  const batchId = id;
  await db().insert(settlementBatchLines).values(items.map((i) => ({ tenantId: ctx.tenantId, batchId, kind: i!.kind, sourceTransactionId: i!.transactionId, reference: (i!.order ?? i!.reference).slice(0, 120), amount: text(i!.amount) })));
  if (input.columns) {
    const { reference: order, amount, fee } = input.columns;
    if ([order, amount, fee ?? ''].some((c) => typeof c !== 'string' || c.length > 200)) throw new Error('Choose the columns of the report again.');
    await db().update(settlementChannels).set({ importProfile: { reference: order, amount, fee } }).where(eq(settlementChannels.id, channel.id));
  }
  return batchId;
}

async function lockPayout(tenantId: string, id: string, version: number) {
  if (!UUID.test(id)) throw new Error('This payout was not found.');
  await db().execute(sql`SELECT id FROM settlement_batches WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`);
  const [row] = await db().select().from(settlementBatches).where(and(eq(settlementBatches.tenantId, tenantId), eq(settlementBatches.id, id))).limit(1);
  if (!row) throw new Error('This payout was not found.');
  if (row.version !== version) throw new Error('This payout was changed by someone else. Reload the page and try again.');
  return row;
}

async function inputVatCode(tenantId: string): Promise<string> {
  const [a] = await db().select({ code: accounts.code }).from(accounts).where(and(eq(accounts.tenantId, tenantId), eq(accounts.controlRole, FEE_ROLE_VAT_INPUT), isNull(accounts.voidedAt))).orderBy(asc(accounts.code)).limit(1);
  if (!a) throw new Error('This company has no input VAT account. Set up VAT first, or enter the fee with its VAT in it.');
  return a.code;
}

/** Dr bank, Dr fee, Dr input VAT, Cr clearing; every amount is checked again against what is open now. */
export async function postPayoutFor(ctx: { tenantId: string; userId: string }, input: { id: string; version: number; operationKey: string }): Promise<{ transactionId: string }> {
  const row = await lockPayout(ctx.tenantId, input.id, input.version);
  if (row.status !== 'draft') throw new Error('This payout is already posted, undone or cancelled.');
  const channel = await channelOf(ctx.tenantId, row.channelId);
  const open = new Map((await openItems(ctx.tenantId, channel, row.id)).map((i) => [i.transactionId, i]));
  const stored = await db().select().from(settlementBatchLines).where(eq(settlementBatchLines.batchId, row.id));
  const lines: SettlementLine[] = stored.map((l) => {
    const now = l.sourceTransactionId ? open.get(l.sourceTransactionId) : undefined;
    return { kind: l.kind as SettlementLineKind, reference: l.reference, amount: cents(l.amount), matched: Boolean(now && now.amount === cents(l.amount) && now.kind === l.kind) };
  });
  const built = settlementPosting({ kind: channel.kind, lines, feeNet: cents(row.feeNet), feeVat: cents(row.feeVat), feeInvoiceNumber: row.feeInvoiceNumber, net: cents(row.netAmount) });
  if (!built.ok) throw new Error(built.error);
  const [bank] = await db().select({ id: accounts.id, code: accounts.code }).from(accounts).where(eq(accounts.id, row.bankAccountId)).limit(1);
  if (!bank) throw new Error('The bank account of this payout was not found.');
  const memo = `Payout ${row.reference} of ${channel.name}`;
  const code = { bank: bank.code, fee: channel.fee.code, clearing: channel.clearing.code, fee_vat: row.feeVat && cents(row.feeVat) ? await inputVatCode(ctx.tenantId) : '' };
  const posted = await postOperation({
    tenantId: ctx.tenantId, userId: ctx.userId, operationKey: input.operationKey, kind: 'settlement', source: { kind: 'settlement', id: row.id }, date: row.settledOn,
    transaction: {
      accountingType: 'transfer', direction: built.totals.net >= 0 ? 'money_in' : 'money_out', party: channel.name, description: memo, amount: text(Math.abs(built.totals.net || built.totals.clearing)),
      paymentMethod: 'Bank', paymentAccountId: bank.id, transferSourceAccountId: channel.clearing.id, isAlreadySettled: true, ...(row.feeInvoiceNumber ? { invoiceRef: row.feeInvoiceNumber } : {}),
    },
    memo,
    lines: await ledgerLines(ctx.tenantId, built.postings.map((p) => ({ accountCode: code[p.role], side: p.side, amount: p.amount / 100, memo: p.role === 'fee' ? `Fee of ${memo}` : memo }))),
    audit: { tableName: 'settlement_batches', recordId: row.id, notes: memo, newValues: { reference: row.reference, net: row.netAmount, fee: row.feeNet, lines: stored.length } },
  });
  await db().update(settlementBatches).set({ status: 'posted', transactionId: posted.transactionId, postedBy: ctx.userId, postedAt: new Date(), version: row.version + 1 }).where(eq(settlementBatches.id, row.id));
  return { transactionId: posted.transactionId };
}

/** Undo: the mirror entry; the orders are open again. Not while the payout is matched to the bank. */
export async function undoPayoutFor(ctx: { tenantId: string; userId: string }, input: { id: string; version: number; date: string; reason: string; operationKey: string }): Promise<void> {
  if (!DAY.test(input.date)) throw new Error('Enter the date.');
  if (!input.reason.trim()) throw new Error('Say why the payout is undone.');
  const row = await lockPayout(ctx.tenantId, input.id, input.version);
  if (row.status !== 'posted' || !row.transactionId) throw new Error('Only a posted payout can be undone.');
  if (input.date < row.settledOn) throw new Error(`The payout is dated ${row.settledOn}; undo it on that day or later.`);
  if ((await bankedIds(ctx.tenantId, [row.transactionId])).has(row.transactionId)) throw new Error('This payout is matched to the bank statement. Take the match back in Reconciliation first.');
  const reversal = await reverseOperation({ tenantId: ctx.tenantId, userId: ctx.userId, operationKey: input.operationKey, transactionId: row.transactionId, date: input.date, reason: input.reason.trim().slice(0, 500) });
  await db().update(settlementBatches).set({ status: 'reversed', reversalTransactionId: reversal.transactionId, version: row.version + 1 }).where(eq(settlementBatches.id, row.id));
}

export async function cancelPayoutDraftFor(tenantId: string, input: { id: string; version: number }): Promise<void> {
  const row = await lockPayout(tenantId, input.id, input.version);
  if (row.status !== 'draft') throw new Error('Only a draft can be cancelled. Undo a posted payout instead.');
  await db().update(settlementBatches).set({ status: 'cancelled', version: row.version + 1 }).where(eq(settlementBatches.id, row.id));
}

/** Accounting → Transactions must not reverse a payout behind its back: the register would still say posted. */
export async function settlementReversalProblem(tenantId: string, transactionId: string): Promise<string | null> {
  const rows = (await db().execute(sql`
    SELECT b.reference, c.name, (b.transaction_id = ${transactionId}::uuid) AS own
      FROM settlement_batches b JOIN settlement_channels c ON c.id = b.channel_id
     WHERE b.tenant_id = ${tenantId}::uuid AND b.status = 'posted'
       AND (b.transaction_id = ${transactionId}::uuid OR EXISTS (SELECT 1 FROM settlement_batch_lines l WHERE l.batch_id = b.id AND l.is_live AND l.source_transaction_id = ${transactionId}::uuid))
     LIMIT 1`)) as unknown as { reference: string; name: string; own: boolean }[];
  const b = rows[0];
  if (!b) return null;
  return b.own ? `This is payout ${b.reference} of ${b.name}. Undo it in E-commerce → Payouts.` : `This is in payout ${b.reference} of ${b.name}. Undo the payout first, or record a refund.`;
}

/** Payout entries a person has matched to a bank statement line. */
async function bankedIds(tenantId: string, transactionIds: string[]): Promise<Set<string>> {
  if (!transactionIds.length) return new Set();
  const ids = sql.join(transactionIds.map((id) => sql`${id}::uuid`), sql`, `);
  const rows = (await db().execute(sql`
    SELECT bt.transaction_id AS id
      FROM bank_reconciliation_case_book_transactions bt JOIN bank_reconciliation_cases c ON c.id = bt.case_id
     WHERE c.tenant_id = ${tenantId}::uuid AND c.state = 'confirmed' AND c.voided_at IS NULL AND bt.voided_at IS NULL AND bt.transaction_id IN (${ids})`)) as unknown as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

export async function listPayouts(tenantId: string, id?: string): Promise<Payout[]> {
  if (id && !UUID.test(id)) return [];
  const rows = await db()
    .select({ b: settlementBatches, channel: settlementChannels.name, kind: settlementChannels.kind, bankCode: accounts.code, bankName: accounts.name })
    .from(settlementBatches)
    .innerJoin(settlementChannels, eq(settlementChannels.id, settlementBatches.channelId))
    .innerJoin(accounts, eq(accounts.id, settlementBatches.bankAccountId))
    .where(and(eq(settlementBatches.tenantId, tenantId), id ? eq(settlementBatches.id, id) : undefined))
    .orderBy(desc(settlementBatches.settledOn), desc(settlementBatches.createdAt))
    .limit(500);
  const banked = await bankedIds(tenantId, rows.flatMap((r) => (r.b.transactionId ? [r.b.transactionId] : [])));
  return rows.map(({ b, channel, kind, bankCode, bankName }) => ({
    id: b.id, channelId: b.channelId, channelName: channel, kind: kind as SettlementKind, reference: b.reference, settledOn: b.settledOn, bankCode, bankName,
    status: b.status as Payout['status'], version: b.version,
    charges: cents(b.chargesAmount), refunds: cents(b.refundsAmount), chargebacks: cents(b.chargebacksAmount), cod: cents(b.codAmount),
    feeNet: cents(b.feeNet), feeVat: cents(b.feeVat), feeInvoiceNumber: b.feeInvoiceNumber, net: cents(b.netAmount), note: b.note,
    transactionId: b.transactionId, reversalTransactionId: b.reversalTransactionId, banked: Boolean(b.transactionId && banked.has(b.transactionId)),
    draftedByAgent: b.draftedByAgent, createdAt: b.createdAt.toISOString(), postedAt: b.postedAt?.toISOString() ?? null,
  }));
}

export async function payoutDetail(tenantId: string, id: string): Promise<{ payout: Payout; lines: PayoutLine[]; warning: string | null } | null> {
  const [payout] = await listPayouts(tenantId, id);
  if (!payout) return null;
  const stored = await db().select().from(settlementBatchLines).where(and(eq(settlementBatchLines.tenantId, tenantId), eq(settlementBatchLines.batchId, id))).orderBy(asc(settlementBatchLines.kind), asc(settlementBatchLines.reference));
  const channel = (await listChannels(tenantId)).find((c) => c.id === payout.channelId);
  return {
    payout,
    lines: stored.map((l) => ({ transactionId: l.sourceTransactionId, kind: l.kind as SettlementLineKind, reference: l.reference, amount: cents(l.amount) })),
    // The fee is taken on payments, not on refunds (golden E14).
    warning: feeWarning({ base: payout.charges + payout.cod, feeNet: payout.feeNet, rateBp: channel?.feeRateBp ?? null, lines: stored.length }),
  };
}

export type ChannelState = { channel: SettlementChannel; owed: number; items: number; oldest: string | null; overdue: number; balance: number };

/** One row per channel for the Awaiting tab, the most urgent first. */
export async function channelStates(tenantId: string): Promise<ChannelState[]> {
  const out: ChannelState[] = [];
  for (const channel of await listChannels(tenantId)) {
    const items = await openItems(tenantId, channel);
    const [bal] = (await db().execute(sql`
      SELECT coalesce(sum(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END), 0)::text AS amount
        FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.voided_at IS NULL JOIN transactions t ON t.id = je.transaction_id AND t.voided_at IS NULL
       WHERE jl.tenant_id = ${tenantId}::uuid AND jl.voided_at IS NULL AND jl.account_id = ${channel.clearing.id}::uuid`)) as unknown as { amount: string }[];
    out.push({
      channel, items: items.length, oldest: items[0]?.date ?? null, overdue: items.filter((i) => i.overdue).length, balance: cents(bal?.amount),
      owed: items.reduce((t, i) => t + (i.kind === 'charge' || i.kind === 'cod' ? i.amount : -i.amount), 0),
    });
  }
  return out.sort((a, b) => b.overdue - a.overdue || Number(b.channel.active) - Number(a.channel.active) || b.owed - a.owed);
}

/** The accounting entry of a payout for its page: as posted, or for a draft what posting it will write. */
export async function payoutEntry(tenantId: string, payout: Payout): Promise<{ account: string; debit: number; credit: number }[]> {
  const transactionId = payout.transactionId;
  if (!transactionId) {
    const channel = (await listChannels(tenantId)).find((c) => c.id === payout.channelId);
    if (payout.status !== 'draft' || !channel) return [];
    const clearing = payout.charges + payout.cod - payout.refunds - payout.chargebacks;
    const line = (account: string, cents: number) => (cents ? [{ account, debit: Math.max(0, cents), credit: Math.max(0, -cents) }] : []);
    return [
      ...line(`${payout.bankCode} ${payout.bankName}`, payout.net), ...line(`${channel.fee.code} ${channel.fee.name}`, payout.feeNet),
      ...line('Input VAT', payout.feeVat), ...line(`${channel.clearing.code} ${channel.clearing.name}`, -clearing),
    ];
  }
  const rows = (await db().execute(sql`
    SELECT a.code || ' ' || a.name AS account, jl.side, jl.amount::text AS amount
      FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.voided_at IS NULL JOIN accounts a ON a.id = jl.account_id
     WHERE jl.tenant_id = ${tenantId}::uuid AND jl.voided_at IS NULL AND je.transaction_id = ${transactionId}::uuid
     ORDER BY jl.side DESC, a.code`)) as unknown as { account: string; side: string; amount: string }[];
  return rows.map((r) => ({ account: r.account, debit: r.side === 'debit' ? cents(r.amount) : 0, credit: r.side === 'credit' ? cents(r.amount) : 0 }));
}

/** A chargeback is a debit note on the clearing account: the customer owes again, and the gateway owes us less. */
export async function recordChargebackFor(ctx: { tenantId: string; userId: string }, input: { channelId: string; order: string; amount: number; date: string; reason: string; operationKey: string }): Promise<string> {
  const channel = await channelOf(ctx.tenantId, input.channelId);
  if (channel.kind !== 'gateway') throw new Error('Only a payment gateway takes a payment back.');
  const order = input.order.trim();
  if (!order) throw new Error('Enter the order or invoice number.');
  if (!DAY.test(input.date) || input.date > sriLankaToday()) throw new Error('Enter the day the payment was taken back.');
  // Only a sale this gateway was paid for can be charged back.
  const found = (await db().execute(sql`
    SELECT d.id, d.party_id, d.issue_date, d.total::text AS total, d.document_number AS number,
           (SELECT coalesce(sum(n.total), 0)::text FROM business_documents n WHERE n.tenant_id = d.tenant_id AND n.source_document_id = d.id AND n.document_type = 'customer_debit_note' AND n.voided_at IS NULL) AS taken
      FROM business_documents d LEFT JOIN commerce_orders o ON o.document_id = d.id AND o.tenant_id = d.tenant_id
     WHERE d.tenant_id = ${ctx.tenantId}::uuid AND d.voided_at IS NULL AND d.document_type IN ('sales_invoice', 'customer_invoice', 'pos_sale')
       AND (lower(d.document_number) = lower(${order}) OR lower(o.external_id) = lower(${order}))
       AND EXISTS (SELECT 1 FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.voided_at IS NULL
                    WHERE jl.tenant_id = d.tenant_id AND jl.voided_at IS NULL AND jl.account_id = ${channel.clearing.id}::uuid AND jl.side = 'debit'
                      AND (je.transaction_id = d.transaction_id OR je.transaction_id IN (SELECT sa.payment_transaction_id FROM settlement_allocations sa WHERE sa.tenant_id = d.tenant_id AND sa.invoice_transaction_id = d.transaction_id AND sa.voided_at IS NULL)))
     LIMIT 2`)) as unknown as { id: string; party_id: string | null; issue_date: string; total: string; number: string; taken: string }[];
  if (found.length > 1) throw new Error(`More than one order is numbered ${order}. Enter the invoice number.`);
  const sale = found[0];
  if (!sale?.party_id) throw new Error(`No order ${order} was paid through ${channel.name}.`);
  if (input.date < sale.issue_date) throw new Error(`${sale.number} is dated ${sale.issue_date}, after this day.`);
  const left = cents(sale.total) - cents(sale.taken);
  if (Math.round(input.amount * 100) > left) throw new Error(`The order comes to ${text(cents(sale.total))}, so at most ${text(left)} can be taken back.`);
  const made = await recordCustomerDebitNoteFor(ctx, {
    partyId: sale.party_id, date: input.date, amount: input.amount, incomeAccountCode: channel.clearing.code, clearing: true, sourceDocumentId: sale.id,
    reason: `Payment of ${sale.number} taken back by ${channel.name}${input.reason.trim() ? `: ${input.reason.trim()}` : ''}`, operationKey: childKey(input.operationKey, 'entry'),
  });
  return made.documentNumber;
}

const COD_METHODS = new Set(['cod', 'cash_on_delivery', 'cash on delivery', 'cashondelivery']);

/**
 * A delivered cash-on-delivery order: what the courier collected and the clearing account it waits in (EC-03). Null when the order is
 * not cash on delivery, is already paid, or its courier is not set up in Payouts.
 */
export async function courierCashOf(tenantId: string, orderId: string): Promise<{ documentId: string; amount: number; accountCode: string; courier: string } | null> {
  const [o] = (await db().execute(sql`
    SELECT d.id, d.balance_due::text AS due, lower(btrim(coalesce(o.snapshot_json->'payment'->>'method', ''))) AS method, o.fulfilment->'shipments'->-1->>'carrier' AS carrier
      FROM commerce_orders o JOIN business_documents d ON d.id = o.document_id AND d.tenant_id = o.tenant_id AND d.voided_at IS NULL
     WHERE o.tenant_id = ${tenantId}::uuid AND o.id = ${orderId}::uuid`)) as unknown as { id: string; due: string; method: string; carrier: string | null }[];
  if (!o || !COD_METHODS.has(o.method) || cents(o.due) <= 0) return null;
  const couriers = (await listChannels(tenantId)).filter((c) => c.active && c.kind === 'courier');
  const plain = (v: string | null) => (v ?? '').trim().toLowerCase();
  const courier = couriers.find((c) => plain(c.name) === plain(o.carrier));
  return courier ? { documentId: o.id, amount: cents(o.due) / 100, accountCode: courier.clearing.code, courier: courier.name } : null;
}

/** The clearing account a web order's refund is taken from: its payment gateway's, when that gateway is set up in Payouts (EC-04). */
export async function gatewayRefundAccount(tenantId: string, invoiceId: string): Promise<string | null> {
  const [row] = (await db().execute(sql`
    SELECT a.code FROM commerce_orders o
      JOIN accounts a ON a.tenant_id = o.tenant_id AND a.code = o.settlement_account_code
      JOIN settlement_channels c ON c.tenant_id = o.tenant_id AND c.clearing_account_id = a.id AND c.kind = 'gateway' AND c.is_active
     WHERE o.tenant_id = ${tenantId}::uuid AND o.document_id = ${invoiceId}::uuid LIMIT 1`)) as unknown as { code: string }[];
  return row?.code ?? null;
}
