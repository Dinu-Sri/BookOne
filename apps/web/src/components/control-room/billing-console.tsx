'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { addPriceAction, saveBillingSettingsAction } from '@/app/actions/platform-billing';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { AmountField, SearchField, TextField } from '@/components/ui/text-field';
import {
  SUBSCRIPTION_STATUSES,
  audienceLabel,
  daysUntil,
  formatPriceText,
  periodLabel,
  productLabel,
  subscriptionStatusLabel,
  subscriptionStatusTone,
} from '@/lib/billing-words';
import type { BillingSettings, PriceRow, SubscriptionListRow } from '@/lib/platform-billing';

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
                  <td>{r.extraOf || !r.billingPeriod || r.status === 'complimentary' ? '—' : r.billingPeriod === 'year' ? 'Yearly' : 'Monthly'}</td>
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
