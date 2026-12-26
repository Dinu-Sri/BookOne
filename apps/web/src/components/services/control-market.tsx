'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CANCELLATION, DOCUMENT_KIND_LABEL, LISTING_STATUS, LISTING_VERSION_STATUS, ROLE_STATUS, SERVICE_KIND, servicePrice } from '@bookone/partners';
import { feePaymentAction, issueFeesAction, listingStatusAction, removeReviewAction, reviewGatewayAction, reviewListingAction, saveCategoryAction, saveMarketSettingsAction } from '@/app/actions/marketplace';
import { FeeStatements, feeWords } from '@/components/services/hub-services';
import { day, useSupportWrite } from '@/components/support/use-write';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { FormBackLink } from '@/components/ui/form-shell';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';
import { formatPriceText, paymentMethodLabel } from '@/lib/billing-words';
import { ProviderLogo } from '@/components/services/catalogue-screen';
import type { Category, Gateway, ListingDetail, ListingRow, MarketSettings, ProviderRow, Review, Version } from '@/lib/marketplace';
import type { FeeStatement } from '@/lib/service-fees';
import { sriLankaToday } from '@/lib/sri-lanka-day';

/** Control Room → Marketplace → Listings: those that wait for a review first (design 12.1, 12.2). */
export function MarketListings({ rows }: { rows: ListingRow[] }) {
  if (rows.length === 0) return <p className="muted-line service-pad">No listing yet.</p>;
  return (
    <PagedTable
      head={
        <tr>
          <th>Service</th>
          <th>Provider</th>
          <th className="th-num">Price</th>
          <th className="th-num">Orders</th>
          <th>Status</th>
        </tr>
      }
      rows={rows.map((l) => (
        <tr key={l.id}>
          <td className="asset-wrap">
            <Link href={`/control-room/marketplace/listings/${l.id}`}>{l.title}</Link>
            <div className="muted-line">{l.categoryName}</div>
          </td>
          <td className="asset-wrap">{l.partnerName}</td>
          <td className="td-num billing-nowrap">{servicePrice(l)}</td>
          <td className="td-num">{l.orders}</td>
          <td>
            <Badge tone={LISTING_STATUS[l.status]?.tone ?? 'neutral'}>{LISTING_STATUS[l.status]?.label ?? l.status}</Badge>
            {l.change ? <div className={l.change === 'in_review' ? 'support-late' : 'muted-line'}>{l.change === 'in_review' ? 'Waits for review' : LISTING_VERSION_STATUS[l.change]?.label}</div> : null}
          </td>
        </tr>
      ))}
    />
  );
}

const FACTS: [string, (v: Version) => string][] = [
  ['Name', (v) => v.title],
  ['In one sentence', (v) => v.summary],
  ['Price', (v) => `${servicePrice(v)} (${SERVICE_KIND[v.kind]?.label ?? v.kind})`],
  ['What the customer gets', (v) => v.description],
  ['Included', (v) => v.included],
  ['Not included', (v) => v.excluded],
  ['Days to deliver', (v) => String(v.deliveryDays)],
  ['Rounds of changes', (v) => String(v.revisions)],
  ['Days to pay', (v) => String(v.unpaidDays)],
  ['Cancellation', (v) => v.cancellationText ?? CANCELLATION[v.cancellation]?.label ?? v.cancellation],
  ['Warranty', (v) => v.warranty ?? ''],
  ['Access to the books', (v) => (v.accessJob ? `${v.accessJob}: ${v.accessReason}` : 'Not needed')],
  ['Questions', (v) => v.questions.map((q) => `${q.ask}${q.required ? ' (must answer)' : ''}`).join('\n')],
  ['Districts', (v) => v.districts.join(', ')],
  ['Languages', (v) => v.languages.join(', ')],
];

