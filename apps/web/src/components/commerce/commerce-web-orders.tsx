'use client';

import { useMemo, useState } from 'react';
import { retryCommerceReviewFromForm, webOrderActionFromForm } from '@/app/actions/commerce';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { SearchField, TextField } from '@/components/ui/text-field';

export type WebOrderView = {
  id: string;
  externalId: string;
  displayNumber: string;
  placedAt: string;
  customerName: string;
  customerPhone: string | null;
  customerEmail?: string | null;
  shippingAddress?: string | null;
  billingAddress?: string | null;
  delivery?: { method?: string; carrier?: string; fee?: string; weightGrams?: number; notes?: string } | null;
  discounts?: Array<{ code?: string; type?: string; amount: string; description?: string }>;
  fees?: Array<{ kind: string; amount: string }>;
  customerNote?: string | null;
  attachments?: Array<{ kind?: string; url: string; fileName?: string }>;
  paymentRef?: string | null;
  gatewayFee?: string | null;
  total: string;
  currency: string;
  paymentMethod: string | null;
  paymentStatus: string;
  status: string;
  reviewReason: string | null;
  /** Each reason on its own, with a code (review-reasons.ts in @bookone/commerce). */
  reviewReasons?: Array<{ code: string; message: string }>;
  /** Every event the website sent for the order (refunds, cancellations, payments) and what became of it. */
  events?: Array<{
    externalEventId: string;
    kind: string;
    status: string;
    effectiveAt: string;
    receivedAt: string | null;
    amount: string | null;
    reason: string | null;
    note: string | null;
  }>;
  fulfilment: {
    status: string;
    confirmedAt?: string | null;
    shipments: Array<{ id: string; carrier: string; trackingNumber: string; trackingUrl: string | null; shippedAt: string; deliveredAt: string | null }>;
  };
  stock: string;
  documentNumber: string | null;
  settlementAccountCode: string | null;
  lines: Array<{ sku: string; description?: string | null; discountAmount?: string; quantity: string; unitPrice: string; restockedQty: string; refundedAmount: string }>;
  createdAt: string;
  updatedAt: string;
};

type Filter = 'all' | 'action' | 'payment' | 'dispatch' | 'dispatched' | 'done' | 'cancelled';

const PAGE = 10;

/** A website order nobody has confirmed yet (SITE_WAITING_REASON in @bookone/commerce, which a client file can't import). */
const waiting = (o: WebOrderView, website: boolean) =>
  website && o.status === 'needs_review' && !o.documentNumber && (o.reviewReason ?? '').startsWith('Waiting for confirmation');

/** The status words: a website order waiting for staff is "To confirm", not a problem to review. */
const statusText = (o: WebOrderView, website: boolean) => (waiting(o, website) ? 'To confirm' : (STATUS_LABEL[o.status] ?? o.status));

const STATUS_LABEL: Record<string, string> = {
  received: 'Received',
  needs_review: 'Needs review',
  accepted: 'Accepted',
  posted: 'Invoiced',
  paid: 'Paid',
  fulfilled: 'Completed',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  partially_refunded: 'Part refunded',
  failed: 'Failed',
};

const FULFIL_LABEL: Record<string, string> = {
  unfulfilled: 'Not confirmed',
  confirmed: 'Confirmed',
  picking: 'Picking',
  packed: 'Packed',
  shipped: 'Dispatched',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  returned: 'Returned',
  cancelled: 'Cancelled',
};

const EVENT_KIND: Record<string, string> = {
  paid: 'Paid',
  cancelled: 'Cancelled',
  fulfilled: 'Fulfilled',
  refunded: 'Refunded',
  payment_pending_verification: 'Bank slip uploaded',
  payment_failed: 'Payment failed',
  address_updated: 'Address changed',
};

const EVENT_STATUS: Record<string, { text: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info' }> = {
  applied: { text: 'Applied', tone: 'success' },
  waiting: { text: 'Waits for posting', tone: 'warning' },
  superseded: { text: 'Not needed (order cancelled)', tone: 'neutral' },
  retryable: { text: 'Refused, retry', tone: 'danger' },
  rejected: { text: 'Rejected', tone: 'danger' },
  received: { text: 'Received', tone: 'info' },
};

