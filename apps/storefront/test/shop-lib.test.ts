import { describe, expect, it } from 'vitest';
import { buildCsp } from '@/lib/csp';
import { clientIp, mainAddress, shopHost } from '@/lib/host';
import { isPayUrl } from '@/lib/pay';
import { cents, formatMoney, fromCents } from '@/lib/money';
import { addLine, apiLines, cartCount, cartEstimate, readCart, setQuantity, type CartLine } from '@/lib/cart';
import { internationalNumber, mapsLink, telLink, whatsappLink } from '@/lib/links';
import { looksLikeToken, previewCookieName } from '@/lib/preview';
import { buyables, cardPrice, facets, filterProducts, productJsonLd, readSort, related, safeJson, stockState } from '@/lib/catalog';
import { onColor, themeVars } from '@/templates/mobile-shop/theme';
import type { Product } from '@/lib/types';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

function product(over: Partial<Product> & { id: string; name: string }): Product {
  return {
    sku: over.id.slice(0, 4),
    type: 'simple',
    status: 'active',
    shortName: null,
    descriptionHtml: null,
    descriptionText: null,
    brand: null,
    categories: [],
    minOrderQty: '1',
    maxOrderQty: null,
    options: [],
    updatedAt: '2026-12-01T00:00:00.000Z',
    price: { price: '1000.00', priceWithVat: '1180.00' },
    inventory: { trackInventory: true, available: '10.0000', allowBackorder: false },
    ...over,
  };
}

describe('content security policy (design 5.1 safeguard 4)', () => {
  it('needs the nonce for scripts, allows only Turnstile from outside and forbids framing', () => {
    const csp = buildCsp('abc123');
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic' https://challenges.cloudflare.com");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("form-action 'self' https://www.payhere.lk https://sandbox.payhere.lk;");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain('upgrade-insecure-requests');
    expect(buildCsp('x', { dev: true })).toContain("'unsafe-eval'");
  });
});

describe('the address names the shop', () => {
  it('passes real addresses on and maps {site}.localhost only outside production', () => {
    expect(shopHost('Lanka-Tea.bookone.lk:443', { NODE_ENV: 'production' })).toBe('lanka-tea.bookone.lk');
    expect(shopHost('lanka-tea.localhost:3200', { NODE_ENV: 'development' })).toBe('lanka-tea.bookone.lk');
    expect(shopHost('lanka-tea.localhost:3200', { NODE_ENV: 'development', STOREFRONT_BASE_DOMAIN: 'clossyan.com' })).toBe('lanka-tea.clossyan.com');
    expect(shopHost('lanka-tea.localhost', { NODE_ENV: 'production' })).toBe('lanka-tea.localhost');
    expect(shopHost('a.b.localhost', { NODE_ENV: 'development' })).toBeNull();
    expect(shopHost('localhost', { NODE_ENV: 'development' })).toBeNull();
    expect(shopHost('<script>', { NODE_ENV: 'production' })).toBeNull();
    expect(shopHost(null, {})).toBeNull();
  });

  it('leads another address of the shop to its main one, and nowhere else', () => {
    const live = { production: true, preview: false };
    expect(mainAddress('tea.bookone.lk', 'www.tea.lk', '/products?x=1', live)).toBe('https://www.tea.lk/products?x=1');
    expect(mainAddress('www.tea.lk', 'www.tea.lk', '/', live)).toBeNull();
    expect(mainAddress('tea.bookone.lk', null, '/', live)).toBeNull();
    expect(mainAddress('tea.bookone.lk', 'www.tea.lk', '/', { ...live, preview: true })).toBeNull();
    expect(mainAddress('tea.bookone.lk', 'www.tea.lk', '/', { ...live, production: false })).toBeNull();
    for (const path of ['//evil.example', '/\\\\evil.example', 'https://evil.example', null]) expect(mainAddress('tea.bookone.lk', 'www.tea.lk', path, live)).toBe('https://www.tea.lk/');
  });

  it('sends a payment form only to PayHere', () => {
    expect(isPayUrl('https://www.payhere.lk/pay/checkout')).toBe(true);
    expect(isPayUrl('https://sandbox.payhere.lk/pay/checkout')).toBe(true);
    for (const url of ['https://www.payhere.lk.evil.example/pay', 'http://www.payhere.lk/pay', 'javascript:alert(1)', undefined]) expect(isPayUrl(url)).toBe(false);
  });

  it('takes the shopper IP from Cloudflare first', () => {
    const h = (m: Record<string, string>) => (n: string) => m[n] ?? null;
    expect(clientIp(h({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '9.9.9.9' }))).toBe('1.2.3.4');
    expect(clientIp(h({ 'x-forwarded-for': '5.6.7.8, 10.0.0.1' }))).toBe('5.6.7.8');
    expect(clientIp(h({}))).toBe('unknown');
  });
});

