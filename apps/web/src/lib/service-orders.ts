import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { centsToString, toCents } from '@bookone/accounting';
import { platformSql } from '@bookone/db';
import { decryptField, encryptField, partnerDataKeys } from '@bookone/partners/crypto';
import { payhereCheckoutHash, payhereCheckoutUrl, readPayhereNotice } from '@bookone/partners/payhere';
import { companyJobs, type JobChoice } from '@/lib/access-grants';
import { iso, isId, opt, text, toVersion, type Version } from '@/lib/marketplace';
import { MAX_PRIVATE_FILE_BYTES, PRIVATE_FILE_EXT, readPrivateFile, storePrivateFile } from '@/lib/private-files';
import { orderRef, tellCustomer, tellOrderEvents, tellProvider } from '@/lib/service-tell';
import { tellCompanySide } from '@/lib/support-links';

/**
 * Orders of the services marketplace (docs/PARTNER_PROGRAMME_DESIGN.md 12.3 to 12.7, 12.13; migration 120, guard G28). One module for
 * the three sides. The database decides every step: what a charge comes to, when an order counts as paid, what a refund gives back.
 * BookOne never receives money: the customer pays the provider's own gateway or bank account, shown here.
 */
const sqlp = () => platformSql();
type Tx = Parameters<Parameters<ReturnType<typeof platformSql>['begin']>[1]>[0];

export type OrderViewer =
  /** `manager` sees every order of the company; `buyer` may place, pay and accept (its owners, admins, and people who enter purchases). */
  | { kind: 'customer'; tenantId: string; userId: string; name: string; email: string; manager: boolean; buyer: boolean }
  | { kind: 'provider'; partnerId: string; userId: string; name: string; hubRole: string }
  | { kind: 'bookone'; userId: string; name: string };

export type Upload = { name: string; type: string; bytes: Buffer };

/** Money cells of a form: "1,250.5" to "1250.50". */
export function money(value: string, what: string): string {
  const s = value.replace(/,/g, '').trim();
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(s) || Number(s) <= 0) throw new Error(`Enter ${what}.`);
  return centsToString(toCents(s));
}
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

const seen = (v: OrderViewer) =>
  v.kind === 'bookone' ? sqlp()`true` : v.kind === 'provider' ? sqlp()`o.partner_id = ${v.partnerId}` : v.manager ? sqlp()`o.tenant_id = ${v.tenantId}` : sqlp()`o.tenant_id = ${v.tenantId} AND o.placed_by = ${v.userId}`;

const works = (v: OrderViewer) => v.kind === 'provider' && ['owner', 'admin', 'agent'].includes(v.hubRole);
const handlesMoney = (v: OrderViewer) => v.kind === 'provider' && ['owner', 'admin', 'finance'].includes(v.hubRole);

export type OrderRow = {
  id: string;
  number: string;
  title: string;
  company: string;
  provider: string;
  category: string;
  kind: string;
  status: string;
  placedAt: string;
  /** What is charged so far; null while a quote is awaited. */
  total: string | null;
  dispute: string | null;
  cancelAsked: boolean;
};

const SELECT = () => sqlp()`
  SELECT o.*, v.title, t.name AS company, coalesce(p.trading_name, p.legal_name) AS provider, k.name AS category_name, k.confidential, k.goods, k.show_ratings, k.notice,
         (SELECT sum(c.total)::text FROM service_charges c WHERE c.order_id = o.id AND c.status <> 'cancelled') AS total,
         (SELECT d.status FROM service_disputes d WHERE d.order_id = o.id AND d.status NOT IN ('decided', 'withdrawn')) AS dispute
    FROM service_orders o JOIN service_listing_versions v ON v.id = o.version_id JOIN tenants t ON t.id = o.tenant_id JOIN partner_orgs p ON p.id = o.partner_id
    JOIN service_categories k ON k.code = o.category`;

const toRow = (r: Record<string, unknown>): OrderRow => ({
  id: text(r.id),
  number: `S-${text(r.number)}`,
  title: text(r.title),
  company: text(r.company),
  provider: text(r.provider),
  category: text(r.category_name),
  kind: text(r.kind),
  status: text(r.status),
  placedAt: iso(r.placed_at)!,
  total: opt(r.total),
  dispute: opt(r.dispute),
  cancelAsked: r.cancel_asked_at != null,
});

export async function listOrders(v: OrderViewer, limit = 1000): Promise<OrderRow[]> {
  const rows = await sqlp()`${SELECT()} WHERE ${seen(v)} ORDER BY (o.status IN ('accepted', 'cancelled', 'refunded')), o.placed_at DESC LIMIT ${limit}`;
  return rows.map(toRow);
}

async function rowFor(id: string, v: OrderViewer): Promise<Record<string, unknown>> {
  const [r] = isId(id) ? await sqlp()`${SELECT()} WHERE o.id = ${id} AND ${seen(v)}` : [];
  if (!r) throw new Error('That order was not found.');
  return r;
}

