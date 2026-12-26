'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { confirmSecondFactor } from '@bookone/auth';
import { assertPermission } from '@/lib/access';
import {
  applyAsProvider,
  closeGateway,
  connectGateway,
  hideServices,
  removeReview,
  replyReview,
  reviewGateway,
  reviewListing,
  saveCategory,
  saveListing,
  saveMarketSettings,
  saveProviderLogo,
  saveProviderSetup,
  serviceErrorText,
  setListingStatus,
  submitListing,
  type ListingInput,
  type Question,
} from '@/lib/marketplace';
import { publicOrigin } from '@/lib/public-origin';
import { acceptNewTerms, currentTerms, hubPartner, writePartnerAudit } from '@/lib/partners';
import { addBill, bookOrder, bookOrderIfAuto } from '@/lib/service-books';
import { recordFeePayment, runMarketplaceOnce } from '@/lib/service-fees';
import {
  acceptDelivery,
  answerQuote,
  askChanges,
  cancelOrder,
  confirmPayment,
  deliver,
  gatewayCheckout,
  mediate,
  openDispute,
  placeOrder,
  recordRefund,
  replyDispute,
  requestOrderAccess,
  reviewOrder,
  sendMessage,
  sendQuote,
  startWork,
  stopService,
  waiveFee,
  withdrawDispute,
  type OrderViewer,
  type Upload,
} from '@/lib/service-orders';
import { customerViewer, operatorViewer, orderViewerFor, providerViewer } from '@/lib/support-viewer';

/**
 * Marketplace writes (docs/PARTNER_PROGRAMME_DESIGN.md section 12; migration 120, guard G28). Each action finds out which side the
 * signed-in person is on; the libraries limit it to what that side may do, and the database keeps the rules.
 */
type Result = { ok: true; message?: string; id?: string; redirect?: string } | { ok: false; error: string };

