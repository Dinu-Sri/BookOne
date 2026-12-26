import 'server-only';
import { db, pgClient, sql, tenantAccessState, withTenantContext } from '@bookone/db';
import { type OrderRow, type SiteCheckout } from '@bookone/commerce';
import { decryptField, encryptField, partnerDataKeys } from '@bookone/partners/crypto';
import { payhereCheckoutHash, payhereCheckoutUrl, readPayhereNotice } from '@bookone/partners/payhere';
import { createGatewayClearingAccount } from '@/lib/commerce-payment-accounts';
import { makeCommerceService } from '@/lib/commerce-runtime';
import { DEFAULT_FEE_ACCOUNT, listChannels, saveChannelFor } from '@/lib/settlements';
import { sriLankaToday } from '@/lib/sri-lanka-day';
import { getWebsite } from '@/lib/storefront-sites';

/**
 * Card payments of a brand website (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.6, release R4). The shopper pays on PayHere's page into the
 * brand's own merchant account; BookOne never sees a card. Only PayHere's signed notice counts: it posts the order with its money in the
 * gateway's clearing account, and Payouts takes it from there. Guard G25 keeps what was signed; check CG-C04 compares it with the books.
 */
type Row = Record<string, unknown>;
const rows = async (q: ReturnType<typeof sql>) => (await db().execute(q)) as unknown as Row[];
const secretKey = () => partnerDataKeys().encryption;

export type CardSettings = { merchantId: string; secretTail: string; sandbox: boolean; enabled: boolean; channelId: string };

export async function cardSettings(siteId: string): Promise<CardSettings | null> {
  const [g] = await rows(sql`SELECT merchant_id, secret_tail, sandbox, enabled, channel_id FROM storefront_gateways WHERE site_id = ${siteId}::uuid`);
  return g ? { merchantId: String(g.merchant_id), secretTail: String(g.secret_tail), sandbox: Boolean(g.sandbox), enabled: Boolean(g.enabled), channelId: String(g.channel_id) } : null;
}

export type CardInput = { enabled: boolean; merchantId: string; secret: string; sandbox: boolean; channelId: string };

/** Saves the website's PayHere account and returns its channel: the one chosen in Payouts, or a new one called PayHere. */
export async function saveCardSettings(ctx: { tenantId: string; userId: string }, site: { id: string; connectionId: string }, input: CardInput): Promise<string> {
  const merchantId = input.merchantId.trim();
  const secret = input.secret.trim();
  const now = await cardSettings(site.id);
  if (!/^\d{4,20}$/.test(merchantId)) throw new Error('Enter the merchant ID from PayHere: numbers only.');
  if (secret && (secret.length < 8 || secret.length > 200)) throw new Error('Copy the whole merchant secret from PayHere.');
  if (!secret && (!now || now.merchantId !== merchantId)) throw new Error('Enter the merchant secret of this merchant ID.');
  if (!secret && now && now.sandbox !== input.sandbox) throw new Error('PayHere’s test and live accounts have different secrets. Enter the secret of this one.');

  let channels = (await listChannels(ctx.tenantId)).filter((c) => c.kind === 'gateway');
  let channel = channels.find((c) => c.id === input.channelId);
  if (input.channelId && !channel) throw new Error('Choose where the card money waits.');
  if (!channel) {
    const account = await createGatewayClearingAccount(ctx.tenantId, 'PayHere');
    channel = channels.find((c) => c.clearing.code === account.code);
    if (!channel) {
      await saveChannelFor(ctx, { kind: 'gateway', name: 'PayHere', clearingCode: account.code, feeCode: DEFAULT_FEE_ACCOUNT.gateway, bankCode: null, feeRate: null, feeVat: 0, overdueDays: 10, startsOn: sriLankaToday(), active: true });
      channels = await listChannels(ctx.tenantId);
      channel = channels.find((c) => c.clearing.code === account.code)!;
    }
  }
  const enc = secret ? encryptField(secret, 'gateway_secret', site.id, secretKey()) : null;
  if (now) {
    await db().execute(sql`
      UPDATE storefront_gateways SET merchant_id = ${merchantId}, secret_enc = coalesce(${enc}, secret_enc), secret_tail = coalesce(${enc ? secret.slice(-4) : null}, secret_tail),
             sandbox = ${input.sandbox}, enabled = ${input.enabled}, channel_id = ${channel.id}::uuid, updated_by = ${ctx.userId}::uuid, updated_at = now()
       WHERE site_id = ${site.id}::uuid`);
  } else {
    await db().execute(sql`
      INSERT INTO storefront_gateways (tenant_id, site_id, merchant_id, secret_enc, secret_tail, sandbox, enabled, channel_id, updated_by)
      VALUES (${ctx.tenantId}::uuid, ${site.id}::uuid, ${merchantId}, ${enc}, ${secret.slice(-4)}, ${input.sandbox}, ${input.enabled}, ${channel.id}::uuid, ${ctx.userId}::uuid)`);
  }
  // The channel's own payment mapping stays the single place that says where a method settles.
  await db().execute(sql`
    UPDATE commerce_connections
       SET payment_settings = coalesce(payment_settings, '{}'::jsonb) || jsonb_build_object('methods', coalesce(payment_settings->'methods', '{}'::jsonb) || jsonb_build_object('payhere', ${channel.clearing.code}::text)),
           updated_at = now()
     WHERE id = ${site.connectionId}::uuid AND tenant_id = ${ctx.tenantId}::uuid`);
  return channel.id;
}