export type Charge = {
  id: string;
  seq: number;
  kind: string;
  from: string | null;
  to: string | null;
  subtotal: string;
  vat: string;
  total: string;
  fee: string;
  feeWaived: string | null;
  paid: string;
  refunded: string;
  left: string;
  /** Paid above the price and not yet given back. */
  tooMuch: string | null;
  status: string;
  dueOn: string;
  invoiceNumber: string | null;
  billDraftId: string | null;
  payments: { id: string; method: string; amount: string; on: string; reference: string | null; proven: boolean; booked: boolean }[];
  refunds: { id: string; kind: string; amount: string; on: string; reference: string; reason: string | null; creditNumber: string | null }[];
};
export type Quote = {
  id: string;
  version: number;
  kind: string;
  lines: { description: string; amount: string }[];
  subtotal: string;
  vat: string;
  total: string;
  deliveryOn: string | null;
  validUntil: string;
  note: string | null;
  status: string;
  declineReason: string | null;
};
export type OrderMessage = { id: string; kind: string; side: string; author: string; body: string; at: string; files: { id: string; name: string }[] };
export type Dispute = {
  id: string;
  reason: string;
  detail: string;
  status: string;
  openedAt: string;
  replyDueAt: string;
  reply: string | null;
  customerAgrees: boolean;
  providerAgrees: boolean;
  outcome: string | null;
  outcomeNote: string | null;
};
export type OrderDetail = OrderRow & {
  tenantId: string;
  partnerId: string;
  version: Version;
  answers: { ask: string; answer: string }[];
  deliveryAddress: string | null;
  notice: string | null;
  goods: boolean;
  confidential: boolean;
  /** BookOne may read a confidential order only in a dispute, when both sides agreed. */
  messagesHidden: boolean;
  selfOrder: boolean;
  feeModel: string;
  rateBp: number;
  dueOn: string | null;
  deliveredAt: string | null;
  acceptsItselfOn: string | null;
  changesLeft: number;
  cancelReason: string | null;
  closeReason: string | null;
  endsOn: string | null;
  charges: Charge[];
  quotes: Quote[];
  messages: OrderMessage[];
  events: { what: string; side: string; actor: string | null; detail: string | null; at: string }[];
  disputes: Dispute[];
  canDispute: boolean;
  review: { rating: number; body: string; reply: string | null } | null;
  canReview: boolean;
  access: { status: string; job: string; endsAt: string } | null;
  jobs: JobChoice[];
  /** Where the customer pays; only shown to it, and only while something is due. */
  pay: { gateway: boolean; bank: { bankName: string; branch: string; accountName: string; accountNo: string } | null } | null;
  /** The customer's Document Inbox is on, so a bill can go there. */
  inbox: boolean;
  can: { buy: boolean; work: boolean; money: boolean };
};

const say = (value: string, encrypted: unknown, orderId: string) => (encrypted ? decryptField(value, 'service_message', orderId, partnerDataKeys().services) : value);