describe('money', () => {
  it('formats and adds exact cents', () => {
    expect(formatMoney('1805.4')).toBe('LKR 1,805.40');
    expect(formatMoney('x')).toBe('');
    expect(cents('1805.40')).toBe(180540);
    expect(cents('7')).toBe(700);
    expect(cents('bad')).toBe(0);
    expect(fromCents(180540)).toBe('1805.40');
    expect(fromCents(-5)).toBe('-0.05');
  });
});

describe('cart in the browser', () => {
  const line = (id: string, quantity = 1, price = '1180.00'): CartLine => ({ productId: id, quantity, name: 'Tea', price, image: null, option: null, href: `/products/${id}` });

  it('adds, merges, changes and removes lines', () => {
    let cart = addLine([], line(A, 2));
    cart = addLine(cart, line(A, 3));
    cart = addLine(cart, line(B, 1, '500.50'));
    expect(cart.map((l) => [l.productId, l.quantity])).toEqual([[A, 5], [B, 1]]);
    expect(cartCount(cart)).toBe(6);
    expect(cartEstimate(cart)).toBe('6400.50');
    cart = setQuantity(cart, A, 1);
    expect(cartCount(cart)).toBe(2);
    cart = setQuantity(cart, B, 0);
    expect(cart.map((l) => l.productId)).toEqual([A]);
    expect(apiLines(cart)).toEqual([{ productId: A, quantity: 1 }]);
    expect(addLine(cart, line(B, 0))).toEqual(cart);
  });

  it('reads only well-formed stored lines', () => {
    const stored = JSON.stringify([
      line(A, 2),
      { productId: 'not-a-uuid', quantity: 1 },
      { productId: B, quantity: -3 },
      { ...line(A, 1) },
      { productId: B, quantity: 5000, name: 'x', price: '1e9', image: 'javascript:alert(1)', href: '//evil.example' },
    ]);
    const cart = readCart(stored);
    expect(cart).toHaveLength(2);
    expect(cart[1]).toMatchObject({ productId: B, quantity: 999, price: '0.00', image: null, href: '/products' });
    expect(readCart('{bad')).toEqual([]);
    expect(readCart(null)).toEqual([]);
  });
});

describe('contact links', () => {
  it('turns Sri Lankan numbers into WhatsApp and call links', () => {
    expect(internationalNumber('077 123 4567')).toBe('94771234567');
    expect(internationalNumber('+94771234567')).toBe('94771234567');
    expect(whatsappLink('0771234567', 'Hi & bye')).toBe('https://wa.me/94771234567?text=Hi%20%26%20bye');
    expect(whatsappLink('', 'x')).toBeNull();
    expect(telLink('011 234 5678')).toBe('tel:0112345678');
    expect(telLink('12')).toBeNull();
    expect(mapsLink('12 Temple Road, Kandy')).toContain('query=12%20Temple%20Road%2C%20Kandy');
    expect(mapsLink('  ')).toBeNull();
  });
});

describe('preview cookie', () => {
  it('is __Host- in production and checks only the token shape', () => {
    expect(previewCookieName(true)).toBe('__Host-bookone-preview');
    expect(previewCookieName(false)).toBe('bookone-preview');
    expect(looksLikeToken('abcdefghijklmnopqrstuvwxyz.ABCDEF_-')).toBe(true);
    expect(looksLikeToken('short.x')).toBe(false);
    expect(looksLikeToken('has spaces in it and is long.enough')).toBe(false);
  });
});

