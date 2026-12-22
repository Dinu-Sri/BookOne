'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import {
  addPriceAction,
  issueResellerInvoicesAction,
  markPaymentClearedAction,
  recordPaymentAction,
  recordResellerPaymentAction,
  saveBillingSettingsAction,
  saveInvoiceSettingsAction,
  saveResellerSettingsAction,
  voidInvoiceAction,
  voidResellerInvoiceAction,
} from '@/app/actions/platform-billing';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { AmountField, SearchField, TextAreaField, TextField } from '@/components/ui/text-field';
import {
  PAYMENT_METHODS,
  SUBSCRIPTION_STATUSES,
  audienceLabel,
  daysUntil,
  dunningStepLabel,
  formatPriceText,
  invoiceStatusLabel,
  invoiceStatusTone,
  longDate,
  paymentKindLabel,
  paymentMethodLabel,
  periodSpan,
  periodLabel,
  productLabel,
  subscriptionStatusLabel,
  subscriptionStatusTone,
} from '@/lib/billing-words';
import type { BillingSettings, PriceRow, SubscriptionListRow } from '@/lib/platform-billing';
import type { BillingCompanyOption, InvoiceSettings, PlatformInvoiceRow, PlatformPaymentRow, ResellerSettings } from '@/lib/platform-invoices';

type Result = { ok: true } | { ok: false; error: string };

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' }) : '';

function useSubmit() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  function submit(action: (fd: FormData) => Promise<Result>, fd: FormData, done: string, after?: () => void) {
    startTransition(() => {
      void withFormPending(async () => {
        const result = await action(fd);
        if (!result.ok) {
          pushStatusToast({ kind: 'error', message: result.error });
          return;
        }
        pushStatusToast({ kind: 'success', message: done });
        after?.();
        router.refresh();
      });
    });
  }
  return { pending, submit };
}

