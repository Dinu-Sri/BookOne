/** A card payment that was started on PayHere's page, kept in this browser tab only, so the shopper can see how it went or try again. */
export type Pay = { url: string; fields: Record<string, string> };
export type StartedPayment = { orderNumber: string; phone: string; pay: Pay };
const KEY = 'bookone-card-payment';

/** The only places a shopper's browser may be sent to with a payment form (also in the content security policy). */
export const PAYHERE_ORIGINS = ['https://www.payhere.lk', 'https://sandbox.payhere.lk'];

export function keepPayment(p: StartedPayment) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // A browser that keeps nothing: the shopper can still pay, and track the order by its number.
  }
}

export function startedPayment(): StartedPayment | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as StartedPayment | null;
    return p?.orderNumber && p.phone && isPayUrl(p.pay?.url) ? p : null;
  } catch {
    return null;
  }
}

export function isPayUrl(url: unknown): url is string {
  return typeof url === 'string' && PAYHERE_ORIGINS.some((o) => url.startsWith(`${o}/`));
}

/** Posts the signed form BookOne made to PayHere's page. */
export function goToPayHere(pay: Pay) {
  if (!isPayUrl(pay.url)) return;
  const form = document.createElement('form');
  form.method = 'post';
  form.action = pay.url;
  for (const [name, value] of Object.entries(pay.fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
}
