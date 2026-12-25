'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CANCELLATION, SERVICE_KIND, servicePrice } from '@bookone/partners';
import { hideServicesAction, placeOrderAction } from '@/app/actions/marketplace';
import { day, useSupportWrite } from '@/components/support/use-write';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';
import type { Offer, OfferDetail } from '@/lib/marketplace';

export const rated = (o: { rating: number | null; reviews: number }) => (o.rating === null ? 'New' : `${o.rating.toFixed(1)} of 5 (${o.reviews})`);

/** Services → Find a service (design 12.2): what approved providers offer, by category. */
export function BrowseServices({ offers, suggested }: { offers: Offer[]; suggested: Record<string, string> }) {
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const names = new Map(offers.map((o) => [o.category, o.categoryName]));
  const words = search.trim().toLowerCase();
  const rows = offers.filter((o) => (!category || o.category === category) && (!words || `${o.title} ${o.summary} ${o.providerName} ${o.districts.join(' ')}`.toLowerCase().includes(words)));
  const hints = Object.entries(suggested).filter(([c]) => names.has(c));
  return (
    <section className="ux-card" aria-label="Find a service">
      <div className="ux-card-body stack" style={{ gap: 12, paddingTop: 16 }}>
        {hints.map(([c, why]) => (
          <div key={c} className="hub-notice">
            {why}{' '}
            <button type="button" className="service-link" onClick={() => setCategory(c)}>
              See {names.get(c)}
            </button>
          </div>
        ))}
        {offers.length === 0 ? (
          <p className="muted-line">No provider offers a service yet.</p>
        ) : (
          <>
            <div className="hub-grid">
              <TextField id="service-search" label="Search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={80} placeholder="Service, provider or district" />
              <SelectField id="service-category" label="Category" value={category} onChange={setCategory} options={[{ value: '', label: 'All categories' }, ...[...names].map(([value, label]) => ({ value, label }))]} />
            </div>
            {rows.length === 0 ? (
              <p className="muted-line">Nothing matches.</p>
            ) : (
              <PagedTable
                key={`${category}|${words}`}
                head={
                  <tr>
                    <th>Service</th>
                    <th>Provider</th>
                    <th>Rating</th>
                    <th className="th-num">Price</th>
                  </tr>
                }
                rows={rows.map((o) => (
                  <tr key={o.id}>
                    <td className="asset-wrap">
                      <Link href={`/services/${o.id}`}>{o.title}</Link>
                      <div className="muted-line">{o.summary}</div>
                    </td>
                    <td className="asset-wrap">
                      {o.providerName}
                      <div className="muted-line">
                        {o.categoryName}
                        {o.districts.length ? ` · ${o.districts.join(', ')}` : ''}
                      </div>
                    </td>
                    <td className="billing-nowrap">{rated(o)}</td>
                    <td className="td-num billing-nowrap">{servicePrice(o)}</td>
                  </tr>
                ))}
              />
            )}
          </>
        )}
        <p className="muted-line">Providers are independent businesses that BookOne checked. You order from them and pay them directly; BookOne keeps the order, the messages and the steps in one place.</p>
      </div>
    </section>
  );
}

export function HideServices({ hidden }: { hidden: boolean }) {
  const { write, busy } = useSupportWrite();
  return (
    <section className="ux-card" aria-label="Menu">
      <div className="ux-card-body">
        <div className="ux-row">
          <div className="ux-row-text">
            <strong>{hidden ? 'Services is not in the menu' : 'Not interested in services?'}</strong>
            <span>{hidden ? 'Nobody in your company sees it. You find this page again under Company → Support partner.' : 'Take Services out of the menu for everyone in your company. Open orders go on.'}</span>
          </div>
          <Button variant="secondary" type="button" disabled={busy} onClick={() => void write(hideServicesAction, { hidden: hidden ? 'no' : 'yes' })}>
            {hidden ? 'Show it again' : 'Hide it'}
          </Button>
        </div>
      </div>
    </section>
  );
}

function OrderForm({ d, canBuy }: { d: OfferDetail; canBuy: boolean }) {
  const router = useRouter();
  const { write, busy } = useSupportWrite();
  const [answers, setAnswers] = useState<string[]>(d.version.questions.map(() => ''));
  const [address, setAddress] = useState('');
  const [agree, setAgree] = useState(false);
  const quote = d.offer.kind === 'quote' || d.offer.kind === 'from';
  const ready = agree && d.version.questions.every((q, i) => !q.required || answers[i]!.trim()) && (!d.goods || address.trim().length > 5);
  if (!canBuy) return <p className="muted-line">An owner or admin, or someone who enters purchases, can order.</p>;
  return (
    <form
      className="ux-card"
      aria-label="Order"
      onSubmit={(e) => {
        e.preventDefault();
        void write(placeOrderAction, { listingId: d.offer.id, versionId: d.version.id, termsId: d.terms?.id ?? '', answers: JSON.stringify(answers), deliveryAddress: address }, (r) => router.push(`/services/orders/${r.id}`));
      }}
    >
      <div className="ux-card-head">
        <h2>{quote ? 'Ask for a quote' : 'Order'}</h2>
        <span>{quote ? 'You pay nothing until you accept a quote' : `${servicePrice(d.offer)}, paid to ${d.offer.providerName}`}</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        {d.version.questions.map((q, i) => (
          <TextAreaField key={i} id={`answer-${i}`} label={q.required ? q.ask : `${q.ask} (optional)`} value={answers[i]!} onChange={(e) => setAnswers(answers.map((a, n) => (n === i ? e.target.value : a)))} rows={2} maxLength={2000} />
        ))}
        {d.goods ? <TextAreaField id="order-address" label="Deliver to" value={address} onChange={(e) => setAddress(e.target.value)} rows={2} maxLength={500} /> : null}
        {d.version.accessJob ? <p className="hub-notice">This service works in your books: {d.version.accessReason} You approve the access yourself, and it ends after the order.</p> : null}
        {d.terms ? (
          <details className="hub-terms">
            <summary>
              {d.terms.title}, version {d.terms.version}
            </summary>
            <div className="hub-terms-text" tabIndex={0}>
              {d.terms.body}
            </div>
          </details>
        ) : null}
        <div className="support-checks">
          <label>
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> We accept the marketplace terms
          </label>
        </div>
        <div className="support-actions">
          <Button variant="primary" type="submit" disabled={busy || !ready}>
            {quote ? 'Ask for a quote' : 'Order'}
          </Button>
        </div>
      </div>
    </form>
  );
}

