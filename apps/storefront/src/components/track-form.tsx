'use client';

import { useActionState } from 'react';
import { trackOrder, type TrackState } from '@/app/actions';
import { formatMoney } from '@/lib/money';
import { strings } from '@/templates/mobile-shop/strings';

const START: TrackState = { order: null, error: null, orderNumber: '', phone: '' };

/** "Track my order" (design 5.5 step 8): order number plus phone. Works without JavaScript too (a plain form post). */
export function TrackForm() {
  const t = strings();
  const [state, action, pending] = useActionState(trackOrder, START);
  const o = state.order;
  return (
    <>
      <form action={action} className="sh-box sh-track">
        <p className="sh-muted">{t.trackHelp}</p>
        <label className="sh-field">
          <span>{t.orderNumber}</span>
          <input name="orderNumber" required maxLength={40} defaultValue={state.orderNumber} autoCapitalize="characters" placeholder="e.g. SHOP-261217-0001" />
        </label>
        <label className="sh-field">
          <span>{t.phone}</span>
          <input name="phone" type="tel" inputMode="tel" required maxLength={20} defaultValue={state.phone} placeholder="077 123 4567" />
        </label>
        {state.error ? (
          <p className="sh-alert" role="alert">
            {state.error}
          </p>
        ) : null}
        <button type="submit" className="sh-btn sh-btn-block" disabled={pending} aria-busy={pending || undefined}>
          {t.trackButton}
        </button>
      </form>
      {o ? (
        <section className="sh-box" aria-live="polite" aria-labelledby="h-order">
          <h2 id="h-order">{o.orderNumber}</h2>
          <dl className="sh-sum">
            <div>
              <dt>{t.status}</dt>
              <dd>
                <strong>{o.status}</strong>
              </dd>
            </div>
            <div>
              <dt>{t.placed}</dt>
              <dd>{new Date(o.placedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' })}</dd>
            </div>
            {o.delivery ? (
              <div>
                <dt>{t.delivery}</dt>
                <dd>{o.delivery}</dd>
              </div>
            ) : null}
            {o.payment ? (
              <div>
                <dt>{t.payment}</dt>
                <dd>{o.payment}</dd>
              </div>
            ) : null}
            <div className="sh-sum-total">
              <dt>{t.total}</dt>
              <dd className="sh-num">{formatMoney(o.total, o.currency)}</dd>
            </div>
          </dl>
          {o.shipments.length ? (
            <>
              <h3>{t.shipments}</h3>
              <ul className="sh-ship">
                {o.shipments.map((s, i) => (
                  <li key={i}>
                    {s.carrier ?? ''} {s.trackingNumber ? `· ${t.trackingNumber} ${s.trackingNumber}` : ''}{' '}
                    {s.trackingUrl && /^https:\/\//.test(s.trackingUrl) ? (
                      <a href={s.trackingUrl} target="_blank" rel="noopener noreferrer">
                        {t.trackParcel}
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