const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();
const whole = (fd: FormData, name: string, min: number, max: number, what: string) => {
  const n = Number(field(fd, name));
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${what} is a whole number from ${min} to ${max}.`);
  return n;
};
function list<T>(fd: FormData, name: string): T[] {
  try {
    const v: unknown = JSON.parse(field(fd, name) || '[]');
    return Array.isArray(v) ? (v.slice(0, 100) as T[]) : [];
  } catch {
    return [];
  }
}

async function run(fn: () => Promise<Omit<Extract<Result, { ok: true }>, 'ok'>>): Promise<Result> {
  try {
    const out = await fn();
    for (const p of ['/services', '/hub', '/control-room/marketplace']) revalidatePath(p, 'layout');
    return { ok: true, ...out };
  } catch (error) {
    return { ok: false, error: serviceErrorText(error) };
  }
}

async function uploads(fd: FormData): Promise<Upload[]> {
  const files = fd.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > 5) throw new Error('Add at most 5 files at a time.');
  // Refused by size before it is read into memory.
  for (const f of files) if (f.size > 12 * 1024 * 1024) throw new Error(`${f.name}: the file must be smaller than 12 MB.`);
  return Promise.all(files.map(async (f) => ({ name: f.name, type: f.type, bytes: Buffer.from(await f.arrayBuffer()) })));
}

/** What a BookOne operator did, in the platform's own history. */
async function audit(action: string, summary: string, meta: Record<string, unknown>): Promise<void> {
  const op = await operatorViewer();
  await writePartnerAudit({ actorUserId: op.bookOneUserId, action, summary, meta });
}

// ---------- Orders: the customer, the provider and BookOne ----------

export async function placeOrderAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const id = await placeOrder(await customerViewer(), {
      listingId: field(fd, 'listingId'),
      versionId: field(fd, 'versionId'),
      termsId: field(fd, 'termsId'),
      answers: list<string>(fd, 'answers').map(String),
      deliveryAddress: field(fd, 'deliveryAddress'),
    });
    return { message: 'Ordered', id };
  });
}

export async function orderAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await orderViewerFor(field(fd, 'side'));
    const id = field(fd, 'orderId');
    const body = field(fd, 'body');
    const message = await step(field(fd, 'op'), v, id, body, fd);
    return { message, id };
  });
}

async function step(op: string, v: OrderViewer, id: string, body: string, fd: FormData): Promise<string> {
  switch (op) {
    case 'message':
      await sendMessage(id, v, body, await uploads(fd));
      return 'Sent';
    case 'slip':
      await sendMessage(id, v, body, await uploads(fd), true);
      return 'Sent. The provider checks its bank and confirms the payment.';
    case 'quote':
      await sendQuote(id, v, {
        kind: field(fd, 'kind') === 'extra' ? 'extra' : 'main',
        lines: list<{ description?: unknown; amount?: unknown }>(fd, 'lines').map((l) => ({ description: String(l.description ?? ''), amount: String(l.amount ?? '') })),
        deliveryOn: field(fd, 'deliveryOn'),
        validUntil: field(fd, 'validUntil'),
        note: field(fd, 'note'),
      });
      return 'Quote sent';
    case 'accept_quote':
      await answerQuote(id, v, field(fd, 'quoteId'), true, '');
      return 'Accepted. Pay the provider to start.';
    case 'decline_quote':
      await answerQuote(id, v, field(fd, 'quoteId'), false, body);
      return 'Declined';
    case 'confirm_payment': {
      // The provider says money arrived that nobody else can prove: its person gives a fresh code.
      await confirmSecondFactor(v.userId, field(fd, 'code'));
      await confirmPayment(id, v, { chargeId: field(fd, 'chargeId'), method: field(fd, 'method'), amount: field(fd, 'amount'), paidOn: field(fd, 'paidOn'), reference: field(fd, 'reference') });
      const why = await bookOrderIfAuto(id);
      return why ? `Payment recorded. The invoice was not made: ${why}` : 'Payment recorded';
    }
    case 'refund': {
      await recordRefund(id, v, {
        chargeId: field(fd, 'chargeId'),
        kind: field(fd, 'kind'),
        method: field(fd, 'method'),
        amount: field(fd, 'amount'),
        refundedOn: field(fd, 'refundedOn'),
        reference: field(fd, 'reference'),
        reason: body,
      });
      const why = await bookOrderIfAuto(id);
      return why ? `Refund recorded. The credit note was not made: ${why}` : 'Refund recorded';
    }
    case 'book': {
      if (v.kind !== 'provider' || !['owner', 'admin', 'finance'].includes(v.hubRole)) throw new Error('Only the provider’s owners, admins and finance people do this.');
      const { orderDetail } = await import('@/lib/service-orders');
      if (!(await orderDetail(id, v))) throw new Error('That order was not found.');
      const done = await bookOrder(id);
      const said = [done.invoices && `${done.invoices} invoice${done.invoices > 1 ? 's' : ''}`, done.receipts && `${done.receipts} receipt${done.receipts > 1 ? 's' : ''}`, done.credits && `${done.credits} credit note${done.credits > 1 ? 's' : ''}`].filter(Boolean);
      return said.length ? `Posted in your company: ${said.join(', ')}` : 'Everything is in your books already';
    }
    case 'start':
      await startWork(id, v);
      return 'Started';
    case 'deliver':
      await deliver(id, v, body, await uploads(fd));
      return 'Delivered. The customer accepts it or asks for changes.';
    case 'accept':
      await acceptDelivery(id, v);
      return 'Accepted';
    case 'changes':
      await askChanges(id, v, body);
      return 'Sent to the provider';
    case 'cancel':
      return (await cancelOrder(id, v, body)) === 'cancelled' ? 'Cancelled' : 'Sent. The provider refunds you by its cancellation policy.';
    case 'stop':
      return `Stops after ${await stopService(id, v)}`;
    case 'access':
      await requestOrderAccess(id, v, { roleId: field(fd, 'roleId'), days: whole(fd, 'days', 1, 60, 'Days'), note: body });
      return 'Asked. An owner or admin of the company approves it.';
    case 'review':
      await reviewOrder(id, v, whole(fd, 'rating', 1, 5, 'Stars'), body, field(fd, 'again') === '' ? null : field(fd, 'again') === 'yes');
      return 'Thank you';
    case 'dispute':
      await openDispute(id, v, { reason: field(fd, 'reason'), detail: body, agree: field(fd, 'agree') === 'yes' });
      return 'Dispute opened. The provider answers first, then BookOne looks at it.';
    case 'dispute_reply':
      await replyDispute(id, v, body, field(fd, 'agree') === 'yes');
      return 'Answered';
    case 'dispute_withdraw':
      await withdrawDispute(id, v);
      return 'Withdrawn';
    case 'mediate':
      await mediate(id, v, null);
      return 'You are looking at this dispute now';
    case 'decide':
      await mediate(id, v, { outcome: field(fd, 'outcome'), note: body });
      await audit('services.dispute.decided', `Order ${id}: ${field(fd, 'outcome')}`, { order: id, note: body });
      return 'Decided. Both sides are told.';
    case 'waive':
      await waiveFee(id, v, field(fd, 'chargeId'), body);
      await audit('services.fee.waived', `Order ${id}: ${body}`, { order: id, charge: field(fd, 'chargeId') });
      return 'Fee waived';
    default:
      throw new Error('That is not possible here.');
  }
}

/** The signed form the browser posts to the provider's PayHere page. */
export async function payByCardAction(fd: FormData): Promise<{ ok: true; url: string; fields: Record<string, string> } | { ok: false; error: string }> {
  try {
    const origin = await publicOrigin();
    const out = await gatewayCheckout(field(fd, 'orderId'), await customerViewer(), field(fd, 'chargeId'), {
      firstName: field(fd, 'firstName'),
      lastName: field(fd, 'lastName'),
      phone: field(fd, 'phone'),
      address: field(fd, 'address'),
      city: field(fd, 'city'),
      origin,
    });
    return { ok: true, ...out };
  } catch (error) {
    return { ok: false, error: serviceErrorText(error) };
  }
}

export async function addBillAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await assertPermission('purchase.inbox.write', 'write');
    const v = await customerViewer();
    const { orderDetail } = await import('@/lib/service-orders');
    if (!(await orderDetail(field(fd, 'orderId'), v))) throw new Error('That order was not found.');
    const doc = await addBill(v.tenantId, field(fd, 'orderId'), field(fd, 'chargeId'));
    return { redirect: `/purchase/inbox/${doc}` };
  });
}

export async function hideServicesAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await customerViewer();
    if (!v.manager) throw new Error('Only an owner or admin changes this.');
    const hidden = field(fd, 'hidden') === 'yes';
    await hideServices(v.tenantId, v.userId, hidden);
    return { message: hidden ? 'Services is out of the menu' : 'Services is in the menu again' };
  });
}

// ---------- Partner Hub → Services ----------

async function managing() {
  const v = await providerViewer();
  if (!['owner', 'admin'].includes(v.hubRole)) throw new Error('Only the partnership’s owners and admins change this.');
  return v;
}

export async function applyAsProviderAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await managing();
    const terms = await currentTerms('provider');
    if (!terms || field(fd, 'termsId') !== terms.id) throw new Error('Read and accept the provider terms first.');
    const p = await hubPartner(v.partnerId, v.userId);
    if (!p?.acceptances.some((a) => a.termsId === terms.id)) {
      const h = await headers();
      await acceptNewTerms(v.partnerId, v.userId, terms.id, { ip: (h.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || null, userAgent: h.get('user-agent') });
    }
    await applyAsProvider(v.partnerId);
    return { message: 'Sent. BookOne reviews it.' };
  });
}

export async function saveProviderSetupAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await managing();
    await saveProviderSetup(v.partnerId, v.userId, {
      ownCompanyId: field(fd, 'ownCompanyId'),
      about: field(fd, 'about'),
      membership: field(fd, 'membership'),
      autoInvoice: field(fd, 'autoInvoice') === 'yes',
      incomeAccount: field(fd, 'incomeAccount'),
      bankAccount: field(fd, 'bankAccount'),
      gatewayAccount: field(fd, 'gatewayAccount'),
    });
    return { message: 'Saved' };
  });
}

/** The logo on the provider's services; without a file, the logo is taken away. */
export async function saveProviderLogoAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await managing();
    const file = fd.get('logo');
    const picked = file instanceof File && file.size > 0 ? file : null;
    if (picked && picked.size > 5 * 1024 * 1024) throw new Error('The logo must be smaller than 5 MB.');
    await saveProviderLogo(v.partnerId, v.userId, picked ? Buffer.from(await picked.arrayBuffer()) : null);
    return { message: picked ? 'Logo saved' : 'Logo removed' };
  });
}

export async function connectGatewayAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await managing();
    await confirmSecondFactor(v.userId, field(fd, 'code'));
    await connectGateway(v.partnerId, v.userId, { merchantId: field(fd, 'merchantId'), secret: field(fd, 'secret'), sandbox: field(fd, 'mode') === 'sandbox' });
    return { message: 'Sent. BookOne checks it before customers can pay with it.' };
  });
}

export async function closeGatewayAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await managing();
    await closeGateway(v.partnerId, field(fd, 'gatewayId'));
    return { message: 'Disconnected' };
  });
}

function listingOf(fd: FormData): ListingInput {
  return {
    kind: field(fd, 'kind'),
    title: field(fd, 'title'),
    summary: field(fd, 'summary'),
    description: field(fd, 'description'),
    included: field(fd, 'included'),
    excluded: field(fd, 'excluded'),
    price: field(fd, 'price') || null,
    deliveryDays: whole(fd, 'deliveryDays', 1, 365, 'Days to deliver'),
    revisions: whole(fd, 'revisions', 0, 20, 'Rounds of changes'),
    unpaidDays: whole(fd, 'unpaidDays', 1, 30, 'Days to pay'),
    cancellation: field(fd, 'cancellation'),
    cancellationText: field(fd, 'cancellationText') || null,
    warranty: field(fd, 'warranty') || null,
    accessJob: field(fd, 'accessJob') || null,
    accessReason: field(fd, 'accessReason') || null,
    questions: list<Partial<Question>>(fd, 'questions').map((q) => ({ ask: String(q.ask ?? ''), required: q.required === true })),
    districts: field(fd, 'districts').split(','),
    languages: fd.getAll('languages').map(String),
  };
}

export async function saveListingAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await managing();
    const id = await saveListing(v.partnerId, v.userId, field(fd, 'listingId') || null, field(fd, 'category'), listingOf(fd));
    if (field(fd, 'submit') === 'yes') {
      await submitListing(v.partnerId, v.userId, id);
      return { message: 'Sent. BookOne reviews it before companies see it.', id };
    }
    return { message: 'Draft saved', id };
  });
}

export async function listingStatusAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const status = field(fd, 'status');
    if (status !== 'live' && status !== 'paused' && status !== 'removed') throw new Error('That is not possible here.');
    if (field(fd, 'side') === 'bookone') {
      await operatorViewer();
      const title = await setListingStatus(field(fd, 'listingId'), status, 'bookone', field(fd, 'reason'));
      await audit(`services.listing.${status}`, `${title}: ${status}`, { listing: field(fd, 'listingId'), reason: field(fd, 'reason') });
      return { message: `${title}: ${status}` };
    }
    const v = await managing();
    await setListingStatus(field(fd, 'listingId'), status, 'provider', field(fd, 'reason'), v.partnerId);
    return { message: status === 'live' ? 'Live again' : status === 'paused' ? 'Paused. Open orders go on.' : 'Removed', ...(status === 'removed' ? { redirect: '/hub/services' } : {}) };
  });
}

export async function replyReviewAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await providerViewer();
    if (v.hubRole === 'finance') throw new Error('Only the partnership’s owners, admins and agents reply.');
    await replyReview(v.partnerId, v.userId, field(fd, 'reviewId'), field(fd, 'reply'));
    return { message: 'Replied' };
  });
}

// ---------- Control Room → Marketplace ----------

export async function reviewListingAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await operatorViewer();
    const ok = field(fd, 'decision') === 'approve';
    if (!ok && field(fd, 'note').length < 5) throw new Error('Say what to change.');
    const title = await reviewListing(field(fd, 'listingId'), v.userId, ok, field(fd, 'note'));
    await audit(ok ? 'services.listing.approved' : 'services.listing.sent_back', title, { listing: field(fd, 'listingId'), note: field(fd, 'note') });
    return { message: ok ? `${title} is live` : 'Sent back to the provider' };
  });
}

export async function reviewGatewayAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await operatorViewer();
    const ok = field(fd, 'decision') === 'approve';
    const partnerId = await reviewGateway(field(fd, 'gatewayId'), v.userId, ok, field(fd, 'note'));
    await audit(ok ? 'services.gateway.verified' : 'services.gateway.rejected', `Payment gateway ${ok ? 'verified' : 'rejected'}`, { partnerId, gateway: field(fd, 'gatewayId'), note: field(fd, 'note') });
    return { message: ok ? 'Connected' : 'Refused' };
  });
}

export async function saveCategoryAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await operatorViewer();
    const percent = field(fd, 'feeModel') === 'percent';
    const rate = Math.round(Number(field(fd, 'rate') || '0') * 100);
    const flat = field(fd, 'flatAmount').replace(/,/g, '') || '0';
    if (percent && !(rate >= 0 && rate <= 5000)) throw new Error('The fee is from 0 to 50 percent.');
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(flat)) throw new Error('Enter the fee a month.');
    const code = field(fd, 'code');
    await saveCategory(
      {
        code,
        name: field(fd, 'name'),
        summary: field(fd, 'summary'),
        requiredDocuments: fd.getAll('documents').map(String),
        notice: field(fd, 'notice') || null,
        confidential: field(fd, 'confidential') === 'yes',
        showRatings: field(fd, 'showRatings') === 'yes',
        goods: field(fd, 'goods') === 'yes',
        active: field(fd, 'active') === 'yes',
        feeModel: percent ? 'percent' : 'flat',
        rateBp: rate,
        flatAmount: flat,
      },
      v.userId,
    );
    await audit('services.category.saved', `Category ${code}`, { code, feeModel: percent ? 'percent' : 'flat', rate, flat });
    return { message: 'Saved. Orders already placed keep their fee.' };
  });
}

export async function saveMarketSettingsAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await operatorViewer();
    const limit = field(fd, 'newProviderLimit').replace(/,/g, '');
    if (!/^\d{1,11}(\.\d{1,2})?$/.test(limit)) throw new Error('Enter the most a new provider may owe.');
    const s = {
      open: field(fd, 'open') === 'yes',
      acceptAfterDays: whole(fd, 'acceptAfterDays', 1, 60, 'Days to accept'),
      grantAfterDays: whole(fd, 'grantAfterDays', 0, 30, 'Days of access after the order'),
      disputeDays: whole(fd, 'disputeDays', 1, 180, 'Days to open a dispute'),
      replyBusinessDays: whole(fd, 'replyBusinessDays', 1, 20, 'Working days to answer'),
      feeDueDays: whole(fd, 'feeDueDays', 1, 60, 'Days to pay fees'),
      pauseAfterDays: whole(fd, 'pauseAfterDays', 1, 365, 'Days before listings are paused'),
      suspendAfterDays: whole(fd, 'suspendAfterDays', 1, 365, 'Days before a provider is suspended'),
      newProviderLimit: limit,
      newProviderStatements: whole(fd, 'newProviderStatements', 0, 24, 'Paid statements'),
      reviewsShownFrom: whole(fd, 'reviewsShownFrom', 1, 50, 'Reviews'),
    };
    await saveMarketSettings(s, v.userId);
    await audit('services.settings.saved', s.open ? 'The marketplace is open' : 'The marketplace is closed', s);
    return { message: s.open ? 'Saved. The marketplace is open.' : 'Saved. The marketplace is closed.' };
  });
}

export async function removeReviewAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await operatorViewer();
    await removeReview(field(fd, 'reviewId'), v.userId, field(fd, 'reason'));
    await audit('services.review.removed', field(fd, 'reason'), { review: field(fd, 'reviewId') });
    return { message: 'Removed' };
  });
}

export async function feePaymentAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await operatorViewer();
    const number = await recordFeePayment({
      statementId: field(fd, 'statementId'),
      amount: field(fd, 'amount'),
      method: field(fd, 'method'),
      receivedOn: field(fd, 'receivedOn'),
      reference: field(fd, 'reference'),
      operationKey: field(fd, 'operationKey'),
      actorUserId: v.bookOneUserId,
    });
    await audit('services.fee.paid', `${number}: LKR ${field(fd, 'amount')}`, { statement: field(fd, 'statementId') });
    return { message: `Payment on ${number} recorded` };
  });
}

/** The daily job now: reminders, and last month's fee statements. Running it again changes nothing. */
export async function issueFeesAction(): Promise<Result> {
  return run(async () => {
    await operatorViewer();
    const { statements, failures } = await runMarketplaceOnce();
    if (failures.length) throw new Error(failures.join(' '));
    return { message: statements === 0 ? 'Nothing is due' : `${statements} ${statements === 1 ? 'statement' : 'statements'} sent` };
  });
}
