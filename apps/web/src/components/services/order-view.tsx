'use client';

import { useState, type ReactNode } from 'react';
import { CANCELLATION, CHARGE_STATUS, DISPUTE_OUTCOME, DISPUTE_REASON, DISPUTE_STATUS, ORDER_EVENT, orderStatus, QUOTE_STATUS, SERVICE_KIND, type ServiceSide } from '@bookone/partners';
import { addBillAction, orderAction } from '@/app/actions/marketplace';
import { TicketFiles } from '@/components/support/ticket-files';
import { day, dayTime, useSupportWrite } from '@/components/support/use-write';
import { AccessForm, chargeName, ConfirmPaymentForm, DecideForm, DisputeForm, DisputeReplyForm, PayForm, QuoteForm, RefundForm, ReviewForm, WordsForm, type Send } from '@/components/services/order-forms';
import { ORDER_BASE } from '@/components/services/order-table';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { TextAreaField } from '@/components/ui/text-field';
import { formatPriceText } from '@/lib/billing-words';
import type { OrderDetail } from '@/lib/service-orders';

const WHO: Record<string, string> = { customer: 'Customer', provider: 'Provider', bookone: 'BookOne', system: 'BookOne' };
const MESSAGE_KIND: Record<string, string> = { slip: 'Bank slip', delivery: 'Delivery', changes: 'Changes asked', dispute: 'Dispute' };
const OPEN = ['paid', 'in_progress', 'delivered'];

/** What the reader has to know or do now, in one sentence. */
function nextStep(o: OrderDetail, side: ServiceSide): string | null {
  const due = o.charges.find((c) => c.status === 'due');
  if (o.dispute) return side === 'bookone' ? null : 'A dispute is open. The order waits until it ends.';
  if (o.cancelReason && OPEN.includes(o.status)) return side === 'provider' ? `The customer asked to cancel: ${o.cancelReason} Refund by your cancellation policy, then record it.` : 'You asked to cancel. The provider refunds you by its cancellation policy.';
  if (side === 'customer') {
    if (o.status === 'requested') return `${o.provider} reads your answers and sends a quote.`;
    if (o.status === 'quoted') return 'Read the quote and accept or decline it.';
    if (o.status === 'awaiting_payment') return `Pay ${o.provider} by ${day(due?.dueOn ?? null)}. An unpaid order is cancelled after that.`;
    if (o.status === 'paid') return `${o.provider} has your payment and starts the work.${o.version.accessJob && !o.access ? ' It will ask for access to your books: you approve it in Company → Access.' : ''}`;
    if (o.status === 'delivered') return `Check the delivery.${o.acceptsItselfOn ? ` It counts as accepted on ${day(o.acceptsItselfOn)}.` : ''}`;
    if (due && OPEN.includes(o.status)) return `${formatPriceText(due.left)} is due on ${day(due.dueOn)}.`;
  }
  if (side === 'provider') {
    if (o.status === 'requested') return 'Read the answers and send a quote.';
    if (o.status === 'awaiting_payment') return 'Start when it is paid. Confirm a bank transfer only when the money is in your account.';
    if (o.status === 'paid') return o.version.accessJob && o.access?.status !== 'active' ? 'Ask for access to the books. Start when the customer approves it.' : `Start the work.${o.dueOn ? ` Deliver by ${day(o.dueOn)}.` : ''}`;
    if (o.status === 'in_progress' && o.kind !== 'subscription') return `Deliver${o.dueOn ? ` by ${day(o.dueOn)}` : ''}.`;
    if (o.status === 'delivered') return `The customer checks the delivery.${o.acceptsItselfOn ? ` It counts as accepted on ${day(o.acceptsItselfOn)}.` : ''}`;
  }
  return null;
}

