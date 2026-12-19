import type { Metadata } from 'next';
import { CartView } from '@/components/cart-view';
import { openShop } from '@/lib/shop';
import { strings } from '@/templates/mobile-shop/strings';

export const metadata: Metadata = { title: 'Cart', robots: { index: false } };

export default async function CartPage() {
  const open = await openShop();
  if (!open) return null;
  const t = strings();
  return (
    <div className="sh-wrap sh-cart-page">
      <h1>{t.cart}</h1>
      <CartView
        currency={open.shop.currency}
        canOrder={open.shop.status === 'open'}
        words={{ loading: t.cartLoading, empty: t.cartEmpty, continueShopping: t.continueShopping, remove: t.remove, estimate: t.estimate, estimateNote: t.estimateNote, checkout: t.checkout, quantity: t.quantity }}
      />
    </div>
  );
}
