'use client';

import { useState, type ReactNode } from 'react';
import { DISPUTE_OUTCOME, DISPUTE_REASON } from '@bookone/partners';
import { payByCardAction } from '@/app/actions/marketplace';
import { TicketFiles } from '@/components/support/ticket-files';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';
import { formatPriceText } from '@/lib/billing-words';
import type { Charge, OrderDetail } from '@/lib/service-orders';
import { addDays, sriLankaToday } from '@/lib/sri-lanka-day';

/** The forms of a marketplace order. Each sends one step (`op`) of app/actions/marketplace.ts → orderAction. */
export type Send = (op: string, values: Record<string, string>, files?: File[]) => void;
type FormProps = { send: Send; busy: boolean; onCancel: () => void };

export const chargeName = (o: OrderDetail, c: Charge) => (c.kind === 'month' ? `Month ${o.charges.filter((x) => x.kind === 'month' && x.seq <= c.seq).length}` : c.kind === 'extra' ? 'Extra work' : 'The service');
const today = sriLankaToday;

function Card({ title, hint, submit, disabled, busy, onCancel, onSubmit, children }: { title: string; hint?: string; submit: string; disabled?: boolean; busy: boolean; onCancel: () => void; onSubmit: () => void; children: ReactNode }) {
  return (
    <form
      className="ux-card"
      aria-label={title}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="ux-card-head">
        <h2>{title}</h2>
        {hint ? <span>{hint}</span> : null}
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        {children}
        <div className="support-actions">
          <Button variant="ghost" type="button" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || disabled}>
            {submit}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function QuoteForm({ o, kind, ...f }: FormProps & { o: OrderDetail; kind: 'main' | 'extra' }) {
  const [lines, setLines] = useState([{ description: '', amount: '' }]);
  const [validUntil, setValidUntil] = useState(addDays(sriLankaToday(), 14));
  const [deliveryOn, setDeliveryOn] = useState('');
  const [note, setNote] = useState('');
  const set = (i: number, k: 'description' | 'amount', v: string) => setLines(lines.map((l, n) => (n === i ? { ...l, [k]: v } : l)));
  const sum = lines.reduce((n, l) => n + (Number(l.amount.replace(/,/g, '')) || 0), 0);
  return (
    <Card {...f} title={kind === 'extra' ? 'Quote extra work' : 'Send a quote'} hint={o.version.vatRateBp ? `VAT ${o.version.vatRateBp / 100}% is added` : 'No VAT is added'} submit="Send quote" disabled={!(sum > 0)} onSubmit={() => f.send('quote', { kind, lines: JSON.stringify(lines), validUntil, deliveryOn, note })}>
      {lines.map((l, i) => (
        <div key={i} className="service-line">
          <TextField id={`quote-what-${i}`} label="What" value={l.description} onChange={(e) => set(i, 'description', e.target.value)} maxLength={300} />
          <TextField id={`quote-amount-${i}`} label="Amount before VAT" inputMode="decimal" value={l.amount} onChange={(e) => set(i, 'amount', e.target.value)} maxLength={16} />
        </div>
      ))}
      <div className="service-line-add">
        <Button variant="ghost" type="button" onClick={() => setLines([...lines, { description: '', amount: '' }])} disabled={lines.length >= 20}>
          Add a line
        </Button>
        <span className="muted-line">Together {formatPriceText(sum.toFixed(2))} before VAT</span>
      </div>
      <div className="hub-grid">
        <DateField id="quote-valid" label="Valid until" value={validUntil} onChange={setValidUntil} min={today()} />
        <DateField id="quote-delivery" label="Delivered by (optional)" value={deliveryOn} onChange={setDeliveryOn} min={today()} allowBlank />
      </div>
      <TextAreaField id="quote-note" label="Note to the customer (optional)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} />
    </Card>
  );
}

/** The customer pays the provider: on the provider's own PayHere page, or to its bank account. */
export function PayForm({ o, charge, ...f }: FormProps & { o: OrderDetail; charge: Charge }) {
  const pay = o.pay!;
  const [how, setHow] = useState(pay.gateway ? 'card' : 'bank');
  const [who, setWho] = useState({ firstName: '', lastName: '', phone: '', address: '', city: '' });
  const [files, setFiles] = useState<File[]>([]);
  const field = (k: keyof typeof who, label: string, auto: string) => <TextField id={`pay-${k}`} label={label} value={who[k]} onChange={(e) => setWho({ ...who, [k]: e.target.value })} maxLength={200} autoComplete={auto} />;
  async function card() {
    await withFormPending(async () => {
      const fd = new FormData();
      for (const [k, v] of Object.entries({ ...who, orderId: o.id, chargeId: charge.id })) fd.set(k, v);
      const r = await payByCardAction(fd);
      if (!r.ok) return pushStatusToast({ kind: 'error', message: r.error });
      const form = document.createElement('form');
      form.method = 'post';
      form.action = r.url;
      for (const [k, v] of Object.entries(r.fields)) {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = k;
        input.value = v;
        form.append(input);
      }
      document.body.append(form);
      form.submit();
    });
  }
  return (
    <Card
      {...f}
      title={`Pay ${formatPriceText(charge.left)}`}
      hint={`To ${o.provider}, not to BookOne`}
      submit={how === 'card' ? 'Go to the payment page' : 'Send the slip'}
      disabled={how === 'bank' && files.length === 0}
      onSubmit={() => (how === 'card' ? void card() : f.send('slip', { body: '' }, files))}
    >
      {pay.gateway && pay.bank ? (
        <SelectField
          id="pay-how"
          label="How"
          value={how}
          onChange={setHow}
          options={[
            { value: 'card', label: 'Card or wallet', description: 'On the provider’s PayHere page' },
            { value: 'bank', label: 'Bank transfer', description: 'To the provider’s account' },
          ]}
        />
      ) : null}
      {how === 'card' && pay.gateway ? (
        <>
          <p className="muted-line">PayHere asks for these. You type the card number on its page, never in BookOne.</p>
          <div className="hub-grid">
            {field('firstName', 'First name', 'given-name')}
            {field('lastName', 'Last name', 'family-name')}
            {field('phone', 'Phone', 'tel')}
            {field('address', 'Address', 'street-address')}
            {field('city', 'City', 'address-level2')}
          </div>
        </>
      ) : pay.bank ? (
        <>
          <dl className="service-bank">
            <dt>Bank</dt>
            <dd>
              {pay.bank.bankName}, {pay.bank.branch}
            </dd>
            <dt>Account name</dt>
            <dd>{pay.bank.accountName}</dd>
            <dt>Account number</dt>
            <dd>{pay.bank.accountNo}</dd>
            <dt>Reference</dt>
            <dd>{o.number}</dd>
          </dl>
          <TicketFiles id="pay-slip" files={files} onPick={setFiles} />
        </>
      ) : (
        <p>The provider has no way to be paid now. Send it a message.</p>
      )}
    </Card>
  );
}

export function ConfirmPaymentForm({ o, ...f }: FormProps & { o: OrderDetail }) {
  const due = o.charges.filter((c) => c.status === 'due');
  const [chargeId, setChargeId] = useState(due[0]?.id ?? '');
  const [method, setMethod] = useState('bank_transfer');
  const [amount, setAmount] = useState(due[0]?.left ?? '');
  const [paidOn, setPaidOn] = useState(today());
  const [reference, setReference] = useState('');
  const [code, setCode] = useState('');
  return (
    <Card {...f} title="Confirm a payment" hint="Only when the money is in your account" submit="Confirm" disabled={!amount.trim() || !reference.trim() || !code.trim()} onSubmit={() => f.send('confirm_payment', { chargeId, method, amount, paidOn, reference, code })}>
      <div className="hub-grid">
        {due.length > 1 ? (
          <SelectField
            id="confirm-charge"
            label="For"
            value={chargeId}
            onChange={(id) => {
              setChargeId(id);
              setAmount(due.find((c) => c.id === id)?.left ?? '');
            }}
            options={due.map((c) => ({ value: c.id, label: `${chargeName(o, c)}, ${formatPriceText(c.left)}` }))}
          />
        ) : null}
        <SelectField
          id="confirm-method"
          label="How it came"
          value={method}
          onChange={setMethod}
          options={[
            { value: 'bank_transfer', label: 'Bank transfer' },
            { value: 'gateway', label: 'Payment gateway' },
          ]}
        />
        <TextField id="confirm-amount" label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} maxLength={16} />
        <DateField id="confirm-on" label="Arrived on" value={paidOn} onChange={setPaidOn} max={today()} />
        <TextField id="confirm-ref" label={method === 'gateway' ? 'Payment number at the gateway' : 'Reference on your statement'} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
        <TextField id="confirm-code" label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={20} />
      </div>
    </Card>
  );
}

