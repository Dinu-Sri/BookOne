'use client';

import { cartCount } from '@/lib/cart';
import { useCart } from './cart-store';

/** The number on the cart button. Empty until the browser has read the cart, so the server page and the browser agree. */
export function CartBadge() {
  const n = cartCount(useCart());
  if (!n) return null;
  return (
    <span className="sh-badge" aria-label={`${n} in cart`}>
      {n > 99 ? '99+' : n}
    </span>
  );
}