export async function orderDetail(id: string, v: OrderViewer): Promise<OrderDetail | null> {
  const r = await rowFor(id, v).catch(() => null);
  if (!r) return null;
  const partnerId = text(r.partner_id);
  const [[ver], charges, payments, refunds, quotes, disputes, [review], [set], events, [access], accounts] = await Promise.all([
    sqlp()`SELECT * FROM service_listing_versions WHERE id = ${text(r.version_id)}`,
    sqlp()`SELECT c.*, c.due_on::text AS due, c.covers_from::text AS cf, c.covers_to::text AS ct, d.document_number FROM service_charges c LEFT JOIN business_documents d ON d.id = c.invoice_document_id WHERE c.order_id = ${id} ORDER BY c.seq`,
    sqlp()`SELECT p.*, p.paid_on::text AS on FROM service_payments p JOIN service_charges c ON c.id = p.charge_id WHERE c.order_id = ${id} ORDER BY p.created_at`,
    sqlp()`SELECT f.*, f.refunded_on::text AS on, d.document_number FROM service_refunds f JOIN service_charges c ON c.id = f.charge_id LEFT JOIN business_documents d ON d.id = f.credit_document_id WHERE c.order_id = ${id} ORDER BY f.created_at`,
    sqlp()`SELECT *, delivery_on::text AS don, valid_until::text AS vu FROM service_quotes WHERE order_id = ${id} ORDER BY version DESC`,
    sqlp()`SELECT * FROM service_disputes WHERE order_id = ${id} ORDER BY opened_at DESC`,
    sqlp()`SELECT rating, body, reply FROM service_reviews WHERE order_id = ${id} AND status = 'shown'`,
    sqlp()`SELECT * FROM marketplace_settings WHERE id = 1`,
    sqlp()`SELECT * FROM service_order_events WHERE order_id = ${id} ORDER BY id`,
    sqlp()`SELECT g.status, g.ends_at, j.name AS job, (g.status = 'active' AND now() < g.ends_at) AS live FROM access_grants g JOIN tenant_roles j ON j.id = g.role_id WHERE g.purpose = 'order' AND g.purpose_id = ${id} ORDER BY g.created_at DESC LIMIT 1`,
    sqlp()`SELECT id, 'gateway' AS what, NULL::text AS bank_name, NULL::text AS branch, NULL::text AS account_name, NULL::text AS no FROM partner_gateway_accounts WHERE partner_id = ${partnerId} AND status = 'verified'
           UNION ALL SELECT id, 'bank', bank_name, branch, account_name, account_no_enc FROM partner_payout_accounts WHERE partner_id = ${partnerId} AND status = 'verified'`,
  ]);
  const version = toVersion(ver!);
  const live = disputes.find((d) => !['decided', 'withdrawn'].includes(text(d.status)));
  const agreed = live ? live.customer_agrees_at != null && live.provider_agrees_at != null : false;
  const messagesHidden = v.kind === 'bookone' && Boolean(r.confidential) && !agreed;
  const [messages, files] = messagesHidden
    ? [[], []]
    : await Promise.all([sqlp()`SELECT * FROM service_messages WHERE order_id = ${id} ORDER BY created_at, id`, sqlp()`SELECT id, message_id, file_name FROM service_files WHERE order_id = ${id} ORDER BY created_at`]);
  const status = text(r.status);
  const s = set as Record<string, unknown>;
  const at = (x: unknown) => new Date(x as string | Date).getTime();
  const since = at(r.accepted_at ?? r.delivered_at ?? new Date());
  const buyer = v.kind === 'customer' && v.buyer;
  const rows = charges.map((c): Charge => {
    const cents = (x: unknown) => toCents(text(x));
    const mine = refunds.filter((f) => f.charge_id === c.id);
    const over = cents(c.paid) - cents(c.total) - mine.filter((f) => f.kind === 'overpaid').reduce((n, f) => n + cents(f.amount), 0n);
    const left = cents(c.total) - cents(c.paid);
    return {
      id: text(c.id),
      seq: Number(c.seq),
      kind: text(c.kind),
      from: opt(c.cf),
      to: opt(c.ct),
      subtotal: text(c.subtotal),
      vat: text(c.vat),
      total: text(c.total),
      fee: text(c.fee),
      feeWaived: opt(c.fee_waive_reason),
      paid: text(c.paid),
      refunded: text(c.refunded),
      left: centsToString(c.status === 'due' && left > 0n ? left : 0n),
      tooMuch: over > 0n ? centsToString(over) : null,
      status: text(c.status),
      dueOn: text(c.due),
      invoiceNumber: opt(c.document_number),
      billDraftId: opt(c.bill_draft_id),
      payments: payments
        .filter((p) => p.charge_id === c.id)
        .map((p) => ({ id: text(p.id), method: text(p.method), amount: text(p.amount), on: text(p.on), reference: opt(p.gateway_payment_id ?? p.bank_reference), proven: Boolean(p.verified_by_gateway), booked: p.receipt_transaction_id != null })),
      refunds: mine.map((f) => ({ id: text(f.id), kind: text(f.kind), amount: text(f.amount), on: text(f.on), reference: text(f.reference), reason: opt(f.reason), creditNumber: opt(f.document_number) })),
    };
  });
  const bank = accounts.find((a) => a.what === 'bank');
  const somethingDue = rows.some((c) => c.status === 'due') && !['requested', 'quoted', 'cancelled', 'refunded'].includes(status);
  return {
    ...toRow(r),
    tenantId: text(r.tenant_id),
    partnerId,
    version,
    answers: (r.answers ?? []) as { ask: string; answer: string }[],
    deliveryAddress: opt(r.delivery_address),
    notice: opt(r.notice),
    goods: Boolean(r.goods),
    confidential: Boolean(r.confidential),
    messagesHidden,
    selfOrder: Boolean(r.self_order),
    feeModel: text(r.fee_model),
    rateBp: Number(r.rate_bp),
    dueOn: opt(r.due_on instanceof Date ? r.due_on.toISOString().slice(0, 10) : r.due_on),
    deliveredAt: iso(r.delivered_at),
    acceptsItselfOn: status === 'delivered' && !live ? new Date(at(r.delivered_at) + Number(s.accept_after_days) * 86_400_000).toISOString() : null,
    changesLeft: Math.max(0, version.revisions - Number(r.changes_used)),
    cancelReason: opt(r.cancel_reason),
    closeReason: opt(r.close_reason),
    endsOn: opt(r.ends_on instanceof Date ? r.ends_on.toISOString().slice(0, 10) : r.ends_on),
    charges: rows,
    quotes: quotes.map((q) => ({
      id: text(q.id),
      version: Number(q.version),
      kind: text(q.kind),
      lines: q.lines as { description: string; amount: string }[],
      subtotal: text(q.subtotal),
      vat: text(q.vat),
      total: text(q.total),
      deliveryOn: opt(q.don),
      validUntil: text(q.vu),
      note: opt(q.note),
      status: text(q.status),
      declineReason: opt(q.decline_reason),
    })),
    messages: messages.map((m) => ({
      id: text(m.id),
      kind: text(m.kind),
      side: text(m.side),
      author: text(m.author_name),
      body: say(text(m.body), m.encrypted, id),
      at: iso(m.created_at)!,
      files: files.filter((f) => f.message_id === m.id).map((f) => ({ id: text(f.id), name: text(f.file_name) })),
    })),
    events: events.map((e) => ({ what: text(e.what), side: text(e.side), actor: opt(e.actor_name), detail: opt(e.detail), at: iso(e.created_at)! })),
    disputes: disputes.map((d) => ({
      id: text(d.id),
      reason: text(d.reason),
      detail: text(d.detail),
      status: text(d.status),
      openedAt: iso(d.opened_at)!,
      replyDueAt: iso(d.reply_due_at)!,
      reply: opt(d.provider_reply),
      customerAgrees: d.customer_agrees_at != null,
      providerAgrees: d.provider_agrees_at != null,
      outcome: opt(d.outcome),
      outcomeNote: opt(d.outcome_note),
    })),
    canDispute: buyer && !live && ['paid', 'in_progress', 'delivered', 'accepted'].includes(status) && Date.now() - since < Number(s.dispute_days) * 86_400_000,
    review: review ? { rating: Number(review.rating), body: text(review.body), reply: opt(review.reply) } : null,
    canReview: v.kind === 'customer' && status === 'accepted' && !review && !r.self_order && Boolean(r.show_ratings),
    access: access ? { status: access.live ? 'active' : text(access.status) === 'requested' ? 'requested' : 'ended', job: text(access.job), endsAt: iso(access.ends_at)! } : null,
    jobs: works(v) && version.accessJob ? await companyJobs(text(r.tenant_id)) : [],
    pay:
      buyer && somethingDue
        ? {
            gateway: accounts.some((a) => a.what === 'gateway'),
            bank: bank ? { bankName: text(bank.bank_name), branch: text(bank.branch), accountName: text(bank.account_name), accountNo: decryptField(text(bank.no), 'account_no', partnerId, partnerDataKeys().encryption) } : null,
          }
        : null,
    inbox: buyer && (await sqlp()`SELECT 1 FROM agent_bridge_settings WHERE tenant_id = ${text(r.tenant_id)} AND enabled = '1'`).length > 0,
    can: { buy: buyer, work: works(v), money: handlesMoney(v) },
  };
}

