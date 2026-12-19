import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { CheckoutForm } from '@/components/checkout-form';
import { TURNSTILE_ORIGIN } from '@/lib/csp';
import { openShop } from '@/lib/shop';
import { strings } from '@/templates/mobile-shop/strings';

export const metadata: Metadata = { title: 'Checkout', robots: { index: false } };

export default async function CheckoutPage() {
  const open = await openShop();
  if (!open) return null;
  const { shop } = open;
  const t = strings();
  if (shop.status !== 'open') {
    return (
      <div className="sh-narrow">
        <h1>{t.checkout}</h1>
        <p className="sh-alert">{t.previewBanner}</p>
      </div>
    );
  }
  const siteKey = (process.env.STOREFRONT_TURNSTILE_SITE_KEY ?? '').trim() || null;
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <div className="sh-wrap sh-checkout-page">
      {siteKey ? <script src={`${TURNSTILE_ORIGIN}/turnstile/v0/api.js`} async defer nonce={nonce} suppressHydrationWarning /> : null}
      <CheckoutForm currency={shop.currency} vat={shop.vat} delivery={shop.delivery} payments={shop.payments} turnstileSiteKey={siteKey} shopName={shop.displayName} />
    </div>
  );
}
