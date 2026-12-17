'use client';

import { useSyncExternalStore } from 'react';
import { addLine, cartKey, readCart, setQuantity, type CartLine } from '@/lib/cart';

/**
 * The cart in this browser's local storage, shared by the badge, the product page, the cart and the checkout. Each shop
 * address has its own storage, so carts never mix between shops. Other tabs see changes through the storage event.
 */
const EVENT = 'bookone-cart';
let cached: { raw: string | null; cart: CartLine[] } = { raw: null, cart: [] };
const EMPTY: CartLine[] = [];

function key(): string {
  return cartKey(window.location.host);
}

function snapshot(): CartLine[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key());
  } catch {
    return EMPTY;
  }
  if (raw !== cached.raw) cached = { raw, cart: readCart(raw) };
  return cached.cart;
}

function write(cart: CartLine[]) {
  try {
    window.localStorage.setItem(key(), JSON.stringify(cart));
  } catch {
    // Private windows may refuse storage; the cart then lasts only for this page.
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(fn: () => void) {
  window.addEventListener(EVENT, fn);
  window.addEventListener('storage', fn);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener('storage', fn);
  };
}

export function useCart(): CartLine[] {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

const noop = () => () => {};

/** False while the page is still the server's HTML: the cart in this browser has not been read yet, so it is not "empty". */
export function useCartReady(): boolean {
  return useSyncExternalStore(noop, () => true, () => false);
}

export const cartActions = {
  add(line: CartLine) {
    write(addLine(snapshot(), line));
  },
  setQuantity(productId: string, quantity: number) {
    write(setQuantity(snapshot(), productId, quantity));
  },
  clear() {
    write([]);
  },
};
