import { cents, fromCents } from './money';

/**
 * The cart, kept only in the shopper's browser (design 5.4 "Privacy": cookies only for the cart and Turnstile; here it is
 * local storage, so no cookie at all). Prices kept with a line are for showing the cart only: the checkout asks BookOne for
 * the real price (the quote) and the order is priced by BookOne.
 */
export type CartLine = {
  productId: string;
  quantity: number;
  name: string;
  /** Price with VAT as the product page showed it, for the cart page only. */
  price: string;
  image: string | null;
  option: string | null;
  /** The product page, for the link back. */
  href: string;
};

export const MAX_LINES = 50;
export const MAX_QUANTITY = 999;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function cartKey(host: string): string {
  return `bookone-cart:${host}`;
}

function clampQty(q: unknown): number {
  const n = Math.floor(Number(q));
  if (!Number.isFinite(n) || n < 1) return 0;
  return Math.min(MAX_QUANTITY, n);
}

/** Reads a stored cart, dropping anything that is not a cart line. */
export function readCart(raw: string | null | undefined): CartLine[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    const out: CartLine[] = [];
    for (const item of list.slice(0, MAX_LINES)) {
      const l = (item ?? {}) as Record<string, unknown>;
      const quantity = clampQty(l.quantity);
      if (typeof l.productId !== 'string' || !UUID.test(l.productId) || !quantity) continue;
      if (out.some((x) => x.productId === l.productId)) continue;
      out.push({
        productId: l.productId,
        quantity,
        name: typeof l.name === 'string' ? l.name.slice(0, 200) : '',
        price: typeof l.price === 'string' && /^\d+(\.\d{1,2})?$/.test(l.price) ? l.price : '0.00',
        image: typeof l.image === 'string' && /^https?:\/\//.test(l.image) ? l.image : null,
        option: typeof l.option === 'string' ? l.option.slice(0, 120) : null,
        href: typeof l.href === 'string' && l.href.startsWith('/') && !l.href.startsWith('//') ? l.href : '/products',
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function addLine(cart: CartLine[], line: CartLine): CartLine[] {
  const qty = clampQty(line.quantity);
  if (!qty) return cart;
  const found = cart.find((l) => l.productId === line.productId);
  if (found) return cart.map((l) => (l.productId === line.productId ? { ...l, ...line, quantity: Math.min(MAX_QUANTITY, l.quantity + qty) } : l));
  if (cart.length >= MAX_LINES) return cart;
  return [...cart, { ...line, quantity: qty }];
}

export function setQuantity(cart: CartLine[], productId: string, quantity: number): CartLine[] {
  const qty = clampQty(quantity);
  if (!qty) return cart.filter((l) => l.productId !== productId);
  return cart.map((l) => (l.productId === productId ? { ...l, quantity: qty } : l));
}

export function cartCount(cart: CartLine[]): number {
  return cart.reduce((n, l) => n + l.quantity, 0);
}

/** The cart page's estimate (prices with VAT as shown). The checkout replaces it with BookOne's quote. */
export function cartEstimate(cart: CartLine[]): string {
  return fromCents(cart.reduce((sum, l) => sum + cents(l.price) * l.quantity, 0));
}

/** What the Storefront API's quote and checkout take. */
export function apiLines(cart: CartLine[]): { productId: string; quantity: number }[] {
  return cart.map((l) => ({ productId: l.productId, quantity: l.quantity }));
}