/** One listing for the operator: what changed against the approved version, and the decision. */
export function ListingReview({ d }: { d: ListingDetail }) {
  const { write, busy } = useSupportWrite();
  const now = d.versions[0]!;
  const before = d.versions.find((v) => v.status === 'approved' && v.id !== now.id);
  const waits = now.status === 'in_review';
  const decide = (decision: string, note: string) => write(reviewListingAction, { listingId: d.id, decision, note });
  const status = async (to: string, title: string) => {
    const reason = await askText({ title, message: 'The provider reads why. Open orders go on.', label: 'Why', confirmLabel: to === 'live' ? 'Make live' : to === 'paused' ? 'Pause' : 'Remove', tone: to === 'removed' ? 'danger' : undefined });
    if (reason !== null) await write(listingStatusAction, { side: 'bookone', listingId: d.id, status: to, reason });
  };
  return (
    <div className="stack support-ticket" style={{ gap: 16 }}>
      <div className="party-form-top support-top">
        <FormBackLink href="/control-room/marketplace" parent="Marketplace" />
        <div className="support-title">
          <h1>{d.title}</h1>
          <Badge tone={LISTING_STATUS[d.status]?.tone ?? 'neutral'}>{LISTING_STATUS[d.status]?.label ?? d.status}</Badge>
          <Badge tone={LISTING_VERSION_STATUS[now.status]?.tone ?? 'neutral'}>{waits ? 'Waits for review' : LISTING_VERSION_STATUS[now.status]?.label}</Badge>
        </div>
        <div className="screen-tabs-actions service-buttons">
          {waits ? (
            <>
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void askText({ title: 'Ask for changes?', message: 'The provider reads this and sends the listing again.', label: 'What to change', confirmLabel: 'Send back' }).then((n) => (n === null ? undefined : decide('changes', n)))}>
                Ask for changes
              </Button>
              <Button variant="primary" type="button" disabled={busy} onClick={() => void askConfirm({ title: 'Approve this listing?', message: 'Every company can see and order it.', confirmLabel: 'Approve' }).then((ok) => (ok ? decide('approve', '') : undefined))}>
                Approve
              </Button>
            </>
          ) : null}
          {d.status === 'live' ? (
            <Button variant="secondary" type="button" disabled={busy} onClick={() => void status('paused', 'Pause this listing?')}>
              Pause
            </Button>
          ) : null}
          {d.status === 'paused' ? (
            <Button variant="secondary" type="button" disabled={busy} onClick={() => void status('live', 'Make this listing live again?')}>
              Make live
            </Button>
          ) : null}
          {d.status !== 'removed' ? (
            <Button variant="ghost" type="button" disabled={busy} onClick={() => void status('removed', 'Remove this listing?')}>
              Remove
            </Button>
          ) : null}
        </div>
      </div>
      <section className="ux-card" aria-label="Listing">
        <div className="ux-card-head">
          <h2>
            {d.partnerName} · {d.categoryName}
          </h2>
          <span>{before ? 'Compared with what companies see now' : 'The first version'}</span>
        </div>
        <div className="table-wrap">
          <table className="table asset-table">
            <thead>
              <tr>
                <th>Part</th>
                {before ? <th>Now</th> : null}
                <th>{before ? 'New' : 'Text'}</th>
              </tr>
            </thead>
            <tbody>
              {FACTS.map(([label, of]) => {
                const next = of(now);
                const old = before ? of(before) : next;
                return (
                  <tr key={label} className={next !== old ? 'service-changed' : undefined}>
                    <td>{label}</td>
                    {before ? <td className="asset-wrap service-lines">{old || '—'}</td> : null}
                    <td className="asset-wrap service-lines">{next || '—'}</td>
                  </tr>
                );
              })}
              <tr>
                <td>Registration</td>
                {before ? <td /> : null}
                <td className="asset-wrap">{d.membership ?? '—'}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="service-pad">
          <p className="muted-line">
            Check it for phone numbers, emails and links, for promises nobody can keep, and that the provider may do this work.{' '}
            <Link href={`/control-room/partners/${d.partnerId}`}>See the partner’s documents</Link>
          </p>
        </div>
      </section>
    </div>
  );
}