export function RefundForm({ o, ...f }: FormProps & { o: OrderDetail }) {
  const able = o.charges.filter((c) => Number(c.paid) > Number(c.refunded));
  const [chargeId, setChargeId] = useState((able.find((c) => c.tooMuch) ?? able[0])?.id ?? '');
  const c = able.find((x) => x.id === chargeId);
  const [kind, setKind] = useState(c?.tooMuch ? 'overpaid' : 'refund');
  const [amount, setAmount] = useState(c?.tooMuch ?? '');
  const [method, setMethod] = useState('bank_transfer');
  const [refundedOn, setRefundedOn] = useState(today());
  const [reference, setReference] = useState('');
  const [body, setBody] = useState('');
  return (
    <Card {...f} title="Record a refund" hint="Pay it back first, then record it here" submit="Record refund" disabled={!amount.trim() || !reference.trim()} onSubmit={() => f.send('refund', { chargeId, kind, amount, method, refundedOn, reference, body })}>
      <div className="hub-grid">
        {able.length > 1 ? <SelectField id="refund-charge" label="Of" value={chargeId} onChange={setChargeId} options={able.map((x) => ({ value: x.id, label: `${chargeName(o, x)}, paid ${formatPriceText(x.paid)}` }))} /> : null}
        {c?.tooMuch ? (
          <SelectField
            id="refund-kind"
            label="What it is"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'overpaid', label: `Paid too much: ${formatPriceText(c.tooMuch)}` },
              { value: 'refund', label: 'A refund of the price' },
            ]}
          />
        ) : null}
        <TextField id="refund-amount" label="Amount, with VAT" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} maxLength={16} />
        <SelectField
          id="refund-method"
          label="How"
          value={method}
          onChange={setMethod}
          options={[
            { value: 'bank_transfer', label: 'Bank transfer' },
            { value: 'gateway', label: 'Payment gateway' },
          ]}
        />
        <DateField id="refund-on" label="Paid back on" value={refundedOn} onChange={setRefundedOn} max={today()} />
        <TextField id="refund-ref" label="Reference" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
      </div>
      <TextField id="refund-why" label="Why (optional)" value={body} onChange={(e) => setBody(e.target.value)} maxLength={500} help="BookOne gives you back its fee on the refunded part." />
    </Card>
  );
}