// ---------- Writing ----------

/** One write by a side: the database names it in the events it writes; people are told after. */
async function act<T>(v: OrderViewer, orderId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const out = await sqlp().begin(async (tx) => {
    await tx`SELECT set_config('app.service_actor', ${`${v.kind}|${v.name.slice(0, 180)}`}, true)`;
    return fn(tx);
  });
  if (orderId) await tellOrderEvents(orderId);
  return out as T;
}

function must(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
}
const BUYER = 'Only an owner or admin, or someone who enters purchases, does this.';
const WORKER = 'Only the provider’s owners, admins and agents do this.';
const CASHIER = 'Only the provider’s owners, admins and finance people do this.';

function checkFiles(files: Upload[]): void {
  must(files.length <= 5, 'Add at most 5 files at a time.');
  for (const f of files) {
    must(Boolean(PRIVATE_FILE_EXT[f.type]), `${f.name}: add a PDF, JPG, PNG or WebP file.`);
    must(f.bytes.length > 0 && f.bytes.length <= MAX_PRIVATE_FILE_BYTES, `${f.name}: the file must be smaller than 12 MB.`);
  }
}

async function write(tx: Tx, r: Record<string, unknown>, v: OrderViewer, kind: string, body: string, files: Upload[] = []): Promise<void> {
  const orderId = text(r.id);
  const secret = Boolean(r.confidential);
  const key = partnerDataKeys().services;
  const words = body.trim().slice(0, 8000);
  const messageId = randomUUID();
  await tx`
    INSERT INTO service_messages (id, order_id, kind, side, author_id, author_name, body, encrypted)
    VALUES (${messageId}, ${orderId}, ${kind}, ${v.kind}, ${v.userId}, ${v.name.slice(0, 200)}, ${secret ? encryptField(words, 'service_message', orderId, key) : words}, ${secret})`;
  for (const f of files) {
    const id = randomUUID();
    const storageKey = `services/${orderId}/${id}.${PRIVATE_FILE_EXT[f.type]}`;
    await tx`
      INSERT INTO service_files (id, message_id, order_id, storage_key, file_name, content_type, size_bytes, encrypted)
      VALUES (${id}, ${messageId}, ${orderId}, ${storageKey}, ${f.name.slice(0, 200) || 'file'}, ${f.type}, ${f.bytes.length}, ${secret})`;
    await storePrivateFile(storageKey, secret ? Buffer.from(encryptField(f.bytes.toString('base64'), 'service_message', orderId, key)) : f.bytes, secret ? 'application/octet-stream' : f.type);
  }
}

export async function readServiceFile(fileId: string, v: OrderViewer): Promise<{ bytes: Buffer; contentType: string; fileName: string } | null> {
  const [f] = isId(fileId) ? await sqlp()`SELECT * FROM service_files WHERE id = ${fileId}` : [];
  if (!f) return null;
  const orderId = text(f.order_id);
  const r = await rowFor(orderId, v).catch(() => null);
  if (!r) return null;
  if (v.kind === 'bookone' && r.confidential) {
    const [ok] = await sqlp()`SELECT 1 FROM service_disputes WHERE order_id = ${orderId} AND status NOT IN ('decided', 'withdrawn') AND customer_agrees_at IS NOT NULL AND provider_agrees_at IS NOT NULL`;
    if (!ok) return null;
  }
  const stored = await readPrivateFile(text(f.storage_key));
  if (!stored) return null;
  const bytes = f.encrypted ? Buffer.from(decryptField(stored.toString('utf8'), 'service_message', orderId, partnerDataKeys().services), 'base64') : stored;
  return { bytes, contentType: text(f.content_type), fileName: text(f.file_name) };
}

export async function placeOrder(v: OrderViewer, i: { listingId: string; versionId: string; termsId: string; answers: string[]; deliveryAddress: string }): Promise<string> {
  if (v.kind !== 'customer' || !v.buyer) throw new Error(BUYER);
  const [l] = isId(i.listingId) && isId(i.versionId) ? await sqlp()`
    SELECT s.category, s.partner_id, o.own_tenant_id, v.questions, k.goods FROM service_listings s JOIN partner_orgs o ON o.id = s.partner_id JOIN service_listing_versions v ON v.id = ${i.versionId} AND v.listing_id = s.id
      JOIN service_categories k ON k.code = s.category WHERE s.id = ${i.listingId}` : [];
  if (!l) throw new Error('This service cannot be ordered now.');
  must(isId(i.termsId), 'Read and accept the marketplace terms first.');
  const questions = l.questions as { ask: string; required: boolean }[];
  const answers = questions.map((q, n) => ({ ask: q.ask, answer: (i.answers[n] ?? '').trim().slice(0, 2000) }));
  const open = questions.findIndex((q, n) => q.required && !answers[n]!.answer);
  must(open < 0, `Answer the question: ${questions[open]?.ask ?? ''}`);
  must(!l.goods || i.deliveryAddress.trim().length > 5, 'Enter the delivery address.');
  const id = randomUUID();
  // The provider, its company, the category, the kind and the fee are filled in by the database from the listing.
  await act(v, id, (tx) => tx`
    INSERT INTO service_orders (id, tenant_id, partner_id, provider_tenant_id, listing_id, version_id, category, kind, status, answers, delivery_address, customer_terms_id, fee_terms_id, fee_model, rate_bp, placed_by)
    SELECT ${id}, ${v.tenantId}, ${text(l.partner_id)}, ${text(l.own_tenant_id)}, ${i.listingId}, ${i.versionId}, ${text(l.category)}, 'fixed', 'requested', ${JSON.stringify(answers)}::text::jsonb,
           ${i.deliveryAddress.trim().slice(0, 500) || null}, ${i.termsId}, (public.service_terms_now(${text(l.category)})).id, 'percent', 0, ${v.userId}`);
  return id;
}