/** Every company and its subscription; filter by status, search by name. */
export function BillingSubscriptions({ rows }: { rows: SubscriptionListRow[] }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (q && !r.name.toLowerCase().includes(q) && !r.slug.toLowerCase().includes(q)) return false;
      if (!filter) return true;
      if (filter === 'none') return !r.status;
      if (filter === 'extra') return Boolean(r.extraOf);
      if (filter === 'reseller') return Boolean(r.reseller) && !r.extraOf;
      if (filter === 'ending') return r.status === 'trial' && (daysUntil(r.trialEndsAt) ?? 99) <= 7;
      return r.status === filter && !r.extraOf;
    });
  }, [rows, query, filter]);

  const count = (fn: (r: SubscriptionListRow) => boolean) => rows.filter(fn).length;
  const options = [
    { value: '', label: `All companies (${rows.length})` },
    { value: 'ending', label: `Trial ends within 7 days (${count((r) => r.status === 'trial' && (daysUntil(r.trialEndsAt) ?? 99) <= 7)})` },
    { value: 'none', label: `No subscription (${count((r) => !r.status)})` },
    ...SUBSCRIPTION_STATUSES.map((s) => ({
      value: s,
      label: `${subscriptionStatusLabel(s)} (${count((r) => r.status === s && !r.extraOf)})`,
    })),
    { value: 'reseller', label: `Billed by a reseller (${count((r) => Boolean(r.reseller) && !r.extraOf)})` },
    { value: 'extra', label: `Extra companies (${count((r) => Boolean(r.extraOf))})` },
  ];

  return (
    <section className="ux-card">
      <div className="ux-card-head">
        <h2>Subscriptions</h2>
        <span>{shown.length === rows.length ? `${rows.length} companies` : `${shown.length} of ${rows.length}`}</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <div className="ux-filter-row">
          <SearchField id="billing-search" label="Search" showLabel className="cr-billing-search" value={query} onChange={setQuery} placeholder="Search by company…" />
          <SelectField id="billing-filter" label="Show" value={filter} onChange={setFilter} options={options} placeholder="All companies" />
        </div>
        {shown.length === 0 ? (
          <div className="ux-empty">
            <p>No company matches. Clear the search or choose All companies.</p>
          </div>
        ) : (
          <PagedTable
            className="table"
            head={
              <tr>
                <th>Company</th>
                <th>Subscription</th>
                <th>Trial ends</th>
                <th>Billed</th>
                <th>Changed</th>
              </tr>
            }
            rows={shown.map((r) => {
              const left = r.status === 'trial' ? daysUntil(r.trialEndsAt) : null;
              return (
                <tr key={r.tenantId}>
                  <td className="asset-wrap">
                    <Link href={`/control-room/companies/${r.tenantId}#subscription`}>{r.name}</Link>
                    {r.companyStatus !== 'active' ? <small className="ux-muted"> · company {r.companyStatus.replace('_', '-')}</small> : null}
                  </td>
                  <td className="asset-wrap">
                    {r.status ? (
                      <Badge tone={subscriptionStatusTone(r.status)}>{subscriptionStatusLabel(r.status)}</Badge>
                    ) : (
                      <Badge tone="warning">No subscription</Badge>
                    )}
                    {r.extraOf ? <small className="ux-muted"> on {r.extraOf.name}</small> : null}
                  </td>
                  <td>
                    {r.status === 'trial' && r.trialEndsAt ? (
                      <>
                        {day(r.trialEndsAt)}
                        {left !== null && left <= 7 ? <small className="ux-muted"> · {left <= 1 ? 'today' : `${left} days`}</small> : null}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{r.reseller && !r.extraOf ? `Through ${r.reseller}` : r.extraOf || !r.billingPeriod || r.status === 'complimentary' ? '—' : r.billingPeriod === 'year' ? 'Yearly' : 'Monthly'}</td>
                  <td>{day(r.statusChangedAt) || '—'}</td>
                </tr>
              );
            })}
          />
        )}
      </div>
    </section>
  );
}

const PRODUCTS = ['licence', 'extra_company', 'extra_website', 'ai_pack_small', 'ai_pack_medium', 'ai_pack_large'];
const isPack = (code: string) => code.startsWith('ai_pack_');

/** The licence and add-on prices: what applies today, what is coming, and every earlier version. Prices are never edited. */
export function BillingPrices({ prices }: { prices: PriceRow[] }) {
  const { pending, submit } = useSubmit();
  const [showPast, setShowPast] = useState(false);
  const [product, setProduct] = useState('licence');
  const [audience, setAudience] = useState('public');
  const [period, setPeriod] = useState('month');
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState('');
  const [note, setNote] = useState('');

  const visible = prices.filter((p) => showPast || p.standing !== 'past');
  const past = prices.filter((p) => p.standing === 'past').length;

  function onProduct(next: string) {
    setProduct(next);
    if (isPack(next)) {
      setAudience('public');
      setPeriod('once');
    } else if (period === 'once') setPeriod('month');
  }

  function save() {
    const fd = new FormData();
    fd.set('productCode', product);
    fd.set('audience', audience);
    fd.set('period', period);
    fd.set('amount', amount);
    fd.set('effectiveFrom', from);
    fd.set('note', note);
    submit(addPriceAction, fd, 'Price added', () => {
      setAmount('');
      setNote('');
    });
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="ux-card">
        <div className="ux-card-head">
          <h2>Prices</h2>
          <span>In LKR, before VAT. A change is a new price from a date; earlier prices are kept.</span>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <PagedTable
            className="table"
            head={
              <tr>
                <th>Product</th>
                <th>For</th>
                <th>Period</th>
                <th className="th-num">Price</th>
                <th>From</th>
                <th>Standing</th>
              </tr>
            }
            rows={visible.map((p) => (
              <tr key={p.id}>
                <td className="asset-wrap">
                  {productLabel(p.productCode)}
                  {p.note ? <small className="ux-muted"> · {p.note}</small> : null}
                </td>
                <td>{audienceLabel(p.audience)}</td>
                <td>{periodLabel(p.period)}</td>
                <td className="td-num">{formatPriceText(p.amount)}</td>
                <td>{day(p.effectiveFrom)}</td>
                <td>
                  <Badge tone={p.standing === 'current' ? 'success' : p.standing === 'upcoming' ? 'info' : 'neutral'}>
                    {p.standing === 'current' ? 'Current' : p.standing === 'upcoming' ? 'Upcoming' : 'Earlier'}
                  </Badge>
                </td>
              </tr>
            ))}
            extra={
              past > 0 ? (
                <Button variant="ghost" type="button" onClick={() => setShowPast((v) => !v)}>
                  {showPast ? 'Hide earlier prices' : `Show earlier prices (${past})`}
                </Button>
              ) : undefined
            }
          />
        </div>
      </section>

      <section className="ux-card">
        <div className="ux-card-head">
          <h2>New price</h2>
          <span>Takes effect on the date you choose, never earlier than the current price</span>
        </div>
        <div className="ux-card-body">
          <div className="cr-billing-grid">
            <SelectField
              id="price-product"
              label="Product"
              value={product}
              onChange={onProduct}
              options={PRODUCTS.map((c) => ({ value: c, label: productLabel(c) }))}
            />
            <SelectField
              id="price-audience"
              label="For"
              value={audience}
              onChange={setAudience}
              disabled={isPack(product)}
              disabledReason="AI credits are sold by BookOne only, at one price."
              options={[
                { value: 'public', label: audienceLabel('public') },
                { value: 'wholesale', label: audienceLabel('wholesale') },
              ]}
            />
            <SelectField
              id="price-period"
              label="Period"
              value={period}
              onChange={setPeriod}
              disabled={isPack(product)}
              disabledReason="AI credit packs are bought once."
              options={
                isPack(product)
                  ? [{ value: 'once', label: periodLabel('once') }]
                  : [
                      { value: 'month', label: periodLabel('month') },
                      { value: 'year', label: periodLabel('year') },
                    ]
              }
            />
            <AmountField id="price-amount" label="Price" currency="LKR" value={amount} onChange={(e) => setAmount(e.target.value)} required placeholder="7500.00" />
            <DateField id="price-from" label="From" value={from} onChange={setFrom} required />
            <TextField id="price-note" label="Note (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="For example, the 2027 price review" />
          </div>
          <div className="cr-billing-actions">
            <Button variant="primary" type="button" disabled={pending || !amount || !from} onClick={save}>
              {pending ? 'Saving…' : 'Add price'}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

/** Trial length and the VAT rate added to BookOne's prices. */
export function BillingSettingsForm({ settings }: { settings: BillingSettings }) {
  const { pending, submit } = useSubmit();
  const [trialDays, setTrialDays] = useState(String(settings.trialDays));
  const whole = Math.trunc(settings.vatRateBp / 100);
  const cents = settings.vatRateBp % 100;
  const [vat, setVat] = useState(cents ? `${whole}.${String(cents).padStart(2, '0')}` : String(whole));

  function save() {
    const fd = new FormData();
    fd.set('trialDays', trialDays);
    fd.set('vatPercent', vat);
    submit(saveBillingSettingsAction, fd, 'Billing settings saved');
  }

  return (
    <section className="ux-card">
      <div className="ux-card-head">
        <h2>Settings</h2>
        <span>For new trials and BookOne&apos;s prices</span>
      </div>
      <div className="ux-card-body">
        <div className="cr-billing-grid">
          <TextField
            id="billing-trial-days"
            label="Free trial (days)"
            inputMode="numeric"
            value={trialDays}
            onChange={(e) => setTrialDays(e.target.value.replace(/\D/g, '').slice(0, 3))}
            help="For companies that sign up from now on. Trials already running keep their end date."
          />
          <TextField
            id="billing-vat"
            label="VAT on BookOne's prices (%)"
            inputMode="decimal"
            value={vat}
            onChange={(e) => setVat(e.target.value)}
            help="Shown as “+ VAT” with prices, and charged on invoices once billing starts."
          />
        </div>
        <div className="cr-billing-actions">
          <Button variant="primary" type="button" disabled={pending} onClick={save}>
            {pending ? 'Saving…' : 'Save settings'}
          </Button>
        </div>
      </div>
    </section>
  );
}

// ---------- BookOne invoices and payments (P0c) ----------

const todayInColombo = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' });
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Every BookOne invoice: record a payment, void an unpaid one, see what dunning did. */
type InvoiceRow = Omit<PlatformInvoiceRow, 'subscriptionId' | 'tenantId'> & { tenantId?: string };

/** BookOne's invoices to companies, or its wholesale invoices to resellers (`wholesale`, design 11.9): the same work. */
export function BillingInvoices({ invoices, payments, billingReady, wholesale }: { invoices: InvoiceRow[]; payments: PlatformPaymentRow[]; billingReady: boolean; wholesale?: boolean }) {
  const pre = wholesale ? 'wholesale-' : '';
  const who = wholesale ? 'Reseller' : 'Company';
  const { pending, submit } = useSubmit();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('open');
  const [payFor, setPayFor] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('bank_transfer');
  const [receivedOn, setReceivedOn] = useState(todayInColombo());
  const [reference, setReference] = useState('');
  const [operationKey, setOperationKey] = useState(newKey);
  const [voiding, setVoiding] = useState<InvoiceRow | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [clearing, setClearing] = useState<PlatformPaymentRow | null>(null);
  const [clearedOn, setClearedOn] = useState(todayInColombo());

  const open = invoices.filter((i) => i.status === 'open');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return invoices.filter((i) => {
      if (q && !i.tenantName.toLowerCase().includes(q) && !i.documentNumber.toLowerCase().includes(q)) return false;
      if (filter === 'open') return i.status === 'open';
      if (filter === 'overdue') return i.status === 'open' && i.daysOverdue > 0;
      if (filter === 'paid' || filter === 'void') return i.status === filter;
      return true;
    });
  }, [invoices, query, filter]);
  const count = (fn: (i: InvoiceRow) => boolean) => invoices.filter(fn).length;
  const filterOptions = [
    { value: 'open', label: `Unpaid (${count((i) => i.status === 'open')})` },
    { value: 'overdue', label: `Overdue (${count((i) => i.status === 'open' && i.daysOverdue > 0)})` },
    { value: 'paid', label: `Paid (${count((i) => i.status === 'paid')})` },
    { value: 'void', label: `Void (${count((i) => i.status === 'void')})` },
    { value: 'all', label: `All invoices (${invoices.length})` },
  ];
  const chosen = open.find((i) => i.id === payFor);

  function choose(id: string) {
    setPayFor(id);
    const inv = open.find((i) => i.id === id);
    setAmount(inv ? inv.balance : '');
  }
  function record() {
    const fd = new FormData();
    fd.set('invoiceId', payFor);
    fd.set('amount', amount);
    fd.set('method', method);
    fd.set('receivedOn', receivedOn);
    fd.set('reference', reference);
    fd.set('operationKey', operationKey);
    submit(wholesale ? recordResellerPaymentAction : recordPaymentAction, fd, 'Payment recorded', () => {
      setPayFor('');
      setAmount('');
      setReference('');
      setOperationKey(newKey());
    });
  }
  function confirmVoid() {
    if (!voiding) return;
    const fd = new FormData();
    fd.set('invoiceId', voiding.id);
    fd.set('reason', voidReason);
    submit(wholesale ? voidResellerInvoiceAction : voidInvoiceAction, fd, 'Invoice voided and credited', () => {
      setVoiding(null);
      setVoidReason('');
    });
  }
  function confirmCleared() {
    if (!clearing) return;
    const fd = new FormData();
    fd.set('paymentId', clearing.id);
    fd.set('clearedOn', clearedOn);
    submit(markPaymentClearedAction, fd, 'Payment marked cleared', () => setClearing(null));
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      {!billingReady ? (
        <div className="access-banner is-info" role="status">
          Choose the billing company in Settings before BookOne can issue invoices.
        </div>
      ) : null}
      <section className="ux-card">
        <div className="ux-card-head">
          <h2>Record a payment</h2>
          <span>Posted as a receipt in the billing company</span>
        </div>
        <div className="ux-card-body">
          {open.length === 0 ? (
            <div className="ux-empty">
              <p>No invoice is waiting to be paid.</p>
            </div>
          ) : (
            <>
              <div className="cr-billing-grid">
                <SelectField
                  id={`${pre}pay-invoice`}
                  label="Invoice"
                  value={payFor}
                  onChange={choose}
                  searchable
                  placeholder="Choose an unpaid invoice"
                  options={open.map((i) => ({ value: i.id, label: `${i.documentNumber} · ${i.tenantName} · ${formatPriceText(i.balance)} due` }))}
                />
                <AmountField id={`${pre}pay-amount`} label="Amount received" currency="LKR" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <SelectField
                  id={`${pre}pay-method`}
                  label="How it was paid"
                  value={method}
                  onChange={setMethod}
                  options={PAYMENT_METHODS.map((m) => ({ value: m, label: paymentMethodLabel(m) }))}
                />
                <DateField id={`${pre}pay-received`} label="Received on" value={receivedOn} onChange={setReceivedOn} required />
                <TextField id={`${pre}pay-reference`} label="Reference (optional)" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} placeholder="Bank reference or cheque number" />
              </div>
              {chosen ? (
                <p className="ux-muted cr-billing-note">
                  {chosen.tenantName}: {formatPriceText(chosen.total)} invoiced, {formatPriceText(chosen.paidAmount)} paid.
                  {wholesale ? '' : ' A cheque or card payment stays uncleared until you mark it cleared.'}
                </p>
              ) : null}
              <div className="cr-billing-actions">
                <Button variant="primary" type="button" disabled={pending || !payFor || !amount || !receivedOn} onClick={record}>
                  {pending ? 'Recording…' : 'Record payment'}
                </Button>
              </div>
            </>
          )}
        </div>
      </section>

      <section className="ux-card">
        <div className="ux-card-head">
          <h2>{wholesale ? 'Wholesale invoices' : 'Invoices'}</h2>
          <span>{shown.length === invoices.length ? `${invoices.length} invoice${invoices.length === 1 ? '' : 's'}` : `${shown.length} of ${invoices.length}`}</span>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <div className="ux-filter-row">
            <SearchField id={`${pre}invoice-search`} label="Search" showLabel className="cr-billing-search" value={query} onChange={setQuery} placeholder={`Search by ${who.toLowerCase()} or number…`} />
            <SelectField id={`${pre}invoice-filter`} label="Show" value={filter} onChange={setFilter} options={filterOptions} />
          </div>
          {wholesale ? (
            <div className="cr-billing-actions">
              <Button variant="secondary" type="button" disabled={pending || !billingReady} onClick={() => submit(issueResellerInvoicesAction, new FormData(), 'Everything due is issued')}>
                Issue what is due now
              </Button>
            </div>
          ) : null}
          {shown.length === 0 ? (
            <div className="ux-empty">
              <p>{invoices.length === 0 ? wholesale ? 'None yet. BookOne issues them on the 1st of each month.' : 'BookOne has not issued an invoice yet.' : 'No invoice matches. Choose All invoices.'}</p>
            </div>
          ) : (
            <PagedTable
              className="table"
              head={
                <tr>
                  <th>Invoice</th>
                  <th>{who}</th>
                  <th>Period</th>
                  <th>Due</th>
                  <th className="th-num">Total</th>
                  <th className="th-num">Balance</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              }
              rows={shown.map((i) => (
                <tr key={i.id}>
                  <td className="billing-nowrap">{i.documentNumber}</td>
                  <td className="asset-wrap">
                    {i.tenantId ? <Link href={`/control-room/companies/${i.tenantId}#subscription`}>{i.tenantName}</Link> : i.tenantName}
                  </td>
                  <td className="asset-wrap">{i.kind === 'ai_credits' ? 'AI credits' : periodSpan(i.periodStart, i.periodEnd) || '—'}</td>
                  <td className="billing-nowrap">{longDate(i.dueDate)}</td>
                  <td className="td-num">{formatPriceText(i.total)}</td>
                  <td className="td-num">{i.status === 'void' ? '—' : formatPriceText(i.balance)}</td>
                  <td className="asset-wrap">
                    <Badge tone={invoiceStatusTone(i.status, i.daysOverdue)}>{invoiceStatusLabel(i.status, i.daysOverdue, i.paidAmount)}</Badge>
                    {i.status === 'open' && i.lastStep ? <small className="ux-muted"> · {dunningStepLabel(i.lastStep)}</small> : null}
                    {i.status === 'void' && i.voidReason ? <small className="ux-muted"> · {i.voidReason}</small> : null}
                  </td>
                  <td className="cr-billing-row-actions">
                    <Link className="button ghost cr-billing-row-btn" href={`/control-room/billing/${wholesale ? 'wholesale' : 'invoices'}/${i.id}`}>
                      View
                    </Link>
                    {i.status === 'open' ? (
                      <>
                        <Button variant="ghost" className="cr-billing-row-btn" type="button" onClick={() => choose(i.id)}>
                          Pay
                        </Button>
                        {i.paidAmount === '0.00' || i.paidAmount === '0' ? (
                          <Button variant="ghost" className="cr-billing-row-btn" type="button" onClick={() => setVoiding(i)}>
                            Void
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            />
          )}
        </div>
      </section>

      {wholesale ? null : (
        <section className="ux-card">
          <div className="ux-card-head">
            <h2>Payments</h2>
            <span>{payments.length} recorded</span>
          </div>
          <div className="ux-card-body">
            {payments.length === 0 ? (
              <div className="ux-empty">
                <p>No payment recorded yet.</p>
              </div>
            ) : (
              <PagedTable
                className="table"
                head={
                  <tr>
                    <th>Received</th>
                    <th>Company</th>
                    <th>Invoice</th>
                    <th>How</th>
                    <th className="th-num">Amount</th>
                    <th>Cleared</th>
                    <th aria-label="Actions" />
                  </tr>
                }
                rows={payments.map((p) => (
                  <tr key={p.id}>
                    <td className="billing-nowrap">{longDate(p.receivedOn)}</td>
                    <td className="asset-wrap">{p.tenantName}</td>
                    <td className="billing-nowrap">{p.documentNumber}</td>
                    <td className="asset-wrap">
                      {p.kind === 'payment' ? paymentMethodLabel(p.method) : paymentKindLabel(p.kind)}
                      {p.reference ? <small className="ux-muted"> · {p.reference}</small> : null}
                    </td>
                    <td className="td-num">{p.kind === 'payment' ? '' : '−'}{formatPriceText(p.amount)}</td>
                    <td>{p.clearedOn ? longDate(p.clearedOn) : <Badge tone="warning">Not yet</Badge>}</td>
                    <td className="cr-billing-row-actions">
                      {!p.clearedOn ? (
                        <Button variant="ghost" className="cr-billing-row-btn" type="button" onClick={() => setClearing(p)}>
                          Mark cleared
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              />
            )}
          </div>
        </section>
      )}

      <ConfirmDialog
        open={Boolean(voiding)}
        title={voiding ? `Void invoice ${voiding.documentNumber}?` : 'Void invoice?'}
        message="BookOne posts a credit note for it in the billing company. A void invoice stays on record and cannot be reopened."
        confirmLabel="Void invoice"
        busy={pending}
        onConfirm={confirmVoid}
        onCancel={() => setVoiding(null)}
      >
        <TextField id={`${pre}void-reason`} label="Why" value={voidReason} maxLength={300} onChange={(e) => setVoidReason(e.target.value)} required placeholder="For example, issued with the wrong period" />
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(clearing)}
        title="Mark the payment cleared?"
        message={clearing ? `${formatPriceText(clearing.amount)} from ${clearing.tenantName}, received ${longDate(clearing.receivedOn)}. The cleared day is set once.` : ''}
        confirmLabel="Mark cleared"
        tone="primary"
        busy={pending}
        onConfirm={confirmCleared}
        onCancel={() => setClearing(null)}
      >
        <DateField id={`${pre}cleared-on`} label="Cleared on" value={clearedOn} onChange={setClearedOn} required />
      </ConfirmDialog>
    </div>
  );
}

/** Where BookOne bills from, how long customers have to pay, and the dunning steps (design 6.1). */
export function InvoiceSettingsForm({ settings, companies }: { settings: InvoiceSettings; companies: BillingCompanyOption[] }) {
  const { pending, submit } = useSubmit();
  const [billing, setBilling] = useState(settings.billingTenantId ?? '');
  const [terms, setTerms] = useState(String(settings.paymentTermsDays));
  const [reminders, setReminders] = useState(settings.reminderDays.join(', '));
  const [pastDue, setPastDue] = useState(String(settings.pastDueAfterDays));
  const [readOnly, setReadOnly] = useState(String(settings.readOnlyAfterDays));
  const [suspended, setSuspended] = useState(String(settings.suspendedAfterDays));
  const [income, setIncome] = useState(settings.incomeAccountCode);
  const [bank, setBank] = useState(settings.bankAccountCode);
  const [aiCredit, setAiCredit] = useState(settings.aiCreditAccountCode);
  const [howToPay, setHowToPay] = useState(settings.howToPay);
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 3);

  function save() {
    const fd = new FormData();
    fd.set('billingTenantId', billing);
    fd.set('paymentTermsDays', terms);
    fd.set('reminderDays', reminders);
    fd.set('pastDueAfterDays', pastDue);
    fd.set('readOnlyAfterDays', readOnly);
    fd.set('suspendedAfterDays', suspended);
    fd.set('incomeAccountCode', income);
    fd.set('bankAccountCode', bank);
    fd.set('aiCreditAccountCode', aiCredit);
    fd.set('howToPay', howToPay);
    submit(saveInvoiceSettingsAction, fd, 'Invoicing settings saved');
  }

  return (
    <section className="ux-card">
      <div className="ux-card-head">
        <h2>Invoicing</h2>
        <span>BookOne invoices itself in BookOne</span>
      </div>
      <div className="ux-card-body">
        <div className="cr-billing-grid">
          <SelectField
            id="invoice-billing-company"
            label="Billing company"
            value={billing}
            onChange={setBilling}
            searchable
            placeholder="Choose the company that issues BookOne's invoices"
            options={companies.map((c) => ({ value: c.id, label: c.name }))}
            help="Invoices are posted there as ordinary sales invoices: its numbers, its VAT, its books."
          />
          <TextField id="invoice-income" label="Income account" value={income} maxLength={20} onChange={(e) => setIncome(e.target.value)} help="In the billing company, for example 4000." />
          <TextField id="invoice-bank" label="Bank account" value={bank} maxLength={20} onChange={(e) => setBank(e.target.value)} help="Where transfers and cheques are received. Cards go to 1200, cash to 1000." />
          <TextField
            id="invoice-ai-credits"
            label="AI credits account"
            value={aiCredit}
            maxLength={20}
            onChange={(e) => setAiCredit(e.target.value)}
            help="A liability in the billing company for AI credits sold and not yet used, for example 2420."
          />
          <TextField id="invoice-terms" label="Days to pay" inputMode="numeric" value={terms} onChange={(e) => setTerms(digits(e.target.value))} help="From the day the invoice is issued." />
          <TextField id="invoice-reminders" label="Reminders (days overdue)" value={reminders} onChange={(e) => setReminders(e.target.value)} help="Separated by commas, for example 3, 7, 14." />
          <TextField id="invoice-past-due" label="Past due after (days)" inputMode="numeric" value={pastDue} onChange={(e) => setPastDue(digits(e.target.value))} />
          <TextField id="invoice-read-only" label="Read-only after (days)" inputMode="numeric" value={readOnly} onChange={(e) => setReadOnly(digits(e.target.value))} help="The company can still read and export everything." />
          <TextField id="invoice-suspended" label="Suspended after (days)" inputMode="numeric" value={suspended} onChange={(e) => setSuspended(digits(e.target.value))} help="Only billing stays open. Nothing is ever deleted." />
        </div>
        <TextAreaField
          id="invoice-how-to-pay"
          label="How to pay (shown to customers)"
          rows={3}
          maxLength={1000}
          value={howToPay}
          onChange={(e) => setHowToPay(e.target.value)}
          placeholder="Bank, branch, account name and number; quote the invoice number as the reference."
        />
        <div className="cr-billing-actions">
          <Button variant="primary" type="button" disabled={pending} onClick={save}>
            {pending ? 'Saving…' : 'Save invoicing'}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** How wholesale invoices are paid, and what protects a reseller's clients when it does not pay (design 11.6). */
export function ResellerSettingsForm({ settings }: { settings: ResellerSettings }) {
  const { pending, submit } = useSubmit();
  const [f, setF] = useState({
    paymentDays: String(settings.paymentDays),
    directAfterDays: String(settings.directAfterDays),
    moveAfterDays: String(settings.moveAfterDays),
    graceDays: String(settings.graceDays),
  });
  const days = (k: keyof typeof f, label: string, help: string) => (
    <TextField id={`reseller-${k}`} label={label} inputMode="numeric" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value.replace(/\D/g, '').slice(0, 3) })} help={help} />
  );
  return (
    <section className="ux-card" aria-label="Resellers">
      <div className="ux-card-head">
        <h2>Resellers</h2>
        <span>A reseller that does not pay never stops its clients&apos; books</span>
      </div>
      <div className="ux-card-body">
        <div className="cr-billing-grid">
          {days('paymentDays', 'Days to pay', 'For a wholesale invoice, from the 1st.')}
          {days('directAfterDays', 'Clients may leave after (days overdue)', 'Each client is told it can pay BookOne directly at once.')}
          {days('moveAfterDays', 'Clients move after (days overdue)', 'Every client is billed by BookOne from then on.')}
          {days('graceDays', 'Days before the first BookOne invoice', 'For a client that was moved, or whose reseller stopped.')}
        </div>
        <div className="cr-billing-actions">
          <Button
            variant="primary"
            type="button"
            disabled={pending}
            onClick={() => {
              const fd = new FormData();
              for (const [k, v] of Object.entries(f)) fd.set(k, v);
              submit(saveResellerSettingsAction, fd, 'Reseller settings saved');
            }}
          >
            {pending ? 'Saving…' : 'Save resellers'}
          </Button>
        </div>
      </div>
    </section>
  );
}
