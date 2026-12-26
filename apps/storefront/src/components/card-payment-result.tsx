'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { cardPaymentState } from '@/app/actions';
import { goToPayHere, startedPayment, type StartedPayment } from '@/lib/pay';
import { strings } from '@/templates/mobile-shop/strings';

/** After PayHere's page: asks BookOne whether the money arrived, for up to a minute, and lets the shopper pay again. */
export function CardPaymentResult({ stopped, shopName }: { stopped: boolean; shopName: string }) {
  const t = strings();
  const [started, setStarted] = useState<StartedPayment | null>(null);
  const [state, setState] = useState<'checking' | 'paid' | 'waiting' | 'cancelled' | 'unknown'>('checking');

  useEffect(() => {
    const p = startedPayment();
    setStarted(p);
    if (!p) return setState('unknown');
    let stop = false;
    void (async () => {
      for (let i = 0; i < (stopped ? 1 : 12) && !stop; i++) {
        const s = await cardPaymentState(p.orderNumber, p.phone).catch(() => null);
        if (stop) return;
        if (s === 'paid' || s === 'cancelled') return setState(s);
        if (!stopped) await new Promise((r) => setTimeout(r, 5_000));
      }
      if (!stop) setState('waiting');
    })();
    return () => {
      stop = true;
    };
  }, [stopped]);

  const title = state === 'paid' ? t.thanks : state === 'checking' ? t.checkingPayment : state === 'cancelled' ? t.orderCancelled : t.notPaidYet;
  return (
    <section className="sh-receipt" aria-live="polite" aria-busy={state === 'checking' || undefined}>
      <h1>{title}</h1>
      {started ? (
        <p className="sh-receipt-number">
          {t.orderNumber}: <strong>{started.orderNumber}</strong>
        </p>
      ) : null}
      {state === 'paid' ? <p>{t.cardPaid(shopName)}</p> : null}
      {state === 'waiting' ? <p>{stopped ? t.cardStopped : t.cardWaiting}</p> : null}
      {state === 'cancelled' ? <p>{t.cardCancelled(shopName)}</p> : null}
      {state === 'unknown' ? <p>{t.cardUnknown}</p> : null}
      <div className="sh-row">
        {state === 'waiting' && started ? (
          <button type="button" className="sh-btn" onClick={() => goToPayHere(started.pay)}>
            {t.payByCard}
          </button>
        ) : null}
        <Link className="sh-btn sh-btn-secondary" href="/track">
          {t.track}
        </Link>
      </div>
    </section>
  );
}