export async function sendQuote(id: string, v: OrderViewer, i: { kind: 'main' | 'extra'; lines: { description: string; amount: string }[]; deliveryOn: string; validUntil: string; note: string }): Promise<void> {
  must(works(v), WORKER);
  await rowFor(id, v);
  const lines = i.lines.filter((l) => l.description.trim() || l.amount.trim()).map((l) => ({ description: l.description.trim().slice(0, 300), amount: money(l.amount, 'an amount on every line') }));
  must(lines.length > 0, 'Add at least one line.');
  must(lines.every((l) => l.description), 'Describe every line.');
  must(isDay(i.validUntil), 'Choose until when the quote is valid.');
  const subtotal = centsToString(lines.reduce((n, l) => n + toCents(l.amount), 0n));
  await act(v, id, (tx) => tx`
    INSERT INTO service_quotes (order_id, version, kind, lines, subtotal, delivery_on, valid_until, note, created_by)
    SELECT ${id}, coalesce(max(version), 0) + 1, ${i.kind}, ${JSON.stringify(lines)}::text::jsonb, ${subtotal}::numeric, ${isDay(i.deliveryOn) ? i.deliveryOn : null}::date, ${i.validUntil}::date, ${i.note.trim().slice(0, 2000) || null}, ${v.userId}
      FROM service_quotes WHERE order_id = ${id}`);
}

export async function answerQuote(id: string, v: OrderViewer, quoteId: string, accept: boolean, reason: string): Promise<void> {
  if (v.kind !== 'customer' || !v.buyer) throw new Error(BUYER);
  await rowFor(id, v);
  const rows = await act(v, id, (tx) => tx`
    UPDATE service_quotes SET status = ${accept ? 'accepted' : 'declined'}, decided_by = ${v.userId}, decline_reason = ${accept ? null : reason.trim().slice(0, 500) || null}
     WHERE id = ${quoteId} AND order_id = ${id} AND status = 'sent' RETURNING id`);
  must(rows.length > 0, 'This quote is not open any more.');
}

/** What the browser posts to the provider's PayHere page for a charge: the amount that is left, signed with the provider's secret. */
export async function gatewayCheckout(
  id: string,
  v: OrderViewer,
  chargeId: string,
  i: { firstName: string; lastName: string; phone: string; address: string; city: string; origin: string },
): Promise<{ url: string; fields: Record<string, string> }> {
  if (v.kind !== 'customer' || !v.buyer) throw new Error(BUYER);
  const r = await rowFor(id, v);
  const [g] = await sqlp()`SELECT * FROM partner_gateway_accounts WHERE partner_id = ${text(r.partner_id)} AND status = 'verified'`;
  if (!g) throw new Error('This provider does not take card payments now. Pay by bank transfer.');
  const [c] = await sqlp()`SELECT (total - paid)::text AS left_, status FROM service_charges WHERE id = ${chargeId} AND order_id = ${id}`;
  must(c?.status === 'due' && !['cancelled', 'refunded'].includes(text(r.status)), 'Nothing is left to pay here.');
  for (const [k, what] of [['firstName', 'your first name'], ['lastName', 'your last name'], ['phone', 'a phone number'], ['address', 'an address'], ['city', 'a city']] as const) must(i[k].trim().length > 1, `Enter ${what}: the card payment page needs it.`);
  const amount = centsToString(toCents(text(c!.left_)));
  const merchantId = text(g.merchant_id);
  const secret = decryptField(text(g.secret_enc), 'gateway_secret', text(r.partner_id), partnerDataKeys().encryption);
  const back = `${i.origin}/services/orders/${id}`;
  return {
    url: payhereCheckoutUrl(Boolean(g.sandbox)),
    fields: {
      merchant_id: merchantId,
      return_url: `${back}?paid=1`,
      cancel_url: back,
      notify_url: `${i.origin}/api/services/payhere/notify`,
      order_id: chargeId,
      items: `S-${text(r.number)} ${text(r.title)}`.slice(0, 200),
      currency: 'LKR',
      amount,
      first_name: i.firstName.trim().slice(0, 60),
      last_name: i.lastName.trim().slice(0, 60),
      email: v.email,
      phone: i.phone.trim().slice(0, 30),
      address: i.address.trim().slice(0, 200),
      city: i.city.trim().slice(0, 60),
      country: 'Sri Lanka',
      hash: payhereCheckoutHash({ merchantId, orderId: chargeId, amount, currency: 'LKR', secret }),
    },
  };
}

/**
 * PayHere's notice (design 12.5, M1): only one signed with the provider's own secret counts, for the charge it names. The same
 * notice twice is one payment; a late one proves a payment the provider confirmed itself. Returns the order when it was used.
 */