export function WordsForm({ op, title, hint, label, submit, withFiles = false, extra, ...f }: FormProps & { op: string; title: string; hint?: string; label: string; submit: string; withFiles?: boolean; extra?: Record<string, string> }) {
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  return (
    <Card {...f} title={title} hint={hint} submit={submit} disabled={!body.trim()} onSubmit={() => f.send(op, { ...extra, body }, files)}>
      <TextAreaField id={`${op}-body`} label={label} value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={8000} />
      {withFiles ? <TicketFiles id={`${op}-files`} files={files} onPick={setFiles} /> : null}
    </Card>
  );
}

export function AccessForm({ o, ...f }: FormProps & { o: OrderDetail }) {
  const wanted = o.jobs.find((j) => (j.templateKey ?? j.slug) === o.version.accessJob) ?? o.jobs[0];
  const [roleId, setRoleId] = useState(wanted?.id ?? '');
  const [days, setDays] = useState('30');
  const [body, setBody] = useState(o.version.accessReason ?? '');
  return (
    <Card {...f} title="Ask for access to the books" hint="It ends a few days after the order is accepted" submit="Ask" disabled={!roleId || !body.trim()} onSubmit={() => f.send('access', { roleId, days, body })}>
      <div className="hub-grid">
        <SelectField id="order-job" label="Job" value={roleId} onChange={setRoleId} options={o.jobs.map((j) => ({ value: j.id, label: j.name, description: j.sensitive ? 'Can change team, settings, banking or payments' : j.write ? 'Can add and change entries' : 'Can only look' }))} help="Ask for the least you need." />
        <SelectField id="order-days" label="For" value={days} onChange={setDays} options={[7, 14, 30, 37].map((d) => ({ value: String(d), label: `${d} days` }))} />
      </div>
      <TextField id="order-why" label="What you need it for" value={body} onChange={(e) => setBody(e.target.value)} maxLength={500} />
    </Card>
  );
}