/** The order's reasons, one per line; older views without the list split the text. */
const reasonsOf = (o: WebOrderView) =>
  o.reviewReasons?.length ? o.reviewReasons.map((r) => r.message) : (o.reviewReason ?? '').split(' | ').filter(Boolean);

/** The website refunded an order BookOne has not posted (Areloo issue 3): cancel rather than confirm. */
const refundWaiting = (o: WebOrderView) => !o.documentNumber && (o.events ?? []).some((e) => e.kind === 'refunded' && e.status === 'waiting');

const STOCK_LABEL: Record<string, string> = {
  committed: 'Held for this order',
  consumed: 'Deducted on invoice',
  released: 'Released',
  none: 'Not held',
};

function closed(o: WebOrderView) {
  return o.status === 'cancelled' || o.status === 'refunded';
}

function shipped(o: WebOrderView) {
  return ['shipped', 'out_for_delivery', 'delivered', 'returned'].includes(o.fulfilment.status);
}

function matches(o: WebOrderView, filter: Filter, website = false): boolean {
  switch (filter) {
    case 'action':
      return o.status === 'needs_review' || (!closed(o) && o.fulfilment.status === 'unfulfilled');
    case 'payment':
      // A website order's money is followed in receivables (Sales → Receive Payments), not here.
      return !website && !closed(o) && o.paymentStatus !== 'paid';
    case 'dispatch':
      return !closed(o) && !shipped(o) && o.status !== 'needs_review';
    case 'dispatched':
      return o.fulfilment.status === 'shipped' || o.fulfilment.status === 'out_for_delivery';
    case 'done':
      return o.fulfilment.status === 'delivered';
    case 'cancelled':
      return closed(o);
    default:
      return true;
  }
}

/** What staff should do next, in words. A BookOne website's order is confirmed (which posts it) rather than retried. */
export function nextStepFor(o: WebOrderView, website = false): string {
  if (refundWaiting(o) && !closed(o)) return 'Refunded by the website: cancel it';
  if (website && o.status === 'needs_review' && !o.documentNumber) return 'Confirm the order';
  if (o.status === 'needs_review') return 'Check the reason, then retry';
  if (closed(o)) return '—';
  if (o.fulfilment.status === 'unfulfilled') return 'Confirm the order';
  if (!shipped(o)) return o.paymentStatus === 'paid' ? 'Dispatch' : 'Dispatch (collect payment on delivery)';
  if (o.fulfilment.status !== 'delivered') return 'Mark delivered when it arrives';
  if (!website && o.paymentStatus !== 'paid') return 'Mark paid when the money arrives';
  return '—';
}

function money(v: string, currency: string) {
  const n = Number(v);
  return `${currency} ${Number.isFinite(n) ? n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v}`;
}

function when(value: string | null | undefined) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' }).format(d);
}