export async function receiveGatewayNotice(form: Record<string, string>): Promise<{ orderId: string; chargeId: string } | null> {
  const chargeId = text(form.order_id);
  const [c] = isId(chargeId) ? await sqlp()`SELECT c.id, c.order_id, o.partner_id FROM service_charges c JOIN service_orders o ON o.id = c.order_id WHERE c.id = ${chargeId}` : [];
  if (!c) return null;
  const accounts = await sqlp()`SELECT * FROM partner_gateway_accounts WHERE partner_id = ${text(c.partner_id)} AND merchant_id = ${text(form.merchant_id)} AND status IN ('verified', 'closed') ORDER BY (status = 'verified') DESC, created_at DESC`;
  for (const g of accounts) {
    const notice = readPayhereNotice(form, decryptField(text(g.secret_enc), 'gateway_secret', text(c.partner_id), partnerDataKeys().encryption));
    if (!notice || notice.currency !== 'LKR') continue;
    const orderId = text(c.order_id);
    const hash = createHash('sha256').update(JSON.stringify(Object.entries(form).sort())).digest('hex');
    if (notice.status === 'paid') {
      await sqlp()`
        INSERT INTO service_payments (charge_id, method, amount, gateway_account_id, gateway_payment_id, paid_on, verified_by_gateway, notice_hash, notice_at)
        VALUES (${chargeId}, 'gateway', ${notice.amount}::numeric, ${text(g.id)}, ${notice.paymentId.slice(0, 120)}, public.colombo_today(), true, ${hash}, now())
        ON CONFLICT (gateway_account_id, gateway_payment_id) WHERE gateway_payment_id IS NOT NULL DO UPDATE
          SET verified_by_gateway = true, notice_hash = excluded.notice_hash, notice_at = excluded.notice_at
        WHERE service_payments.notice_hash IS NULL AND service_payments.amount = excluded.amount AND service_payments.charge_id = excluded.charge_id`;
    } else if (notice.status === 'charged_back') {
      await sqlp()`SELECT public.service_event(${orderId}::uuid, 'charge_back', ${`LKR ${notice.amount}, payment ${notice.paymentId}. Contact your bank, then record a refund if the money is gone.`}, ${`charge_back:${notice.paymentId}`}, ${chargeId}::uuid)`;
    }
    await tellOrderEvents(orderId);
    return notice.status === 'paid' ? { orderId, chargeId } : null;
  }
  return null;
}

/** The provider's money person says what arrived (design 12.5, M2), or records a card payment whose notice never came. */
export async function confirmPayment(id: string, v: OrderViewer, i: { chargeId: string; method: string; amount: string; paidOn: string; reference: string }): Promise<void> {
  if (v.kind !== 'provider' || !handlesMoney(v)) throw new Error(CASHIER);
  await rowFor(id, v);
  must(isDay(i.paidOn), 'Choose the day the money arrived.');
  must(i.reference.trim().length > 1, 'Enter the reference on your statement.');
  const amount = money(i.amount, 'the amount that arrived');
  const [c] = await sqlp()`SELECT 1 FROM service_charges WHERE id = ${i.chargeId} AND order_id = ${id}`;
  must(Boolean(c), 'Choose what was paid.');
  const table = i.method === 'gateway' ? 'partner_gateway_accounts' : 'partner_payout_accounts';
  const [account] = await sqlp()`SELECT id FROM ${sqlp()(table)} WHERE partner_id = ${v.partnerId} AND status = 'verified'`;
  if (!account) throw new Error(i.method === 'gateway' ? 'You have no verified payment gateway.' : 'You have no verified bank account (Profile → Bank account).');
  await act(v, id, (tx) =>
    i.method === 'gateway'
      ? tx`INSERT INTO service_payments (charge_id, method, amount, gateway_account_id, gateway_payment_id, paid_on, confirmed_by) VALUES (${i.chargeId}, 'gateway', ${amount}::numeric, ${text(account.id)}, ${i.reference.trim().slice(0, 120)}, ${i.paidOn}::date, ${v.userId})`
      : tx`INSERT INTO service_payments (charge_id, method, amount, payout_account_id, bank_reference, paid_on, confirmed_by) VALUES (${i.chargeId}, 'bank_transfer', ${amount}::numeric, ${text(account.id)}, ${i.reference.trim().slice(0, 120)}, ${i.paidOn}::date, ${v.userId})`,
  );
}

export async function recordRefund(id: string, v: OrderViewer, i: { chargeId: string; kind: string; method: string; amount: string; refundedOn: string; reference: string; reason: string }): Promise<void> {
  if (v.kind !== 'provider' || !handlesMoney(v)) throw new Error(CASHIER);
  await rowFor(id, v);
  must(isDay(i.refundedOn), 'Choose the day you paid it back.');
  must(i.reference.trim().length > 1, 'Enter the reference of the refund.');
  const [c] = await sqlp()`SELECT 1 FROM service_charges WHERE id = ${i.chargeId} AND order_id = ${id}`;
  must(Boolean(c), 'Choose what you refund.');
  await act(v, id, (tx) => tx`
    INSERT INTO service_refunds (charge_id, kind, amount, method, reference, refunded_on, reason, confirmed_by)
    VALUES (${i.chargeId}, ${i.kind === 'overpaid' ? 'overpaid' : 'refund'}, ${money(i.amount, 'the amount you paid back')}::numeric, ${i.method === 'gateway' ? 'gateway' : 'bank_transfer'}, ${i.reference.trim().slice(0, 120)}, ${i.refundedOn}::date,
            ${i.reason.trim().slice(0, 500) || null}, ${v.userId})`);
}

export async function startWork(id: string, v: OrderViewer): Promise<void> {
  must(works(v), WORKER);
  const r = await rowFor(id, v);
  const [need] = await sqlp()`
    SELECT 1 FROM service_listing_versions x WHERE x.id = ${text(r.version_id)} AND x.access_job IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM access_grants g WHERE g.purpose = 'order' AND g.purpose_id = ${id} AND g.status = 'active' AND g.ends_at > now())`;
  must(!need, 'This service works in the customer’s books. Ask for access first, and start when the customer approves it.');
  await act(v, id, (tx) => tx`UPDATE service_orders SET status = 'in_progress' WHERE id = ${id}`);
}