function Money({ o, side, send, busy }: { o: OrderDetail; side: ServiceSide; send: Send; busy: boolean }) {
  const { write, busy: adding } = useSupportWrite();
  if (o.charges.length === 0) return null;
  const books = side === 'provider' && o.can.money && o.charges.some((c) => ['paid', 'refunded'].includes(c.status));
  return (
    <section className="ux-card" aria-label="Payments">
      <div className="ux-card-head">
        <h2>Payments</h2>
        <span>{side === 'customer' ? 'You pay the provider. BookOne holds no money.' : 'The customer pays the provider directly'}</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 14 }}>
        {o.charges.map((c) => (
          <div key={c.id} className="service-charge">
            <div className="service-charge-head">
              <strong>{chargeName(o, c)}</strong>
              {c.from ? (
                <span className="muted-line">
                  {day(c.from)} to {day(c.to)}
                </span>
              ) : null}
              <Badge tone={CHARGE_STATUS[c.status]?.tone ?? 'neutral'}>{CHARGE_STATUS[c.status]?.label ?? c.status}</Badge>
              <span className="service-charge-total">{formatPriceText(c.total)}</span>
            </div>
            <p className="muted-line">
              {Number(c.vat) > 0 ? `${formatPriceText(c.subtotal)} + VAT ${formatPriceText(c.vat)}` : 'No VAT'}
              {c.status === 'due' ? ` · due ${day(c.dueOn)}` : ''}
              {side !== 'customer' && o.feeModel === 'percent' ? ` · BookOne’s fee ${c.feeWaived ? `waived: ${c.feeWaived}` : formatPriceText(c.fee)}` : ''}
              {c.invoiceNumber ? ` · invoice ${c.invoiceNumber}` : ''}
            </p>
            {c.payments.length || c.refunds.length ? (
              <ul className="service-moves">
                {c.payments.map((p) => (
                  <li key={p.id}>
                    <span>
                      {p.method === 'gateway' ? 'Card or wallet' : 'Bank transfer'}, {day(p.on)}
                      {p.reference ? ` · ${p.reference}` : ''}
                      {p.method === 'gateway' && !p.proven ? ' · confirmed by the provider' : ''}
                    </span>
                    <span>{formatPriceText(p.amount)}</span>
                  </li>
                ))}
                {c.refunds.map((r) => (
                  <li key={r.id}>
                    <span>
                      {r.kind === 'overpaid' ? 'Paid too much, given back' : 'Refund'}, {day(r.on)} · {r.reference}
                      {r.creditNumber ? ` · credit note ${r.creditNumber}` : ''}
                    </span>
                    <span>−{formatPriceText(r.amount)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {c.tooMuch ? <p className="support-late">{formatPriceText(c.tooMuch)} was paid too much. The provider gives it back.</p> : null}
            {side === 'customer' && o.can.buy && c.status === 'paid' ? (
              c.billDraftId ? (
                <a href={`/purchase/inbox/${c.billDraftId}`}>See the bill in your books</a>
              ) : !o.inbox ? (
                <p className="muted-line">
                  Enter {c.invoiceNumber ? `invoice ${c.invoiceNumber}` : 'it'} in <a href="/purchase/purchases">Purchases</a>. With the Document Inbox on (<a href="/company/agent-bridge">Company → AgentBridge</a>) BookOne adds it for you.
                </p>
              ) : (
                <Button variant="secondary" type="button" disabled={busy || adding} onClick={() => void write(addBillAction, { orderId: o.id, chargeId: c.id })}>
                  Add the bill to our books
                </Button>
              )
            ) : null}
            {side === 'bookone' && Number(c.fee) > 0 ? (
              <Button
                variant="ghost"
                type="button"
                disabled={busy}
                onClick={() => void askText({ title: 'Waive BookOne’s fee?', message: `${formatPriceText(c.fee)} is not charged to the provider.`, label: 'Why', confirmLabel: 'Waive' }).then((why) => (why === null ? undefined : send('waive', { chargeId: c.id, body: why })))}
              >
                Waive the fee
              </Button>
            ) : null}
          </div>
        ))}
        {books ? (
          <div className="support-actions">
            <Button variant="secondary" type="button" disabled={busy} onClick={() => send('book', {})}>
              Post to your books
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Quotes({ o, send, busy }: { o: OrderDetail; send: Send; busy: boolean }) {
  if (o.quotes.length === 0) return null;
  return (
    <section className="ux-card" aria-label="Quotes">
      <div className="ux-card-head">
        <h2>Quotes</h2>
      </div>
      <div className="ux-card-body stack" style={{ gap: 14 }}>
        {o.quotes.map((q) => (
          <div key={q.id} className="service-charge">
            <div className="service-charge-head">
              <strong>{q.kind === 'extra' ? 'Extra work' : `Quote ${q.version}`}</strong>
              <Badge tone={QUOTE_STATUS[q.status]?.tone ?? 'neutral'}>{QUOTE_STATUS[q.status]?.label ?? q.status}</Badge>
              <span className="service-charge-total">{formatPriceText(q.total)}</span>
            </div>
            <ul className="service-moves">
              {q.lines.map((l, i) => (
                <li key={i}>
                  <span>{l.description}</span>
                  <span>{formatPriceText(l.amount)}</span>
                </li>
              ))}
              {Number(q.vat) > 0 ? (
                <li>
                  <span>VAT</span>
                  <span>{formatPriceText(q.vat)}</span>
                </li>
              ) : null}
            </ul>
            <p className="muted-line">
              Valid until {day(q.validUntil)}
              {q.deliveryOn ? ` · delivered by ${day(q.deliveryOn)}` : ''}
              {q.declineReason ? ` · declined: ${q.declineReason}` : ''}
            </p>
            {q.note ? <p className="support-body">{q.note}</p> : null}
            {q.status === 'sent' && o.can.buy ? (
              <div className="support-actions">
                <Button
                  variant="ghost"
                  type="button"
                  disabled={busy}
                  onClick={() => void askText({ title: 'Decline the quote?', message: 'The provider may send another one.', label: 'Why', confirmLabel: 'Decline' }).then((why) => (why === null ? undefined : send('decline_quote', { quoteId: q.id, body: why })))}
                >
                  Decline
                </Button>
                <Button variant="primary" type="button" disabled={busy} onClick={() => send('accept_quote', { quoteId: q.id })}>
                  Accept {formatPriceText(q.total)}
                </Button>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}

function Disputes({ o, side }: { o: OrderDetail; side: ServiceSide }) {
  if (o.disputes.length === 0) return null;
  return (
    <section className="ux-card" aria-label="Dispute">
      <div className="ux-card-head">
        <h2>Dispute</h2>
      </div>
      <div className="ux-card-body stack" style={{ gap: 14 }}>
        {o.disputes.map((d) => (
          <div key={d.id} className="service-charge">
            <div className="service-charge-head">
              <strong>{DISPUTE_REASON[d.reason] ?? d.reason}</strong>
              <Badge tone={DISPUTE_STATUS[d.status]?.tone ?? 'neutral'}>{DISPUTE_STATUS[d.status]?.label ?? d.status}</Badge>
              <span className="muted-line">{day(d.openedAt)}</span>
            </div>
            <p className="support-body">{d.detail}</p>
            {d.reply ? (
              <p className="support-body">
                <strong>Provider:</strong> {d.reply}
              </p>
            ) : d.status === 'open' ? (
              <p className="muted-line">The provider answers by {day(d.replyDueAt)}. Then BookOne looks at it.</p>
            ) : null}
            {d.outcome ? (
              <p className="support-body">
                <strong>BookOne: {DISPUTE_OUTCOME[d.outcome] ?? d.outcome}.</strong> {d.outcomeNote}
              </p>
            ) : null}
            {side === 'bookone' && o.confidential && !(d.customerAgrees && d.providerAgrees) ? <p className="muted-line">Both sides have not agreed that BookOne reads the messages, so they stay hidden.</p> : null}
          </div>
        ))}
      </div>
    </section>
  );
}

/** The conversation with the order's history between its messages. */
function Thread({ o, side }: { o: OrderDetail; side: ServiceSide }) {
  const items = [
    ...o.messages.map((m) => ({ at: m.at, node: m, event: null })),
    ...o.events.map((e) => ({ at: e.at, node: null, event: e })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return (
    <section className="ux-card" aria-label="Messages and history">
      <ol className="support-thread">
        {items.map((x, i) =>
          x.event ? (
            <li key={`e${i}`} className="is-event">
              <span className="muted-line">
                {ORDER_EVENT[x.event.what] ?? x.event.what}
                {x.event.detail ? `: ${x.event.detail}` : ''} · {dayTime(x.at)}
              </span>
            </li>
          ) : (
            <li key={x.node!.id}>
              <p className="support-who">
                <strong>{x.node!.author}</strong>{' '}
                <span className="muted-line">
                  {WHO[x.node!.side]} · {dayTime(x.at)}
                </span>
                {MESSAGE_KIND[x.node!.kind] ? <Badge tone="info">{MESSAGE_KIND[x.node!.kind]}</Badge> : null}
              </p>
              <p className="support-body">{x.node!.body}</p>
              {x.node!.files.length ? (
                <p className="support-body service-files">
                  {x.node!.files.map((f) => (
                    <a key={f.id} href={`/api/services/files/${f.id}?side=${side}`} target="_blank" rel="noreferrer">
                      {f.name}
                    </a>
                  ))}
                </p>
              ) : null}
            </li>
          ),
        )}
      </ol>
      {o.messagesHidden ? (
        <div className="ux-card-body">
          <p className="muted-line">Messages of this category are private to the two sides.</p>
        </div>
      ) : null}
    </section>
  );
}

function Compose({ send, busy }: { send: Send; busy: boolean }) {
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  return (
    <form
      className="ux-card"
      aria-label="Message"
      onSubmit={(e) => {
        e.preventDefault();
        send('message', { body }, files);
        setBody('');
        setFiles([]);
      }}
    >
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <TextAreaField id="order-message" label="Message" value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={8000} help="Never write a password or card number here." />
        <TicketFiles id="order-files" files={files} onPick={setFiles} />
        <div className="support-actions">
          <Button variant="secondary" type="submit" disabled={busy || !body.trim()}>
            Send
          </Button>
        </div>
      </div>
    </form>
  );
}

/** One order of the marketplace, for the side that reads it (design 12.3 to 12.7). */
export function OrderView({ order: o, side }: { order: OrderDetail; side: ServiceSide }) {
  const { write, busy } = useSupportWrite();
  const [form, setForm] = useState<string | null>(null);
  const send: Send = (op, values, files) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ ...values, op, side, orderId: o.id })) fd.set(k, v);
    for (const f of files ?? []) fd.append('files', f);
    void write(orderAction, fd, () => setForm(null));
  };
  const ask = async (op: string, q: { title: string; message: string; label: string; confirmLabel: string; tone?: 'danger' }) => {
    const text = await askText(q);
    if (text !== null) send(op, { body: text });
  };
  const status = orderStatus(o.status, side);
  const due = o.charges.find((c) => c.status === 'due');
  const live = OPEN.includes(o.status);
  const running = o.kind === 'subscription';
  const dispute = o.disputes.find((d) => !['decided', 'withdrawn'].includes(d.status));
  const needsAccess = Boolean(o.version.accessJob) && o.access?.status !== 'active';
  const button = (label: string, onClick: () => void, variant: 'primary' | 'secondary' | 'ghost' = 'secondary') => (
    <Button key={label} variant={variant} type="button" disabled={busy} onClick={onClick}>
      {label}
    </Button>
  );
  const buttons: ReactNode[] = [];
  if (side === 'customer' && o.can.buy) {
    if (due && o.pay && !dispute) buttons.push(button(`Pay ${formatPriceText(due.left)}`, () => setForm('pay'), 'primary'));
    if (o.status === 'delivered' && !dispute) {
      buttons.push(button('Accept', () => void askConfirm({ title: 'Accept the delivery?', message: 'The order is finished.', confirmLabel: 'Accept' }).then((ok) => (ok ? send('accept', {}) : undefined)), due ? 'secondary' : 'primary'));
      if (o.changesLeft > 0 && !running) buttons.push(button(`Ask for changes (${o.changesLeft} left)`, () => setForm('changes')));
    }
    if (o.canReview) buttons.push(button('Write a review', () => setForm('review'), 'primary'));
    if (running && ['paid', 'in_progress'].includes(o.status) && !o.endsOn) buttons.push(button('Stop the service', () => void askConfirm({ title: 'Stop this monthly service?', message: 'It runs until the end of the month you paid for.', confirmLabel: 'Stop' }).then((ok) => (ok ? send('stop', {}) : undefined))));
    if (o.canDispute) buttons.push(button('Open a dispute', () => setForm('dispute'), 'ghost'));
    if (dispute) buttons.push(button('Withdraw the dispute', () => void askConfirm({ title: 'Withdraw the dispute?', message: 'The order goes on as before.', confirmLabel: 'Withdraw' }).then((ok) => (ok ? send('dispute_withdraw', {}) : undefined))));
    if (!dispute && !o.cancelReason && (['requested', 'quoted', 'awaiting_payment'].includes(o.status) || live)) {
      buttons.push(button(live ? 'Ask to cancel' : 'Cancel', () => void ask('cancel', { title: `Cancel ${o.number}?`, message: live ? 'The provider refunds you by its cancellation policy.' : 'Nothing is paid, so it ends now.', label: 'Why', confirmLabel: live ? 'Ask to cancel' : 'Cancel order', tone: 'danger' }), 'ghost'));
    }
  }
  if (side === 'provider') {
    if (o.can.work && ['requested', 'quoted'].includes(o.status)) buttons.push(button('Send a quote', () => setForm('quote'), 'primary'));
    if (o.can.money && due && !['requested', 'quoted'].includes(o.status)) buttons.push(button('Confirm a payment', () => setForm('confirm'), o.status === 'awaiting_payment' ? 'primary' : 'secondary'));
    if (o.can.work && o.status === 'paid' && !dispute) {
      if (needsAccess && o.access?.status !== 'requested') buttons.push(button('Ask for access', () => setForm('access'), 'primary'));
      if (!needsAccess) buttons.push(button('Start', () => send('start', {}), 'primary'));
    }
    if (o.can.work && o.status === 'in_progress' && !running) buttons.push(button('Deliver', () => setForm('deliver'), 'primary'));
    if (o.can.work && dispute && !dispute.reply) buttons.push(button('Answer the dispute', () => setForm('dispute_reply'), 'primary'));
    if (o.can.work && ['paid', 'in_progress'].includes(o.status)) buttons.push(button('Quote extra work', () => setForm('extra')));
    if (o.can.work && running && ['paid', 'in_progress'].includes(o.status) && !o.endsOn) buttons.push(button('Stop the service', () => void askConfirm({ title: 'Stop this monthly service?', message: 'It runs until the end of the month that is paid.', confirmLabel: 'Stop' }).then((ok) => (ok ? send('stop', {}) : undefined))));
    if (o.can.money && o.charges.some((c) => Number(c.paid) > Number(c.refunded))) buttons.push(button('Record a refund', () => setForm('refund'), 'ghost'));
    if (o.can.work && ['requested', 'quoted', 'awaiting_payment'].includes(o.status)) buttons.push(button('Cancel', () => void ask('cancel', { title: `Cancel ${o.number}?`, message: 'The customer reads why.', label: 'Why', confirmLabel: 'Cancel order', tone: 'danger' }), 'ghost'));
  }
  if (side === 'bookone' && dispute) {
    buttons.push(dispute.status === 'in_mediation' ? button('Decide', () => setForm('decide'), 'primary') : button('Take the dispute', () => send('mediate', {}), 'primary'));
  }
  const f = { send, busy, onCancel: () => setForm(null) };
  const forms: Record<string, ReactNode> = {
    pay: due && o.pay ? <PayForm {...f} o={o} charge={due} /> : null,
    quote: <QuoteForm {...f} o={o} kind="main" />,
    extra: <QuoteForm {...f} o={o} kind="extra" />,
    confirm: <ConfirmPaymentForm {...f} o={o} />,
    refund: <RefundForm {...f} o={o} />,
    access: <AccessForm {...f} o={o} />,
    deliver: <WordsForm {...f} op="deliver" title="Deliver" hint="The customer accepts it or asks for changes" label="What you deliver" submit="Deliver" withFiles />,
    changes: <WordsForm {...f} op="changes" title="Ask for changes" label="What to change" submit="Send" />,
    review: <ReviewForm {...f} />,
    dispute: <DisputeForm {...f} o={o} />,
    dispute_reply: <DisputeReplyForm {...f} o={o} />,
    decide: <DecideForm {...f} />,
  };
  const step = nextStep(o, side);
  const v = o.version;
  const policy = CANCELLATION[v.cancellation];
  return (
    <div className="stack support-ticket" style={{ gap: 16 }}>
      <div className="party-form-top support-top">
        <FormBackLink href={{ customer: '/services/orders', provider: '/hub/services#orders', bookone: '/control-room/marketplace#orders' }[side]} parent="Orders" />
        <div className="support-title">
          <h1>
            {o.number} {o.title}
          </h1>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>
        <div className="screen-tabs-actions service-buttons">{buttons}</div>
      </div>
      {step ? (
        <div className="hub-notice" role="status">
          {step}
        </div>
      ) : null}
      <div className="support-columns">
        <div className="stack" style={{ gap: 16 }}>
          {form ? forms[form] : null}
          <Quotes o={o} send={send} busy={busy} />
          <Money o={o} side={side} send={send} busy={busy} />
          <Disputes o={o} side={side} />
          {o.answers.length ? (
            <section className="ux-card" aria-label="Answers">
              <div className="ux-card-head">
                <h2>{side === 'customer' ? 'Your answers' : 'What the customer needs'}</h2>
              </div>
              <dl className="ux-card-body service-answers">
                {o.answers.map((a, i) => (
                  <div key={i}>
                    <dt>{a.ask}</dt>
                    <dd>{a.answer || '—'}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}
          <Thread o={o} side={side} />
          {side !== 'bookone' || o.dispute ? <Compose send={send} busy={busy} /> : null}
        </div>
        <aside className="ux-card support-facts" aria-label="About this order">
          <dl>
            <dt>{side === 'customer' ? 'Provider' : 'Company'}</dt>
            <dd>{side === 'customer' ? o.provider : o.company}</dd>
            {side === 'bookone' ? (
              <>
                <dt>Provider</dt>
                <dd>{o.provider}</dd>
              </>
            ) : null}
            <dt>Service</dt>
            <dd>
              {o.category} · {SERVICE_KIND[o.kind]?.label ?? o.kind}
            </dd>
            <dt>Placed</dt>
            <dd>{day(o.placedAt)}</dd>
            {o.dueOn && !running ? (
              <>
                <dt>Deliver by</dt>
                <dd>{day(o.dueOn)}</dd>
              </>
            ) : null}
            {o.endsOn ? (
              <>
                <dt>Stops after</dt>
                <dd>{day(o.endsOn)}</dd>
              </>
            ) : null}
            {o.deliveryAddress ? (
              <>
                <dt>Deliver to</dt>
                <dd>{o.deliveryAddress}</dd>
              </>
            ) : null}
            {v.included ? (
              <>
                <dt>Included</dt>
                <dd className="service-lines">{v.included}</dd>
              </>
            ) : null}
            {v.excluded ? (
              <>
                <dt>Not included</dt>
                <dd className="service-lines">{v.excluded}</dd>
              </>
            ) : null}
            <dt>{side === 'customer' ? 'If you cancel' : 'If the customer cancels'}</dt>
            <dd>{v.cancellationText ?? policy?.text}</dd>
            {v.warranty ? (
              <>
                <dt>Warranty</dt>
                <dd className="service-lines">{v.warranty}</dd>
              </>
            ) : null}
            {v.accessJob ? (
              <>
                <dt>Access to the books</dt>
                <dd>
                  {o.access?.status === 'active' ? `${o.access.job}, until ${day(o.access.endsAt)}` : o.access?.status === 'requested' ? (side === 'customer' ? <a href="/company/access">The provider asks: approve it here</a> : `Asked: ${o.access.job}`) : v.accessReason}
                </dd>
              </>
            ) : null}
            {o.review ? (
              <>
                <dt>Review</dt>
                <dd>
                  {o.review.rating} of 5{o.review.body ? `: ${o.review.body}` : ''}
                </dd>
              </>
            ) : null}
            {o.closeReason ? (
              <>
                <dt>Why it ended</dt>
                <dd>{o.closeReason}</dd>
              </>
            ) : null}
            {side === 'bookone' && o.selfOrder ? (
              <>
                <dt>Note</dt>
                <dd>The provider ordered from itself: no review.</dd>
              </>
            ) : null}
          </dl>
          {o.notice ? <p className="muted-line service-notice">{o.notice}</p> : null}
        </aside>
      </div>
    </div>
  );
}