export function CommerceWebOrders({
  connectionId,
  canWrite,
  orders,
  couriers,
  initialOrderId,
  website = false,
}: {
  connectionId: string;
  canWrite: boolean;
  orders: WebOrderView[];
  couriers: Array<{ name: string; trackingUrlTemplate: string | null }>;
  initialOrderId?: string;
  /** The channel is a BookOne website (R2c): orders post when confirmed and are paid through receivables. */
  website?: boolean;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [openId, setOpenId] = useState(initialOrderId ?? '');
  const [carrier, setCarrier] = useState(couriers[0]?.name ?? '');
  const [confirm, setConfirm] = useState<null | { op: 'cancel' | 'refund' | 'refund_restock'; order: WebOrderView }>(null);

  const counts = useMemo(
    () => ({
      action: orders.filter((o) => matches(o, 'action', website)).length,
      payment: orders.filter((o) => matches(o, 'payment', website)).length,
      dispatch: orders.filter((o) => matches(o, 'dispatch', website)).length,
    }),
    [orders, website],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter(
      (o) =>
        matches(o, filter, website) &&
        (!q ||
          [o.displayNumber, o.externalId, o.customerName, o.customerPhone ?? '', o.documentNumber ?? '']
            .join(' ')
            .toLowerCase()
            .includes(q)),
    );
  }, [orders, filter, query, website]);

  const open = orders.find((o) => o.id === openId) ?? null;

  function runConfirmed() {
    if (!confirm) return;
    const data = new FormData();
    data.set('connectionId', connectionId);
    data.set('orderId', confirm.order.id);
    data.set('op', confirm.op);
    data.set('tab', 'orders');
    setConfirm(null);
    void withFormPending(() => webOrderActionFromForm(data));
  }

  function actionForm(op: string, label: string, variant: 'primary' | 'secondary' = 'secondary') {
    if (!open) return null;
    return (
      <form action={webOrderActionFromForm}>
        <input type="hidden" name="connectionId" value={connectionId} />
        <input type="hidden" name="orderId" value={open.id} />
        <input type="hidden" name="op" value={op} />
        <input type="hidden" name="tab" value="orders" />
        <Button type="submit" variant={variant}>
          {label}
        </Button>
      </form>
    );
  }

  return (
    <div className={`commerce-panel-stack commerce-orders${open ? ' has-open' : ''}`}>
      <section className="commerce-card commerce-orders-list">
        <h2 className="commerce-section-title">Web orders</h2>
        <p className="field-help">
          {website
            ? 'Every order from this website appears here, with its stock already held. Confirm an order to post its invoice; the money is recorded in Sales → Receive Payments.'
            : 'Every order your website sends appears here. Pick an order to see its items and what to do next. Orders paid by a method ticked under Settings → Hold stock keep their items aside so they are not sold twice.'}
        </p>
        <p className="commerce-badges">
          <Badge tone={counts.action ? 'warning' : 'neutral'}>{counts.action} need action</Badge>
          {website ? null : <Badge tone={counts.payment ? 'info' : 'neutral'}>{counts.payment} awaiting payment</Badge>}
          <Badge tone={counts.dispatch ? 'info' : 'neutral'}>{counts.dispatch} to dispatch</Badge>
        </p>
        <div className="party-toolbar">
          <SearchField
            id={`web-orders-search-${connectionId}`}
            label="Search orders"
            value={query}
            onChange={(v) => {
              setQuery(v);
              setShown(PAGE);
            }}
            placeholder="Order number, customer, phone or invoice"
          />
          <SelectField
            id={`web-orders-filter-${connectionId}`}
            label="Show"
            value={filter}
            onChange={(v) => {
              setFilter(v as Filter);
              setShown(PAGE);
            }}
            options={[
              { value: 'all', label: `All orders (${orders.length})` },
              { value: 'action', label: 'Need action' },
              { value: 'payment', label: 'Awaiting payment' },
              { value: 'dispatch', label: 'To dispatch' },
              { value: 'dispatched', label: 'Dispatched' },
              { value: 'done', label: 'Delivered' },
              { value: 'cancelled', label: 'Cancelled or refunded' },
            ]}
          />
        </div>

        {filtered.length === 0 ? (
          <p className="field-help">
            {orders.length === 0
              ? 'No orders yet. Orders appear here as soon as your website sends them.'
              : 'No orders match this view.'}
          </p>
        ) : (
          <div className="commerce-table-scroll" tabIndex={0} role="region" aria-label="Web orders">
            <table className="commerce-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Placed</th>
                  <th>Customer</th>
                  <th>Total</th>
                  <th>Payment</th>
                  <th>Status</th>
                  <th>Next step</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, shown).map((o) => (
                  <tr key={o.id} className={o.id === openId ? 'is-selected' : undefined}>
                    <td>
                      <button type="button" className="link-button" onClick={() => setOpenId(o.id === openId ? '' : o.id)}>
                        {o.displayNumber}
                      </button>
                    </td>
                    <td>{when(o.placedAt)}</td>
                    <td>{o.customerName || '—'}</td>
                    <td>{money(o.total, o.currency)}</td>
                    <td>
                      {(o.paymentMethod ?? 'unknown').toUpperCase()} ·{' '}
                      <Badge tone={o.paymentStatus === 'paid' ? 'success' : o.paymentStatus === 'failed' ? 'danger' : 'warning'}>
                        {o.paymentStatus === 'paid' ? 'Paid' : o.paymentStatus === 'failed' ? 'Failed' : 'Pending'}
                      </Badge>
                    </td>
                    <td>
                      <Badge tone={o.status === 'needs_review' ? 'warning' : closed(o) ? 'neutral' : 'info'}>{statusText(o, website)}</Badge>{' '}
                      {refundWaiting(o) && !closed(o) ? <Badge tone="danger">Refunded by website</Badge> : null}{' '}
                      {FULFIL_LABEL[o.fulfilment.status] ?? o.fulfilment.status}
                    </td>
                    <td>{nextStepFor(o, website)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {filtered.length > shown ? (
          <Button type="button" onClick={() => setShown((n) => n + PAGE)}>
            Show more ({filtered.length - shown} left)
          </Button>
        ) : null}
      </section>

      {open ? (
        <section className="commerce-card commerce-order-detail" aria-labelledby={`order-detail-${open.id}`}>
          <h2 className="commerce-section-title" id={`order-detail-${open.id}`}>
            Order {open.displayNumber}
          </h2>
          {reasonsOf(open).length === 1 ? (
            <p className={open.status === 'needs_review' && !waiting(open, website) ? 'form-error' : 'field-help'} role="status">
              {reasonsOf(open)[0]!.replace('Inventory is not committed.', 'Stock is not held for it yet.')}
            </p>
          ) : reasonsOf(open).length > 1 ? (
            <ul className={`commerce-reason-list ${open.status === 'needs_review' && !waiting(open, website) ? 'form-error' : 'field-help'}`} role="status">
              {reasonsOf(open).map((r) => (
                <li key={r}>{r.replace('Inventory is not committed.', 'Stock is not held for it yet.')}</li>
              ))}
            </ul>
          ) : null}
          {refundWaiting(open) && !closed(open) ? (
            <p className="form-error" role="alert">
              Refunded by the website, not posted. Cancel this order; if it is posted instead, BookOne books the invoice and then the refund.
            </p>
          ) : null}
          <dl className="commerce-sync-facts">
            <div>
              <dt>Customer</dt>
              <dd>
                {open.customerName || '—'}
                {open.customerPhone ? ` · ${open.customerPhone}` : ''}
                {open.customerEmail ? ` · ${open.customerEmail}` : ''}
              </dd>
            </div>
            {open.shippingAddress ? (
              <div>
                <dt>Ship to</dt>
                <dd>{open.shippingAddress}</dd>
              </div>
            ) : null}
            {open.billingAddress && open.billingAddress !== open.shippingAddress ? (
              <div>
                <dt>Bill to</dt>
                <dd>{open.billingAddress}</dd>
              </div>
            ) : null}
            {open.delivery ? (
              <div>
                <dt>Delivery</dt>
                <dd>
                  {[open.delivery.method, open.delivery.carrier].filter(Boolean).join(' · ') || '—'}
                  {open.delivery.fee ? ` · fee ${money(open.delivery.fee, open.currency)}` : ''}
                  {open.delivery.weightGrams ? ` · ${open.delivery.weightGrams} g` : ''}
                  {open.delivery.notes ? ` · ${open.delivery.notes}` : ''}
                </dd>
              </div>
            ) : null}
            {open.discounts?.length ? (
              <div>
                <dt>Discounts</dt>
                <dd>{open.discounts.map((d) => `${d.code ?? d.type ?? 'Discount'} ${money(d.amount, open.currency)}`).join(' · ')}</dd>
              </div>
            ) : null}
            {open.fees?.some((f) => Number(f.amount)) ? (
              <div>
                <dt>Fees</dt>
                <dd>{open.fees.filter((f) => Number(f.amount)).map((f) => `${f.kind} ${money(f.amount, open.currency)}`).join(' · ')}</dd>
              </div>
            ) : null}
            {open.customerNote ? (
              <div>
                <dt>Customer note</dt>
                <dd>{open.customerNote}</dd>
              </div>
            ) : null}
            {open.attachments?.length ? (
              <div>
                <dt>Attachments</dt>
                <dd>
                  {open.attachments.map((a, i) => (
                    <a key={`${a.url}-${i}`} href={a.url} target="_blank" rel="noopener noreferrer" style={{ marginRight: 8 }}>
                      {a.fileName || a.kind || `File ${i + 1}`}
                    </a>
                  ))}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Payment</dt>
              <dd>
                {(open.paymentMethod ?? 'unknown').toUpperCase()} · {open.paymentStatus === 'paid' ? 'Paid' : open.paymentStatus}
                {open.paymentRef ? ` · ref ${open.paymentRef}` : ''}
                {open.gatewayFee ? ` · gateway fee ${money(open.gatewayFee, open.currency)}` : ''}
                {open.settlementAccountCode ? ` · settled to ${open.settlementAccountCode}` : ''}
              </dd>
            </div>
            <div>
              <dt>Stock</dt>
              <dd>{STOCK_LABEL[open.stock] ?? open.stock}</dd>
            </div>
            <div>
              <dt>Invoice</dt>
              <dd>{open.documentNumber ?? 'Not invoiced yet'}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                {statusText(open, website)} · {FULFIL_LABEL[open.fulfilment.status] ?? open.fulfilment.status}
              </dd>
            </div>
            <div>
              <dt>Placed</dt>
              <dd>{when(open.placedAt)}</dd>
            </div>
          </dl>

          <div className="commerce-table-scroll" tabIndex={0} role="region" aria-label="Order lines">
            <table className="commerce-table">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Qty</th>
                  <th>Unit price</th>
                  <th>Line total</th>
                </tr>
              </thead>
              <tbody>
                {open.lines.map((line, i) => (
                  <tr key={`${line.sku}-${i}`}>
                    <td>
                      {line.sku}
                      {line.description ? <span className="field-help"> · {line.description}</span> : null}
                    </td>
                    <td>{Number(line.quantity)}</td>
                    <td>{money(line.unitPrice, open.currency)}</td>
                    <td>{money(String(Number(line.quantity) * Number(line.unitPrice)), open.currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}>Order total (incl. shipping, tax and discounts)</td>
                  <td>{money(open.total, open.currency)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {open.events?.length ? (
            <>
              <h3 className="commerce-section-title">From the website</h3>
              <div className="commerce-table-scroll" tabIndex={0} role="region" aria-label="Events from the website">
                <table className="commerce-table">
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>When</th>
                      <th>Amount</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {open.events.map((e) => (
                      <tr key={e.externalEventId}>
                        <td>
                          {EVENT_KIND[e.kind] ?? e.kind}
                          <span className="field-help"> · {e.externalEventId}</span>
                          {e.reason ? <span className="field-help"> · {e.reason}</span> : null}
                        </td>
                        <td>
                          {when(e.effectiveAt)}
                          {e.receivedAt && e.receivedAt.slice(0, 16) !== e.effectiveAt.slice(0, 16) ? (
                            <span className="field-help"> · received {when(e.receivedAt)}</span>
                          ) : null}
                        </td>
                        <td>{e.amount ? money(e.amount, open.currency) : '—'}</td>
                        <td>
                          <Badge tone={EVENT_STATUS[e.status]?.tone ?? 'neutral'}>{EVENT_STATUS[e.status]?.text ?? e.status}</Badge>
                          {e.note && e.status !== 'applied' ? <span className="field-help"> · {e.note}</span> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {open.fulfilment.shipments.length ? (
            <ul className="commerce-key-list">
              {open.fulfilment.shipments.map((s) => (
                <li key={s.id}>
                  {s.carrier} · {s.trackingUrl ? <a href={s.trackingUrl} target="_blank" rel="noopener noreferrer">{s.trackingNumber}</a> : s.trackingNumber}
                  {' · dispatched '}
                  {when(s.shippedAt)}
                  {s.deliveredAt ? ` · delivered ${when(s.deliveredAt)}` : ''}
                </li>
              ))}
            </ul>
          ) : null}

          {canWrite ? (
            <div className="commerce-panel-stack">
              <div className="commerce-inline-actions">
                {website && open.status === 'needs_review' && !open.documentNumber && !closed(open)
                  ? actionForm('confirm', 'Confirm and post invoice', 'primary')
                  : null}
                {!website && open.status === 'needs_review' ? (
                  <form action={retryCommerceReviewFromForm}>
                    <input type="hidden" name="connectionId" value={connectionId} />
                    <input type="hidden" name="orderId" value={open.id} />
                    <input type="hidden" name="tab" value="orders" />
                    <Button type="submit" variant={refundWaiting(open) ? 'secondary' : 'primary'}>
                      Retry posting
                    </Button>
                  </form>
                ) : null}
                {!closed(open) && open.fulfilment.status === 'unfulfilled' && !(website && open.status === 'needs_review')
                  ? actionForm('confirm', 'Confirm order', 'primary')
                  : null}
                {!website && !closed(open) && open.paymentStatus !== 'paid' ? actionForm('paid', 'Mark paid') : null}
                {open.fulfilment.status === 'shipped' || open.fulfilment.status === 'out_for_delivery'
                  ? actionForm('delivered', 'Mark delivered', 'primary')
                  : null}
                {['shipped', 'out_for_delivery', 'delivered'].includes(open.fulfilment.status) ? actionForm('returned', 'Mark returned') : null}
                <a
                  className="button secondary"
                  href={`/ecommerce/orders/packing-slip?connection=${encodeURIComponent(connectionId)}&order=${encodeURIComponent(open.id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Packing slip
                </a>
                {!closed(open) ? (
                  <Button type="button" variant="ghost" onClick={() => setConfirm({ op: 'cancel', order: open })}>
                    Cancel order
                  </Button>
                ) : null}
                {open.documentNumber && open.status !== 'refunded' ? (
                  <>
                    <Button type="button" variant="ghost" onClick={() => setConfirm({ op: 'refund', order: open })}>
                      Refund
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setConfirm({ op: 'refund_restock', order: open })}>
                      Refund and restock
                    </Button>
                  </>
                ) : null}
              </div>

              {website && open.documentNumber && !closed(open) ? (
                <p className="field-help">
                  Invoice {open.documentNumber} is open in receivables. When the courier or the bank pays, record it in{' '}
                  <a href="/sales/payments">Sales → Receive Payments</a>.
                </p>
              ) : null}

              {!closed(open) && !shipped(open) && open.status !== 'needs_review' ? (
                <form action={webOrderActionFromForm} className="form-grid">
                  <input type="hidden" name="connectionId" value={connectionId} />
                  <input type="hidden" name="orderId" value={open.id} />
                  <input type="hidden" name="op" value="dispatch" />
                  <input type="hidden" name="tab" value="orders" />
                  {couriers.length ? (
                    <SelectField
                      id={`dispatch-carrier-${open.id}`}
                      name="carrier"
                      label="Courier"
                      value={carrier}
                      onChange={setCarrier}
                      options={couriers.map((c) => ({ value: c.name, label: c.name }))}
                      help="Add couriers and tracking links under Settings."
                    />
                  ) : (
                    <TextField
                      id={`dispatch-carrier-${open.id}`}
                      name="carrier"
                      label="Courier"
                      placeholder="Courier name"
                      help="Save couriers under Settings to pick them here."
                      required
                    />
                  )}
                  <TextField
                    id={`dispatch-tracking-${open.id}`}
                    name="trackingNumber"
                    label="Tracking number"
                    required
                  />
                  <div style={{ alignSelf: 'start', paddingTop: 22 }}>
                    <Button type="submit">Dispatch</Button>
                  </div>
                </form>
              ) : null}
            </div>
          ) : (
            <p className="field-help">You can view this order. Ask an Owner or Manager to change it.</p>
          )}
        </section>
      ) : orders.length ? (
        <p className="field-help">Select an order number to see its lines and actions.</p>
      ) : null}

      <ConfirmDialog
        open={Boolean(confirm)}
        title={
          confirm?.op === 'cancel'
            ? `Cancel order ${confirm.order.displayNumber}?`
            : `Refund order ${confirm?.order.displayNumber ?? ''}?`
        }
        message={`${
          confirm?.op === 'cancel'
            ? confirm.order.documentNumber
              ? 'BookOne posts a sales return against the invoice and puts the items back into stock. The website is told the order was cancelled.'
              : 'Held stock is released and the order is closed. Nothing was invoiced, so no return is needed.'
            : confirm?.op === 'refund_restock'
              ? 'BookOne posts a sales return for the remaining amount and puts the items back into stock.'
              : 'BookOne posts a money-only return for the remaining amount. Stock does not change.'
        }${website && confirm?.order.paymentMethod === 'payhere' && confirm.order.paymentStatus === 'paid' ? ' BookOne does not send money: give it back to the customer in PayHere too.' : ''}`}
        confirmLabel={confirm?.op === 'cancel' ? 'Cancel order' : 'Refund'}
        tone="danger"
        onCancel={() => setConfirm(null)}
        onConfirm={runConfirmed}
      />
    </div>
  );
}