export async function deliver(id: string, v: OrderViewer, body: string, files: Upload[]): Promise<void> {
  must(works(v), WORKER);
  const r = await rowFor(id, v);
  must(text(r.kind) !== 'subscription', 'A monthly service goes on until it is stopped.');
  must(body.trim().length > 2, 'Say what you deliver.');
  checkFiles(files);
  await act(v, id, async (tx) => {
    await tx`UPDATE service_orders SET status = 'delivered' WHERE id = ${id}`;
    await write(tx, r, v, 'delivery', body, files);
  });
}

export async function acceptDelivery(id: string, v: OrderViewer): Promise<void> {
  if (v.kind !== 'customer' || !v.buyer) throw new Error(BUYER);
  await rowFor(id, v);
  await act(v, id, (tx) => tx`UPDATE service_orders SET status = 'accepted', accepted_by = ${v.userId} WHERE id = ${id}`);
}

export async function askChanges(id: string, v: OrderViewer, body: string): Promise<void> {
  if (v.kind !== 'customer' || !v.buyer) throw new Error(BUYER);
  const r = await rowFor(id, v);
  must(body.trim().length > 4, 'Say what to change.');
  await act(v, id, async (tx) => {
    await tx`UPDATE service_orders SET status = 'in_progress', changes_used = changes_used + 1 WHERE id = ${id}`;
    await write(tx, r, v, 'changes', body);
  });
  await tellProvider(text(r.partner_id), 'work', `Changes asked: S-${text(r.number)} ${text(r.title)}`, r.confidential ? 'Open the order to read them.' : body, `service_changes:${id}:${Date.now()}`, `/hub/services/orders/${id}`);
}

/** Before anything is paid either side cancels. Once paid, the customer asks and the provider refunds, which closes the order. */
export async function cancelOrder(id: string, v: OrderViewer, reason: string): Promise<'cancelled' | 'asked'> {
  must(v.kind === 'provider' ? works(v) : v.kind === 'customer' && v.buyer, v.kind === 'provider' ? WORKER : BUYER);
  const r = await rowFor(id, v);
  must(reason.trim().length > 2, 'Say why.');
  const why = reason.trim().slice(0, 500);
  if (['requested', 'quoted', 'awaiting_payment'].includes(text(r.status))) {
    await act(v, id, (tx) => tx`UPDATE service_orders SET status = 'cancelled', close_reason = ${why} WHERE id = ${id}`);
    return 'cancelled';
  }
  must(v.kind === 'customer', 'This order is paid. Record the refund, and the order closes itself.');
  must(['paid', 'in_progress', 'delivered'].includes(text(r.status)) && r.cancel_asked_at == null, 'This order cannot be cancelled now.');
  await act(v, id, async (tx) => {
    await tx`UPDATE service_orders SET cancel_asked_at = now(), cancel_reason = ${why} WHERE id = ${id}`;
    await tx`SELECT public.service_event(${id}::uuid, 'cancel_asked', ${why})`;
  });
  return 'asked';
}

/** A monthly service stops after the months that are paid. */
export async function stopService(id: string, v: OrderViewer): Promise<string> {
  must(v.kind === 'provider' ? works(v) : v.kind === 'customer' && v.buyer, v.kind === 'provider' ? WORKER : BUYER);
  const r = await rowFor(id, v);
  must(text(r.kind) === 'subscription' && ['paid', 'in_progress'].includes(text(r.status)), 'This service is not running.');
  const [d] = await act(v, id, (tx) => tx`
    UPDATE service_orders SET ends_on = greatest(public.colombo_today(), (SELECT max(covers_to) FROM service_charges WHERE order_id = ${id} AND status = 'paid')) WHERE id = ${id} RETURNING ends_on::text AS d`);
  const o = await orderRef(id);
  const title = `Stops after ${text(d!.d)}: ${o.number} ${o.title}`;
  if (v.kind === 'customer') await tellProvider(o.partnerId, 'work', title, o.company, `service_stop:${id}`, `/hub/services/orders/${id}`);
  else await tellCustomer(o, title, `${o.provider} stops this monthly service.`, `service_stop:${id}`);
  return text(d!.d);
}

export async function sendMessage(id: string, v: OrderViewer, body: string, files: Upload[], slip = false): Promise<void> {
  const r = await rowFor(id, v);
  must(v.kind !== 'bookone' || r.dispute != null, 'BookOne writes on an order only in a dispute.');
  must(body.trim().length > 0 || (slip && files.length > 0), 'Write a message.');
  must(!slip || files.length > 0, 'Add the bank slip.');
  checkFiles(files);
  await act(v, id, (tx) => write(tx, r, v, slip ? 'slip' : 'message', body.trim() || 'Bank slip', files));
  const o = await orderRef(id);
  const title = `${slip ? 'Bank slip' : 'New message'}: ${o.number} ${o.title}`;
  const words = r.confidential ? 'Open the order to read it.' : body.trim().slice(0, 600) || 'Check your bank and confirm the payment.';
  if (v.kind !== 'provider') await tellProvider(o.partnerId, slip ? 'money' : 'work', title, words, `service_message:${id}:${Date.now()}`, `/hub/services/orders/${id}`);
  if (v.kind !== 'customer') await tellCustomer(o, title, words, `service_message:${id}:${Date.now()}:c`);
}