const Words = ({ title, text }: { title: string; text: string | null }) =>
  text ? (
    <section className="ux-card" aria-label={title}>
      <div className="ux-card-head">
        <h2>{title}</h2>
      </div>
      <div className="ux-card-body">
        <p className="support-body">{text}</p>
      </div>
    </section>
  ) : null;

/** One service with its provider, and the form to order it. */
export function OfferView({ d, canBuy }: { d: OfferDetail; canBuy: boolean }) {
  const v = d.version;
  return (
    <div className="stack support-ticket" style={{ gap: 16 }}>
      <div className="party-form-top support-top">
        <FormBackLink href="/services" parent="Services" />
        <div className="support-title">
          <h1>{v.title}</h1>
          <Badge tone="neutral">{d.offer.categoryName}</Badge>
        </div>
        <strong className="service-price">{servicePrice(d.offer)}</strong>
      </div>
      <div className="support-columns">
        <div className="stack" style={{ gap: 16 }}>
          <Words title="What you get" text={v.description} />
          <Words title="Included" text={v.included} />
          <Words title="Not included" text={v.excluded} />
          {d.openOrder ? (
            <div className="hub-notice" role="status">
              You have this service already. <Link href={`/services/orders/${d.openOrder}`}>Open the order</Link>
            </div>
          ) : null}
          <OrderForm d={d} canBuy={canBuy} />
          {d.reviews.length ? (
            <section className="ux-card" aria-label="Reviews">
              <div className="ux-card-head">
                <h2>Reviews</h2>
                <span>{rated(d.offer)}</span>
              </div>
              <ol className="support-thread">
                {d.reviews.map((r, i) => (
                  <li key={i}>
                    <p className="support-who">
                      <strong>{r.rating} of 5</strong> <span className="muted-line">{day(r.at)}</span>
                    </p>
                    {r.body ? <p className="support-body">{r.body}</p> : null}
                    {r.reply ? <p className="muted-line">The provider: {r.reply}</p> : null}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </div>
        <aside className="ux-card support-facts" aria-label="About this service">
          <dl>
            <dt>Provider</dt>
            <dd>
              <strong>{d.offer.providerName}</strong>
              {d.about ? <span>{d.about}</span> : null}
            </dd>
            {d.membership ? (
              <>
                <dt>Registration</dt>
                <dd>{d.membership}</dd>
              </>
            ) : null}
            {d.showRatings ? (
              <>
                <dt>Rating</dt>
                <dd>{rated(d.offer)}</dd>
              </>
            ) : null}
            <dt>Finished orders</dt>
            <dd>{d.offer.finished}</dd>
            {d.onTimePct !== null ? (
              <>
                <dt>Delivered on time</dt>
                <dd>{d.onTimePct}%</dd>
              </>
            ) : null}
            {d.replyHours !== null ? (
              <>
                <dt>Answers in about</dt>
                <dd>{d.replyHours < 1 ? 'an hour' : `${Math.round(d.replyHours)} hours`}</dd>
              </>
            ) : null}
            <dt>Price</dt>
            <dd>{SERVICE_KIND[v.kind]?.label ?? v.kind}</dd>
            {v.kind !== 'subscription' ? (
              <>
                <dt>Delivered in</dt>
                <dd>
                  {v.deliveryDays} {v.deliveryDays === 1 ? 'day' : 'days'} after you pay
                </dd>
                <dt>Changes</dt>
                <dd>{v.revisions === 0 ? 'None included' : `${v.revisions} ${v.revisions === 1 ? 'round' : 'rounds'} included`}</dd>
              </>
            ) : null}
            {v.districts.length || d.district ? (
              <>
                <dt>Where</dt>
                <dd>{v.districts.length ? v.districts.join(', ') : d.district}</dd>
              </>
            ) : null}
            {v.languages.length ? (
              <>
                <dt>Languages</dt>
                <dd>{v.languages.join(', ')}</dd>
              </>
            ) : null}
            <dt>If you cancel</dt>
            <dd>{v.cancellationText ?? CANCELLATION[v.cancellation]?.text}</dd>
            {v.warranty ? (
              <>
                <dt>Warranty</dt>
                <dd>{v.warranty}</dd>
              </>
            ) : null}
          </dl>
          {d.notice ? <p className="muted-line service-notice">{d.notice}</p> : null}
        </aside>
      </div>
    </div>
  );
}
