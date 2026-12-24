'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  issueInvoiceAction,
  setBillingPeriodAction,
  setSubscriptionStatusAction,
  setTrialEndAction,
  startSubscriptionAction,
} from '@/app/actions/platform-billing';
import { SubscriptionHistory } from '@/components/company/subscription-history';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField } from '@/components/ui/text-field';
import {
  OPERATOR_SUBSCRIPTION_STATUSES,
  daysUntil,
  formatPriceText,
  invoiceStatusLabel,
  invoiceStatusTone,
  longDate,
  periodSpan,
  periodLabel,
  productLabel,
  reasonsFor,
  statusNeedsReason,
  subscriptionReasonLabel,
  subscriptionStatusLabel,
  subscriptionStatusMeaning,
  subscriptionStatusTone,
} from '@/lib/billing-words';
import type { SubscriptionDetail } from '@/lib/platform-billing';
import type { PlatformInvoiceRow } from '@/lib/platform-invoices';

type Dialog = 'status' | 'trial' | 'period' | 'start-trial' | 'start-complimentary' | 'invoice' | null;

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' }) : '';

/** Control Room → Companies → {company} → Subscription (P0b, docs/PARTNER_PROGRAMME_DESIGN.md 6.11). */
export function SubscriptionPanel({
  tenantId,
  tenantName,
  subscription,
  invoices = [],
}: {
  tenantId: string;
  tenantName: string;
  subscription: SubscriptionDetail | null;
  invoices?: PlatformInvoiceRow[];
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [status, setStatus] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [period, setPeriod] = useState(subscription?.billingPeriod ?? 'month');
  const [pending, startTransition] = useTransition();

  const sub = subscription;
  const isExtra = Boolean(sub && sub.tenantId !== tenantId);

  function open(next: Dialog) {
    setReason('');
    setNote('');
    setStatus('');
    if (next === 'trial') setEndsOn(sub?.trialEndsAt ? sub.trialEndsAt.slice(0, 10) : '');
    if (next === 'period') setPeriod(sub?.billingPeriod ?? 'month');
    setDialog(next);
  }

  function submit(action: (fd: FormData) => Promise<{ ok: true } | { ok: false; error: string }>, fields: Record<string, string>, done: string) {
    const fd = new FormData();
    for (const [key, value] of Object.entries(fields)) fd.set(key, value);
    startTransition(() => {
      void withFormPending(async () => {
        const result = await action(fd);
        if (!result.ok) {
          pushStatusToast({ kind: 'error', message: result.error });
          return;
        }
        pushStatusToast({ kind: 'success', message: done });
        setDialog(null);
        router.refresh();
      });
    });
  }

  if (!sub) {
    return (
      <div className="party-tab-grid">
        <div className="field field-full">
          <label>Subscription</label>
          <p className="ux-muted" style={{ margin: 0 }}>
            {tenantName} has no BookOne subscription, so everything works and nothing is billed. Start a free trial, or make it
            complimentary (a partner learning company, BookOne&apos;s own, or a customer from before billing).
          </p>
          <div className="cluster" style={{ gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
            <Button variant="primary" type="button" onClick={() => open('start-trial')}>
              Start free trial
            </Button>
            <Button variant="secondary" type="button" onClick={() => open('start-complimentary')}>
              Make complimentary
            </Button>
          </div>
        </div>
        <ConfirmDialog
          open={dialog === 'start-trial'}
          title="Start a free trial?"
          message={`${tenantName} gets the full licence for the trial days set in Billing → Settings, then becomes read-only until it subscribes.`}
          confirmLabel="Start trial"
          busy={pending}
          onCancel={() => setDialog(null)}
          onConfirm={() => submit(startSubscriptionAction, { tenantId, kind: 'trial' }, 'Free trial started')}
        />
        <ConfirmDialog
          open={dialog === 'start-complimentary'}
          title="Make the company complimentary?"
          message={`${tenantName} keeps every module, free of charge, with no end date, until BookOne changes it.`}
          confirmLabel="Make complimentary"
          busy={pending}
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            if (!reason) {
              pushStatusToast({ kind: 'error', message: 'Choose why.' });
              return;
            }
            submit(startSubscriptionAction, { tenantId, kind: 'complimentary', reason, note }, 'Company is complimentary');
          }}
        >
          <ReasonAndNote status="complimentary" reason={reason} setReason={setReason} note={note} setNote={setNote} />
        </ConfirmDialog>
      </div>
    );
  }

  if (isExtra) {
    return (
      <div className="party-tab-grid">
        <div className="field field-full">
          <label>Subscription</label>
          <div className="cluster" style={{ gap: 10 }}>
            <Badge tone={subscriptionStatusTone(sub.status)}>{subscriptionStatusLabel(sub.status)}</Badge>
            <span>
              Extra company on{' '}
              <Link href={`/control-room/companies/${sub.tenantId}#subscription`}>{sub.tenantName}</Link>
              &apos;s licence
            </span>
          </div>
          <small style={{ color: 'var(--ink-soft)', display: 'block', marginTop: 8 }}>
            It follows that subscription: change the status, trial or billing on {sub.tenantName}.
          </small>
        </div>
      </div>
    );
  }

  const left = sub.status === 'trial' ? daysUntil(sub.trialEndsAt) : null;
  const statuses = OPERATOR_SUBSCRIPTION_STATUSES.filter((s) => s !== sub.status);
  const extras = sub.items.filter((i) => i.productCode === 'extra_company');

  return (
    <div className="party-tab-grid">
      <div className="field field-full">
        <label>Status</label>
        <div className="cluster" style={{ gap: 10, flexWrap: 'wrap' }}>
          <Badge tone={subscriptionStatusTone(sub.status)}>{subscriptionStatusLabel(sub.status)}</Badge>
          <span>{subscriptionStatusMeaning(sub.status)}</span>
        </div>
        {sub.reason || sub.note ? (
          <small style={{ color: 'var(--ink-soft)', display: 'block', marginTop: 6 }}>
            {subscriptionReasonLabel(sub.reason)}
            {sub.note ? `${sub.reason ? ' · ' : ''}${sub.note}` : ''}
          </small>
        ) : null}
        <div className="cluster" style={{ gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
          <Button variant="primary" type="button" onClick={() => open('status')}>
            Change status
          </Button>
          {sub.status === 'trial' ? (
            <Button variant="secondary" type="button" onClick={() => open('trial')}>
              Extend trial
            </Button>
          ) : null}
          {!sub.reseller ? (
            <Button variant="secondary" type="button" onClick={() => open('period')}>
              Billing period
            </Button>
          ) : null}
        </div>
      </div>

      <div className="field">
        <label>{sub.status === 'trial' ? 'Trial ends' : 'Started'}</label>
        <div>
          {sub.status === 'trial'
            ? `${day(sub.trialEndsAt)}${left !== null ? (left > 1 ? ` · ${left} days left` : left >= 0 ? ' · ends today' : ' · ended') : ''}`
            : day(sub.createdAt)}
        </div>
      </div>
      <div className="field">
        <label>Billing</label>
        <div>
          {sub.reseller ? `Through ${sub.reseller.name} (reseller), on its wholesale invoice` : sub.status === 'complimentary' ? 'Not billed (complimentary)' : sub.billingPeriod === 'year' ? 'Yearly' : 'Monthly'}
          {!sub.reseller && sub.status !== 'complimentary' && sub.licencePrice ? ` · licence ${formatPriceText(sub.licencePrice.amount)} ${periodLabel(sub.licencePrice.period)} before VAT` : ''}
        </div>
      </div>

      <div className="field field-full">
        <label>Extra companies</label>
        {extras.length === 0 ? (
          <small style={{ color: 'var(--ink-soft)' }}>None. A company the owner adds from this one goes here.</small>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Add-on</th>
                  <th>From</th>
                  <th>Until</th>
                  <th className="th-num">Price</th>
                </tr>
              </thead>
              <tbody>
                {extras.map((i) => (
                  <tr key={i.id}>
                    <td className="asset-wrap">
                      {i.relatedTenantId ? <Link href={`/control-room/companies/${i.relatedTenantId}`}>{i.relatedTenantName}</Link> : '—'}
                    </td>
                    <td>{productLabel(i.productCode)}</td>
                    <td>{day(i.startsAt)}</td>
                    <td>{i.endsAt ? day(i.endsAt) : 'Open'}</td>
                    <td className="td-num">{i.price ? formatPriceText(i.price) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="field field-full">
        <label>BookOne invoices</label>
        {invoices.length === 0 ? (
          <small style={{ color: 'var(--ink-soft)' }}>
            {sub.status === 'complimentary' ? 'None: a complimentary company is not invoiced.' : sub.reseller ? 'None: its reseller is invoiced.' : 'None yet.'}
          </small>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Period</th>
                  <th>Due</th>
                  <th className="th-num">Total</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <Link href={`/control-room/billing/invoices/${i.id}`}>{i.documentNumber}</Link>
                    </td>
                    <td className="asset-wrap">{i.kind === 'ai_credits' ? 'AI credits' : periodSpan(i.periodStart, i.periodEnd) || '—'}</td>
                    <td className="billing-nowrap">{longDate(i.dueDate)}</td>
                    <td className="td-num billing-nowrap">{formatPriceText(i.total)}</td>
                    <td>
                      <Badge tone={invoiceStatusTone(i.status, i.daysOverdue)}>{invoiceStatusLabel(i.status, i.daysOverdue, i.paidAmount)}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!sub.reseller && sub.status !== 'complimentary' && sub.status !== 'cancelled' ? (
          <div className="cluster" style={{ gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
            <Button variant="secondary" type="button" onClick={() => open('invoice')}>
              Issue invoice now
            </Button>
          </div>
        ) : null}
      </div>

      <div className="field field-full">
        <label>History</label>
        <SubscriptionHistory rows={sub.history} showActor />
      </div>

      <ConfirmDialog
        open={dialog === 'invoice'}
        title="Issue an invoice now?"
        message={`BookOne posts a sales invoice to ${tenantName} in the billing company for the next ${sub.billingPeriod === 'year' ? 'year' : 'month'} not yet invoiced (from today, or from the end of the last invoiced period): the licence and every open add-on at the public price on its first day. Paying it makes the subscription active.`}
        confirmLabel="Issue invoice"
        tone="primary"
        busy={pending}
        onCancel={() => setDialog(null)}
        onConfirm={() => submit(issueInvoiceAction, { subscriptionId: sub.id }, 'Invoice issued')}
      />

      <ConfirmDialog
        open={dialog === 'status'}
        title="Change the subscription status?"
        message={`${tenantName}${extras.length ? ` and its ${extras.length} extra ${extras.length === 1 ? 'company' : 'companies'}` : ''} follow this status straight away.`}
        confirmLabel="Change status"
        tone={status === 'suspended' || status === 'cancelled' ? 'danger' : status === 'read_only' || status === 'paused' ? 'warning' : 'primary'}
        busy={pending}
        onCancel={() => setDialog(null)}
        onConfirm={() => {
          if (!status) return pushStatusToast({ kind: 'error', message: 'Choose a status.' });
          if (statusNeedsReason(status) && !reason) return pushStatusToast({ kind: 'error', message: 'Choose why.' });
          submit(setSubscriptionStatusAction, { subscriptionId: sub.id, status, reason, note }, `Subscription is ${subscriptionStatusLabel(status).toLowerCase()}`);
        }}
      >
        <div className="stack" style={{ gap: 12, marginTop: 12 }}>
          <SelectField
            id="subscription-status"
            label="New status"
            value={status}
            onChange={(v) => {
              setStatus(v);
              setReason('');
            }}
            required
            placeholder="Choose a status…"
            options={statuses.map((s) => ({ value: s, label: subscriptionStatusLabel(s) }))}
            help={status ? subscriptionStatusMeaning(status) : undefined}
          />
          {status ? <ReasonAndNote status={status} reason={reason} setReason={setReason} note={note} setNote={setNote} /> : null}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'trial'}
        title="Extend the trial?"
        message="The trial ends at the end of the day you choose (Sri Lanka time)."
        confirmLabel="Extend trial"
        busy={pending}
        onCancel={() => setDialog(null)}
        onConfirm={() => {
          if (!endsOn) return pushStatusToast({ kind: 'error', message: 'Choose the day the trial ends.' });
          submit(setTrialEndAction, { subscriptionId: sub.id, endsOn }, 'Trial extended');
        }}
      >
        <div className="stack" style={{ gap: 12, marginTop: 12 }}>
          <DateField id="subscription-trial-end" label="Trial ends on" value={endsOn} onChange={setEndsOn} required />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'period'}
        title="Change the billing period?"
        message="Yearly is ten times the monthly price (two months free). It is used for invoices once billing starts."
        confirmLabel="Save"
        busy={pending}
        onCancel={() => setDialog(null)}
        onConfirm={() => submit(setBillingPeriodAction, { subscriptionId: sub.id, period }, 'Billing period saved')}
      >
        <div className="stack" style={{ gap: 12, marginTop: 12 }}>
          <SelectField
            id="subscription-period"
            label="Billed"
            value={period}
            onChange={setPeriod}
            options={[
              { value: 'month', label: 'Monthly' },
              { value: 'year', label: 'Yearly' },
            ]}
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}

function ReasonAndNote({
  status,
  reason,
  setReason,
  note,
  setNote,
}: {
  status: string;
  reason: string;
  setReason: (v: string) => void;
  note: string;
  setNote: (v: string) => void;
}) {
  const reasons = reasonsFor(status);
  return (
    <>
      {reasons.length ? (
        <SelectField
          id="subscription-reason"
          label="Why"
          value={reason}
          onChange={setReason}
          required
          placeholder="Choose a reason…"
          options={reasons.map((r) => ({ value: r, label: subscriptionReasonLabel(r) }))}
        />
      ) : null}
      <TextAreaField
        id="subscription-note"
        label={status === 'complimentary' || status === 'active' ? 'Note (optional)' : 'Note (shown to the company)'}
        value={note}
        maxLength={500}
        rows={2}
        onChange={(e) => setNote(e.target.value)}
        help={status === 'complimentary' ? 'For example, the partner it is for.' : undefined}
      />
    </>
  );
}