/** Asks for access to the books, for the job the listing named (guard G27, purpose "order"); it ends after acceptance. */
export async function requestOrderAccess(id: string, v: OrderViewer, i: { roleId: string; days: number; note: string }): Promise<void> {
  if (v.kind !== 'provider' || !works(v)) throw new Error(WORKER);
  const r = await rowFor(id, v);
  const tenantId = text(r.tenant_id);
  const job = (await companyJobs(tenantId)).find((j) => j.id === i.roleId);
  if (!job) throw new Error('Choose one of the company’s jobs.');
  must(i.note.trim().length > 2, 'Say what you need the access for.');
  const [open] = await sqlp()`SELECT 1 FROM access_grants WHERE purpose = 'order' AND purpose_id = ${id} AND status IN ('requested', 'active') AND ends_at > now()`;
  must(!open, 'You already asked for access for this order.');
  await sqlp()`
    INSERT INTO access_grants (tenant_id, partner_id, purpose, purpose_id, role_id, write_access, sensitive, note, ends_at, status, requested_by_kind, requested_by)
    VALUES (${tenantId}, ${v.partnerId}, 'order', ${id}, ${i.roleId}, ${job.write}, ${job.sensitive}, ${i.note.trim().slice(0, 500)}, now() + make_interval(days => ${i.days}), 'requested', 'partner', ${v.userId})`;
  await tellCompanySide(tenantId, `${text(r.provider)} asks for access to your books`, `For order S-${text(r.number)} ${text(r.title)}, as ${job.name}: ${i.note.trim()}\n\nApprove or decline in Company → Access.`, `service_access:${id}:${Date.now()}`);
}

export async function reviewOrder(id: string, v: OrderViewer, rating: number, body: string, again: boolean | null): Promise<void> {
  if (v.kind !== 'customer') throw new Error('The company that ordered writes the review.');
  const r = await rowFor(id, v);
  must(Number.isInteger(rating) && rating >= 1 && rating <= 5, 'Choose 1 to 5 stars.');
  await sqlp()`INSERT INTO service_reviews (order_id, tenant_id, partner_id, rating, body, again, created_by) VALUES (${id}, ${v.tenantId}, ${text(r.partner_id)}, ${rating}, ${body.trim().slice(0, 2000)}, ${again}, ${v.userId})`;
  await tellProvider(text(r.partner_id), 'work', `New review: ${rating} of 5`, `${text(r.title)}\n\nYou can reply once (Services → Reviews).`, `service_review:${id}`, '/hub/services#reviews');
}

// ---------- Disputes ----------

export async function openDispute(id: string, v: OrderViewer, i: { reason: string; detail: string; agree: boolean }): Promise<void> {
  if (v.kind !== 'customer' || !v.buyer) throw new Error(BUYER);
  await rowFor(id, v);
  must(i.detail.trim().length > 19, 'Describe what is wrong, in at least a sentence.');
  await act(v, id, (tx) => tx`
    INSERT INTO service_disputes (order_id, reason, detail, opened_by, customer_agrees_at) VALUES (${id}, ${i.reason}, ${i.detail.trim().slice(0, 4000)}, ${v.userId}, ${i.agree ? new Date().toISOString() : null})`);
}

export async function replyDispute(id: string, v: OrderViewer, reply: string, agree: boolean): Promise<void> {
  must(works(v), WORKER);
  await rowFor(id, v);
  must(reply.trim().length > 9, 'Answer the customer’s complaint.');
  const rows = await act(v, id, (tx) => tx`
    UPDATE service_disputes SET provider_reply = ${reply.trim().slice(0, 4000)}, replied_by = ${v.userId}, status = CASE WHEN status = 'open' THEN 'replied' ELSE status END, provider_agrees_at = ${agree ? new Date().toISOString() : null}
     WHERE order_id = ${id} AND status IN ('open', 'in_mediation') AND provider_reply IS NULL RETURNING id`);
  must(rows.length > 0, 'This dispute does not wait for your answer.');
}

export async function withdrawDispute(id: string, v: OrderViewer): Promise<void> {
  if (v.kind !== 'customer' || !v.buyer) throw new Error(BUYER);
  await rowFor(id, v);
  const rows = await act(v, id, (tx) => tx`UPDATE service_disputes SET status = 'withdrawn' WHERE order_id = ${id} AND status NOT IN ('decided', 'withdrawn') RETURNING id`);
  must(rows.length > 0, 'There is no open dispute.');
}

/** An operator takes the dispute on, or decides it. BookOne holds no money: the outcome is what the provider has to do. */
export async function mediate(id: string, v: OrderViewer, i: { outcome: string; note: string } | null): Promise<void> {
  if (v.kind !== 'bookone') throw new Error('This is for BookOne operators.');
  await rowFor(id, v);
  if (i) must(i.note.trim().length > 9, 'Explain the decision to both sides.');
  const rows = await act(v, id, (tx) =>
    i
      ? tx`UPDATE service_disputes SET status = 'decided', outcome = ${i.outcome}, outcome_note = ${i.note.trim().slice(0, 2000)}, decided_by = ${v.userId} WHERE order_id = ${id} AND status = 'in_mediation' RETURNING id`
      : tx`UPDATE service_disputes SET status = 'in_mediation' WHERE order_id = ${id} AND status IN ('open', 'replied') RETURNING id`,
  );
  must(rows.length > 0, 'This dispute is at another step now.');
}

/** An operator waives BookOne's fee, for example on a partner's order of its own service. */
export async function waiveFee(id: string, v: OrderViewer, chargeId: string, reason: string): Promise<void> {
  if (v.kind !== 'bookone') throw new Error('This is for BookOne operators.');
  must(reason.trim().length > 4, 'Say why the fee is waived.');
  const rows = await sqlp()`UPDATE service_charges SET fee = 0, fee_waived_by = ${v.userId}, fee_waive_reason = ${reason.trim().slice(0, 500)} WHERE id = ${chargeId} AND order_id = ${id} AND fee > 0 RETURNING id`;
  must(rows.length > 0, 'There is no fee to waive.');
}