export function MarketProviders({ rows, gateways }: { rows: ProviderRow[]; gateways: (Gateway & { partnerName: string })[] }) {
  const { write, busy } = useSupportWrite();
  const pct = (n: number | null) => (n === null ? '—' : `${n}%`);
  return (
    <div className="stack" style={{ gap: 16 }}>
      {gateways.length ? (
        <section className="ux-card" aria-label="Payment gateways to check">
          <div className="ux-card-head">
            <h2>Payment gateways to check</h2>
            <span>The merchant account must be the partner’s own</span>
          </div>
          <div className="ux-card-body stack" style={{ gap: 12 }}>
            {gateways.map((g) => (
              <div key={g.id} className="ux-row">
                <div className="ux-row-text">
                  <strong>{g.partnerName}</strong>
                  <span>
                    PayHere merchant {g.merchantId}
                    {g.sandbox ? ' (test account: no real money moves)' : ''}, sent {day(g.createdAt)}
                  </span>
                </div>
                <div className="support-actions">
                  <Button variant="ghost" type="button" disabled={busy} onClick={() => void askText({ title: 'Refuse this gateway?', message: 'The provider reads why.', label: 'Why', confirmLabel: 'Refuse' }).then((note) => (note === null ? undefined : write(reviewGatewayAction, { gatewayId: g.id, decision: 'refuse', note })))}>
                    Refuse
                  </Button>
                  <Button variant="primary" type="button" disabled={busy} onClick={() => void askConfirm({ title: `Approve merchant ${g.merchantId}?`, message: `Customers of ${g.partnerName} pay to this account.`, confirmLabel: 'Approve' }).then((ok) => (ok ? write(reviewGatewayAction, { gatewayId: g.id, decision: 'approve', note: '' }) : undefined))}>
                    Approve
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      <section className="ux-card" aria-label="Providers">
        <div className="ux-card-head">
          <h2>Providers</h2>
          <span>Applications are decided in Partners</span>
        </div>
        <div className="ux-card-body">
          {rows.length === 0 ? (
            <p className="muted-line">No provider yet.</p>
          ) : (
            <PagedTable
              head={
                <tr>
                  <th>Provider</th>
                  <th className="th-num">Live</th>
                  <th className="th-num">Open orders</th>
                  <th className="th-num">Finished</th>
                  <th className="th-num">On time</th>
                  <th className="th-num">Cancelled</th>
                  <th className="th-num">Rating</th>
                  <th className="th-num">Fees unpaid</th>
                </tr>
              }
              rows={rows.map((p) => (
                <tr key={p.partnerId}>
                  <td className="asset-wrap">
                    <span className="svc-provider">
                      <ProviderLogo name={p.name} src={p.logo} />
                      <Link href={`/control-room/partners/${p.partnerId}`}>{p.name}</Link>
                    </span>
                    <div className="muted-line">
                      {ROLE_STATUS[p.status]?.label ?? p.status} · {p.company ?? 'no company chosen'}
                      {p.disputes ? ` · ${p.disputes} ${p.disputes === 1 ? 'dispute' : 'disputes'}` : ''}
                    </div>
                  </td>
                  <td className="td-num">{p.live}</td>
                  <td className="td-num">{p.open}</td>
                  <td className="td-num">{p.finished}</td>
                  <td className="td-num">{pct(p.onTimePct)}</td>
                  <td className="td-num">{pct(p.cancelledPct)}</td>
                  <td className="td-num">{p.rating === null ? '—' : `${p.rating.toFixed(1)} (${p.reviews})`}</td>
                  <td className="td-num billing-nowrap">
                    {formatPriceText(p.unpaidFees)}
                    {p.overLimit ? <div className="support-late">At the limit</div> : null}
                  </td>
                </tr>
              ))}
            />
          )}
        </div>
      </section>
    </div>
  );
}

function CategoryForm({ c, onDone }: { c: Category; onDone: () => void }) {
  const { write, busy } = useSupportWrite();
  const [f, setF] = useState({
    name: c.name,
    summary: c.summary,
    notice: c.notice ?? '',
    feeModel: c.feeModel as string,
    rate: String(c.rateBp / 100),
    flatAmount: c.flatAmount,
    active: c.active ? 'yes' : 'no',
    confidential: c.confidential,
    showRatings: c.showRatings,
    goods: c.goods,
  });
  const [documents, setDocuments] = useState<string[]>(c.requiredDocuments);
  const check = (k: 'confidential' | 'showRatings' | 'goods', label: string) => (
    <label>
      <input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {label}
    </label>
  );
  return (
    <form
      className="ux-card support-form"
      aria-label={`Category ${c.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData();
        for (const [k, v] of Object.entries(f)) fd.set(k, typeof v === 'boolean' ? (v ? 'yes' : 'no') : v);
        for (const d of documents) fd.append('documents', d);
        fd.set('code', c.code);
        void write(saveCategoryAction, fd, onDone);
      }}
    >
      <div className="ux-card-head">
        <h2>{c.name}</h2>
        <span>A new fee counts for orders placed after it</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <div className="hub-grid">
          <TextField id="c-name" label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={80} />
          <SelectField
            id="c-active"
            label="Shown"
            value={f.active}
            onChange={(active) => setF({ ...f, active })}
            options={[
              { value: 'yes', label: 'Open for listings and orders' },
              { value: 'no', label: 'Closed' },
            ]}
          />
          <SelectField
            id="c-fee"
            label="BookOne’s fee"
            value={f.feeModel}
            onChange={(feeModel) => setF({ ...f, feeModel })}
            options={[
              { value: 'percent', label: 'A part of each order' },
              { value: 'flat', label: 'An amount a month for each listing' },
            ]}
          />
          {f.feeModel === 'percent' ? <TextField id="c-rate" label="Percent, before VAT" inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} maxLength={6} /> : <TextField id="c-flat" label="LKR a month, before VAT" inputMode="decimal" value={f.flatAmount} onChange={(e) => setF({ ...f, flatAmount: e.target.value })} maxLength={14} />}
        </div>
        <TextField id="c-summary" label="What it covers" value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} maxLength={240} />
        <TextAreaField id="c-notice" label="Notice on every listing and order (optional)" value={f.notice} onChange={(e) => setF({ ...f, notice: e.target.value })} rows={2} maxLength={500} />
        <div className="field">
          <span id="c-documents" className="support-group-label">
            A provider needs, checked by BookOne
          </span>
          <div className="support-checks" role="group" aria-labelledby="c-documents">
            {['business_registration', 'licence', 'insurance'].map((d) => (
              <label key={d}>
                <input type="checkbox" checked={documents.includes(d)} onChange={(e) => setDocuments(e.target.checked ? [...documents, d] : documents.filter((x) => x !== d))} /> {DOCUMENT_KIND_LABEL[d]}
              </label>
            ))}
          </div>
        </div>
        <div className="support-checks">
          {check('confidential', 'Messages are private, also from BookOne')}
          {check('showRatings', 'Show ratings and reviews')}
          {check('goods', 'Goods: a warranty and a delivery address')}
        </div>
        <div className="support-actions">
          <Button variant="ghost" type="button" onClick={onDone}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy}>
            Save
          </Button>
        </div>
      </div>
    </form>
  );
}

export function MarketCategories({ rows }: { rows: Category[] }) {
  const [edit, setEdit] = useState<string | null>(null);
  const open = rows.find((c) => c.code === edit);
  if (open) return <CategoryForm key={open.code} c={open} onDone={() => setEdit(null)} />;
  return (
    <PagedTable
      head={
        <tr>
          <th>Category</th>
          <th>BookOne’s fee</th>
          <th>Needs</th>
          <th>Status</th>
          <th aria-label="Actions" />
        </tr>
      }
      rows={rows.map((c) => (
        <tr key={c.code}>
          <td className="asset-wrap">
            {c.name}
            <div className="muted-line">{c.summary}</div>
          </td>
          <td className="asset-wrap">{feeWords(c)}</td>
          <td className="asset-wrap">{c.requiredDocuments.map((d) => DOCUMENT_KIND_LABEL[d] ?? d).join(', ') || '—'}</td>
          <td>
            <Badge tone={c.active ? 'success' : 'neutral'}>{c.active ? 'Open' : 'Closed'}</Badge>
          </td>
          <td className="hub-row-actions">
            <Button variant="ghost" type="button" onClick={() => setEdit(c.code)}>
              Edit
            </Button>
          </td>
        </tr>
      ))}
    />
  );
}

const newKey = () => `fee-${crypto.randomUUID()}`;

export function MarketFees({ rows, ready }: { rows: FeeStatement[]; ready: boolean }) {
  const { write, busy } = useSupportWrite();
  const open = rows.filter((r) => r.status === 'open');
  const [f, setF] = useState({ statementId: '', amount: '', method: 'bank_transfer', receivedOn: sriLankaToday(), reference: '' });
  const [key, setKey] = useState(newKey);
  return (
    <div className="stack" style={{ gap: 16 }}>
      {!ready ? <div className="hub-notice warning">Choose the billing company in Billing → Settings before BookOne can send fee statements.</div> : null}
      {open.length ? (
        <form
          className="ux-card"
          aria-label="Record a payment"
          onSubmit={(e) => {
            e.preventDefault();
            void write(feePaymentAction, { ...f, operationKey: key }, () => {
              setF({ ...f, statementId: '', amount: '', reference: '' });
              setKey(newKey());
            });
          }}
        >
          <div className="ux-card-head">
            <h2>Record a payment</h2>
            <span>Posted as a receipt in the billing company</span>
          </div>
          <div className="ux-card-body stack" style={{ gap: 12 }}>
            <div className="hub-grid">
              <SelectField id="fee-statement" label="Statement" value={f.statementId} onChange={(id) => setF({ ...f, statementId: id, amount: open.find((o) => o.id === id)?.balance ?? '' })} searchable options={open.map((o) => ({ value: o.id, label: `${o.documentNumber}, ${o.partnerName}`, description: `${formatPriceText(o.balance)} to pay` }))} />
              <TextField id="fee-amount" label="Amount" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} maxLength={16} />
              <SelectField id="fee-method" label="How" value={f.method} onChange={(method) => setF({ ...f, method })} options={['bank_transfer', 'cash', 'cheque', 'card'].map((value) => ({ value, label: paymentMethodLabel(value) }))} />
              <DateField id="fee-on" label="Received on" value={f.receivedOn} onChange={(receivedOn) => setF({ ...f, receivedOn })} />
              <TextField id="fee-ref" label="Reference (optional)" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} maxLength={120} />
            </div>
            <div className="support-actions">
              <Button variant="primary" type="submit" disabled={busy || !f.statementId || !f.amount.trim()}>
                Record payment
              </Button>
            </div>
          </div>
        </form>
      ) : null}
      <section className="ux-card" aria-label="Statements due">
        <div className="ux-card-body">
          <div className="ux-row">
            <div className="ux-row-text">
              <strong>Statements go out by themselves</strong>
              <span>On the first days of a month, for the fees of the month before.</span>
            </div>
            <Button variant="secondary" type="button" disabled={busy || !ready} onClick={() => void write(issueFeesAction, {})}>
              Issue what is due now
            </Button>
          </div>
        </div>
      </section>
      <FeeStatements rows={rows} soFar="0" howToPay="" base="/control-room/marketplace/fees" showPartner />
    </div>
  );
}

export function MarketReviews({ rows }: { rows: Review[] }) {
  const { write, busy } = useSupportWrite();
  if (rows.length === 0) return <p className="muted-line service-pad">No reviews yet.</p>;
  return (
    <PagedTable
      head={
        <tr>
          <th>Review</th>
          <th>Provider</th>
          <th>Company</th>
          <th aria-label="Actions" />
        </tr>
      }
      rows={rows.map((r) => (
        <tr key={r.id}>
          <td className="asset-wrap">
            <strong>{r.rating} of 5</strong> {r.body}
            <div className="muted-line">
              {r.title} · {day(r.at)}
            </div>
          </td>
          <td className="asset-wrap">{r.partnerName}</td>
          <td className="asset-wrap">{r.company}</td>
          <td className="hub-row-actions">
            {r.status === 'removed' ? (
              <Badge tone="neutral">Removed</Badge>
            ) : (
              <Button variant="ghost" type="button" disabled={busy} onClick={() => void askText({ title: 'Remove this review?', message: 'Only for insults, private details or a review of something else. A bad mark stays.', label: 'Why', confirmLabel: 'Remove', tone: 'danger' }).then((reason) => (reason === null ? undefined : write(removeReviewAction, { reviewId: r.id, reason })))}>
                Remove
              </Button>
            )}
          </td>
        </tr>
      ))}
    />
  );
}

export function MarketSettingsPanel({ s }: { s: MarketSettings }) {
  const { write, busy } = useSupportWrite();
  const { open, newProviderLimit, ...days } = s;
  const [state, setState] = useState(open ? 'yes' : 'no');
  const [limit, setLimit] = useState(newProviderLimit);
  const [n, setN] = useState<Record<string, string>>(Object.fromEntries(Object.entries(days).map(([k, v]) => [k, String(v)])));
  const LABELS: Record<keyof typeof days, string> = {
    acceptAfterDays: 'Days until a delivery counts as accepted',
    grantAfterDays: 'Days of access to the books after an order',
    disputeDays: 'Days to open a dispute',
    replyBusinessDays: 'Working days a provider has to answer',
    feeDueDays: 'Days to pay a fee statement',
    pauseAfterDays: 'Days late before listings are paused',
    suspendAfterDays: 'Days late before a provider is suspended',
    newProviderStatements: 'Paid statements until the limit ends',
    reviewsShownFrom: 'Reviews needed before a rating is shown',
  };
  return (
    <form
      className="ux-card support-form"
      aria-label="Settings"
      onSubmit={(e) => {
        e.preventDefault();
        const go = () => write(saveMarketSettingsAction, { ...n, newProviderLimit: limit, open: state });
        if (state === 'yes' && !open) void askConfirm({ title: 'Open the marketplace?', message: 'Every company sees Services in its menu. A lawyer should have read the provider and marketplace terms first.', confirmLabel: 'Open it' }).then((ok) => (ok ? go() : undefined));
        else void go();
      }}
    >
      <div className="ux-card-head">
        <h2>Rules</h2>
        <span>They count for orders and statements from now on</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <div className="hub-grid">
          <SelectField
            id="m-open"
            label="Marketplace"
            value={state}
            onChange={setState}
            options={[
              { value: 'no', label: 'Closed: only providers and BookOne see it' },
              { value: 'yes', label: 'Open for every company' },
            ]}
          />
          <TextField id="m-limit" label="Most a new provider may owe in fees" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} maxLength={14} />
          {Object.entries(LABELS).map(([k, label]) => (
            <TextField key={k} id={`m-${k}`} label={label} type="number" min={0} value={n[k] ?? ''} onChange={(e) => setN({ ...n, [k]: e.target.value })} />
          ))}
        </div>
        <div className="support-actions">
          <Button variant="primary" type="submit" disabled={busy}>
            Save
          </Button>
        </div>
      </div>
    </form>
  );
}