const clean = (v: string, max: number, empty = '-') => v.replace(/[^\p{L}\p{M}\p{N} .,'/#()+@-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || empty;

/** What the shopper's browser posts to PayHere's page for an order that is not paid yet; null when there is nothing to pay. */
export async function cardCheckout(
  siteId: string,
  order: OrderRow,
  c: { customer: SiteCheckout['customer']; address: SiteCheckout['address'] },
  origins: { shop: string; bookOne: string },
): Promise<{ url: string; fields: Record<string, string> } | null> {
  if (order.snapshot.payment?.status === 'paid' || order.documentId || order.status === 'cancelled') return null;
  const [g] = await rows(sql`SELECT * FROM storefront_gateways WHERE site_id = ${siteId}::uuid AND enabled`);
  if (!g) return null;
  const merchantId = String(g.merchant_id);
  const amount = Number(order.total).toFixed(2);
  const names = clean(c.customer.name, 100).split(' ');
  return {
    url: payhereCheckoutUrl(Boolean(g.sandbox)),
    fields: {
      merchant_id: merchantId,
      return_url: `${origins.shop}/paid`,
      cancel_url: `${origins.shop}/paid?stopped=1`,
      notify_url: `${origins.bookOne}/api/shops/payhere/notify`,
      order_id: order.id,
      items: `Order ${order.externalId}`,
      currency: order.currency,
      amount,
      first_name: names[0]!,
      last_name: names.slice(1).join(' ') || names[0]!,
      email: c.customer.email ?? '',
      phone: c.customer.phone,
      address: clean(c.address.line1, 200, 'Collect at the shop'),
      city: clean(c.address.city, 60, 'Colombo'),
      country: 'Sri Lanka',
      hash: payhereCheckoutHash({ merchantId, orderId: order.id, amount, currency: order.currency, secret: decryptField(String(g.secret_enc), 'gateway_secret', siteId, secretKey()) }),
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type PaidOrder = { tenantId: string; siteId: string; order: OrderRow };

/**
 * PayHere's notice. It counts only when it carries the signature of the website the order belongs to; the same notice twice is one
 * payment. A notice whose order could not be posted yet is tried again when PayHere sends it again. Returns the order when it was
 * booked for the first time, so its confirmation can be sent.
 */
export async function receiveCardNotice(form: Record<string, string>): Promise<PaidOrder | null> {
  const orderId = form.order_id ?? '';
  if (!UUID.test(orderId)) return null;
  const [owner] = await pgClient()<{ tenant_id: string; site_id: string }[]>`SELECT tenant_id, site_id FROM storefront_payment_order(${orderId}::uuid)`;
  if (!owner) return null;
  const { tenant_id: tenantId, site_id: siteId } = owner;
  return withTenantContext(tenantId, async () => {
    const [g] = await rows(sql`SELECT * FROM storefront_gateways WHERE site_id = ${siteId}::uuid`);
    if (!g || String(g.merchant_id) !== form.merchant_id) return null;
    const notice = readPayhereNotice(form, decryptField(String(g.secret_enc), 'gateway_secret', siteId, secretKey()));
    if (!notice || (notice.status !== 'paid' && notice.status !== 'charged_back')) return null;
    const kind = notice.status === 'paid' ? 'payment' : 'chargeback';
    const ref = notice.paymentId.slice(0, 120);
    await db().execute(sql`
      INSERT INTO storefront_payments (tenant_id, site_id, order_id, kind, payment_ref, amount, currency, sandbox, outcome)
      VALUES (${tenantId}::uuid, ${siteId}::uuid, ${orderId}::uuid, ${kind}, ${ref}, ${notice.amount}::numeric, ${notice.currency}, ${Boolean(g.sandbox)}, ${kind === 'chargeback' ? 'chargeback' : null})
      ON CONFLICT (site_id, kind, payment_ref) DO NOTHING`);
    if (kind === 'chargeback') return null;
    const [p] = await rows(sql`SELECT id, order_id, amount::text AS amount, currency, sandbox, outcome, received_at::text AS at FROM storefront_payments WHERE site_id = ${siteId}::uuid AND kind = 'payment' AND payment_ref = ${ref}`);
    if (!p || String(p.order_id) !== orderId || (p.outcome !== null && p.outcome !== 'held')) return null;
    // The money is recorded in any case; a company that is read-only posts it once it is active again (staff press Confirm).
    if ((await tenantAccessState(tenantId)) !== 'full') return null;
    const site = await getWebsite(tenantId, siteId);
    if (!site) return null;
    const service = await makeCommerceService();
    const actor = await service.siteActor(tenantId, site.connection.id);
    const { outcome, order } = await service.siteCardPaid(actor, orderId, { ref, amount: String(p.amount), currency: String(p.currency), at: new Date(String(p.at)).toISOString(), test: Boolean(p.sandbox) });
    await db().execute(sql`UPDATE storefront_payments SET outcome = ${outcome} WHERE id = ${String(p.id)}::uuid`);
    return outcome === 'booked' ? { tenantId, siteId, order } : null;
  }, { ignoreAccessState: true });
}

export type CardIssue = { id: string; order: string; ref: string; amount: string; currency: string; receivedAt: string; kind: string; what: string; fix: string };

const ISSUES: Record<string, [what: string, fix: string]> = {
  wrong_amount: ['The amount is not the order’s', 'Give it back in PayHere.'],
  extra: ['The order was paid twice', 'Give this payment back in PayHere.'],
  late: ['Paid after the order was cancelled', 'Give it back in PayHere.'],
  held: ['Paid, but the order is not posted', 'Open the order and press Confirm.'],
  chargeback: ['The customer’s bank took the money back', 'Record it in Payouts → Awaiting → Record chargeback.'],
};

/** Card payments that need a person: money that fits no order, orders paid but not posted, and chargebacks. */
export async function cardIssues(siteId: string): Promise<CardIssue[]> {
  const list = await rows(sql`
    SELECT p.id, o.external_id, p.payment_ref, p.amount::text AS amount, p.currency, p.received_at::text AS at, p.kind,
           CASE WHEN o.status = 'cancelled' AND o.document_id IS NULL AND p.outcome IN ('held', 'booked') THEN 'late' ELSE p.outcome END AS outcome
      FROM storefront_payments p JOIN commerce_orders o ON o.id = p.order_id
     WHERE p.site_id = ${siteId}::uuid AND p.resolved_at IS NULL
       AND (p.outcome IN ('wrong_amount', 'extra', 'late', 'chargeback') OR (p.outcome IN ('held', 'booked') AND o.document_id IS NULL))
     ORDER BY p.received_at DESC LIMIT 100`);
  return list.map((r) => {
    const [what, fix] = ISSUES[String(r.outcome)] ?? ISSUES.held!;
    return { id: String(r.id), order: String(r.external_id), ref: String(r.payment_ref), amount: String(r.amount), currency: String(r.currency), receivedAt: new Date(String(r.at)).toISOString(), kind: String(r.outcome), what, fix };
  });
}

/** Staff did what was needed (gave the money back, recorded the chargeback). A paid order that can still post is not closed this way. */
export async function resolveCardIssue(userId: string, siteId: string, id: string, note: string): Promise<void> {
  const done = await rows(sql`
    UPDATE storefront_payments p SET resolved_at = now(), resolved_by = ${userId}::uuid, resolved_note = ${note.trim().slice(0, 200)}
      FROM commerce_orders o
     WHERE p.id = ${id}::uuid AND p.site_id = ${siteId}::uuid AND o.id = p.order_id AND p.resolved_at IS NULL AND p.outcome <> 'booked'
       AND (p.outcome <> 'held' OR o.status = 'cancelled') RETURNING p.id`);
  if (!done.length) throw new Error('This payment cannot be marked done. Post or cancel its order first.');
}