describe('products in the shop', () => {
  const tea = product({ id: A, name: 'Black tea', categories: [{ id: 'c-tea', name: 'Tea', path: ['Tea'] }], brand: { id: 'b1', name: 'Lanka' }, createdAt: '2026-12-02T00:00:00.000Z' });
  const mug = product({
    id: B,
    name: 'Mug',
    type: 'variable',
    price: undefined,
    inventory: undefined,
    createdAt: '2026-12-01T00:00:00.000Z',
    variants: [
      { id: 'v1', sku: 'M-R', options: [{ name: 'Colour', value: 'Red' }], status: 'active', price: { price: '500.00', priceWithVat: '590.00' }, inventory: { trackInventory: true, available: '0', allowBackorder: false } },
      { id: 'v2', sku: 'M-B', options: [{ name: 'Colour', value: 'Blue' }], status: 'active', price: { price: '600.00', priceWithVat: '708.00' }, inventory: { trackInventory: true, available: '3', allowBackorder: false } },
      { id: 'v3', sku: 'M-G', options: [{ name: 'Colour', value: 'Green' }], status: 'archived', price: { price: '1.00', priceWithVat: '1.18' } },
    ],
  });
  const noPrice = product({ id: '33333333-3333-3333-3333-333333333333', name: 'Hidden', price: undefined });

  it('reads stock as a shopper needs it', () => {
    expect(stockState({ trackInventory: true, available: '0', allowBackorder: false })).toEqual({ kind: 'out' });
    expect(stockState({ trackInventory: true, available: '0', allowBackorder: true })).toEqual({ kind: 'backorder' });
    expect(stockState({ trackInventory: true, available: '3.0000', allowBackorder: false })).toEqual({ kind: 'few_left', left: 3 });
    expect(stockState({ trackInventory: false, available: null, allowBackorder: false })).toEqual({ kind: 'in_stock' });
  });

  it('offers active variants and shows the lowest price as "from"', () => {
    expect(buyables(mug).map((b) => b.label)).toEqual(['Red', 'Blue']);
    expect(cardPrice(mug)).toEqual({ price: '590.00', from: true, compareAt: null });
    expect(cardPrice(tea)).toEqual({ price: '1180.00', from: false, compareAt: null });
  });

  it('filters, sorts and lists facets; products without a price are left out', () => {
    const all = [mug, tea, noPrice];
    expect(filterProducts(all, {}).map((p) => p.name)).toEqual(['Black tea', 'Mug']);
    expect(filterProducts(all, { sort: 'price-asc' }).map((p) => p.name)).toEqual(['Mug', 'Black tea']);
    expect(filterProducts(all, { sort: 'price-desc' }).map((p) => p.name)).toEqual(['Black tea', 'Mug']);
    expect(filterProducts(all, { categoryId: 'c-tea' }).map((p) => p.name)).toEqual(['Black tea']);
    expect(filterProducts(all, { categoryId: 'c-parent' }, [{ id: 'c-tea', name: 'Tea', parentId: 'c-parent' }, { id: 'c-parent', name: 'Drinks', parentId: null }]).map((p) => p.name)).toEqual(['Black tea']);
    expect(filterProducts(all, { brandId: 'b1' }).map((p) => p.name)).toEqual(['Black tea']);
    expect(filterProducts(all, { min: '600', max: '2000' }).map((p) => p.name)).toEqual(['Black tea']);
    expect(filterProducts([product({ id: A, name: 'Gone', inventory: { trackInventory: true, available: '0', allowBackorder: false } })], { inStockOnly: true })).toEqual([]);
    expect(facets(all)).toEqual({ categories: [{ id: 'c-tea', name: 'Tea', count: 1 }], brands: [{ id: 'b1', name: 'Lanka', count: 1 }] });
    expect(readSort('price-asc')).toBe('price-asc');
    expect(readSort('drop table')).toBe('new');
    expect(related(tea, all).map((p) => p.name)).toEqual(['Mug']);
  });

  it('describes a product for search engines without breaking out of its script tag', () => {
    const ld = productJsonLd(mug, 'https://lanka-tea.bookone.lk/products/x', 'LKR');
    expect(ld.offers).toEqual([
      { '@type': 'Offer', price: '590.00', priceCurrency: 'LKR', availability: 'https://schema.org/OutOfStock', url: 'https://lanka-tea.bookone.lk/products/x', name: 'Red' },
      { '@type': 'Offer', price: '708.00', priceCurrency: 'LKR', availability: 'https://schema.org/InStock', url: 'https://lanka-tea.bookone.lk/products/x', name: 'Blue' },
    ]);
    expect(safeJson({ name: '</script><script>alert(1)</script>' })).not.toContain('</script>');
  });
});

describe('template 1 theme', () => {
  it('uses only checked colours and listed fonts', () => {
    expect(themeVars({ primaryColor: '#1F5FBF', accentColor: 'red;}body{', font: 'Comic Sans' })).toMatchObject({
      '--shop-primary': '#1f5fbf',
      '--shop-accent': '#f59e0b',
      '--shop-font': expect.stringContaining('Inter'),
    });
    expect(onColor('#ffffff')).toBe('#111827');
    expect(onColor('#1f5fbf')).toBe('#ffffff');
  });
});