export function ReviewForm({ ...f }: FormProps) {
  const [rating, setRating] = useState('5');
  const [again, setAgain] = useState('yes');
  const [body, setBody] = useState('');
  return (
    <Card {...f} title="How was the service?" hint="Other companies read it, without your company’s name" submit="Send review" onSubmit={() => f.send('review', { rating, again, body })}>
      <div className="hub-grid">
        <SelectField id="review-stars" label="Stars" value={rating} onChange={setRating} options={['5 · Very good', '4 · Good', '3 · All right', '2 · Poor', '1 · Very poor'].map((label) => ({ value: label[0]!, label }))} />
        <SelectField
          id="review-again"
          label="Would you order again?"
          value={again}
          onChange={setAgain}
          options={[
            { value: 'yes', label: 'Yes' },
            { value: 'no', label: 'No' },
          ]}
        />
      </div>
      <TextAreaField id="review-body" label="A few words (optional)" value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={2000} help="Do not write names or anything private." />
    </Card>
  );
}

const Agree = ({ agree, set }: { agree: boolean; set: (v: boolean) => void }) => (
  <div className="support-checks">
    <label>
      <input type="checkbox" checked={agree} onChange={(e) => set(e.target.checked)} /> BookOne may read this order’s messages to settle it
    </label>
  </div>
);

export function DisputeForm({ o, ...f }: FormProps & { o: OrderDetail }) {
  const [reason, setReason] = useState('not_delivered');
  const [body, setBody] = useState('');
  const [agree, setAgree] = useState(!o.confidential);
  return (
    <Card {...f} title="Open a dispute" hint="Write to the provider first: most problems end there" submit="Open dispute" disabled={body.trim().length < 20} onSubmit={() => f.send('dispute', { reason, body, agree: agree ? 'yes' : 'no' })}>
      <SelectField id="dispute-reason" label="What is wrong" value={reason} onChange={setReason} options={Object.entries(DISPUTE_REASON).map(([value, label]) => ({ value, label }))} />
      <TextAreaField id="dispute-body" label="What happened, and what you want" value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={4000} help="BookOne does not hold your money. It decides what the provider has to do." />
      {o.confidential ? <Agree agree={agree} set={setAgree} /> : null}
    </Card>
  );
}

export function DisputeReplyForm({ o, ...f }: FormProps & { o: OrderDetail }) {
  const [body, setBody] = useState('');
  const [agree, setAgree] = useState(!o.confidential);
  return (
    <Card {...f} title="Answer the dispute" submit="Send answer" disabled={body.trim().length < 10} onSubmit={() => f.send('dispute_reply', { body, agree: agree ? 'yes' : 'no' })}>
      <TextAreaField id="dispute-reply" label="Your answer" value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={4000} />
      {o.confidential ? <Agree agree={agree} set={setAgree} /> : null}
    </Card>
  );
}

export function DecideForm({ ...f }: FormProps) {
  const [outcome, setOutcome] = useState('redo');
  const [body, setBody] = useState('');
  return (
    <Card {...f} title="Decide the dispute" hint="Both sides read this" submit="Decide" disabled={body.trim().length < 10} onSubmit={() => f.send('decide', { outcome, body })}>
      <SelectField id="decide-outcome" label="Outcome" value={outcome} onChange={setOutcome} options={Object.entries(DISPUTE_OUTCOME).map(([value, label]) => ({ value, label }))} />
      <TextAreaField id="decide-note" label="Why, and by when" value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={2000} />
    </Card>
  );
}
