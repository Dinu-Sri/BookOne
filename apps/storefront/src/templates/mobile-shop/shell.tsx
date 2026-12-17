import Link from 'next/link';
import type { ReactNode } from 'react';
import { CartBadge } from '@/components/cart-badge';
import { CartIcon, ChatIcon, GridIcon, HomeIcon, SearchIcon, TruckIcon } from '@/components/icons';
import { whatsappLink } from '@/lib/links';
import type { Shop } from '@/lib/types';
import { strings } from './strings';
import { str } from './theme';

/**
 * Template 1's frame (design 5.4): announcement, top bar with search and cart, the page, the footer with the policies, and a
 * bottom menu for one thumb. Everything here renders on the server; only the cart count runs in the browser.
 */
export function Shell({ shop, children }: { shop: Shop; children: ReactNode }) {
  const t = strings();
  const announcement = str(shop.settings, 'announcement');
  const footerText = str(shop.settings, 'footerText');
  const wa = whatsappLink(str(shop.settings, 'whatsappNumber'), t.whatsappHello(shop.displayName));
  const pages = Object.entries(shop.pages).filter(([, text]) => text.trim());
  return (
    <>
      <a className="sh-skip" href="#main">
        {t.skip}
      </a>
      {shop.preview ? (
        <div className="sh-preview" role="status">
          {t.previewBanner}
        </div>
      ) : null}
      {announcement ? <div className="sh-announce">{announcement}</div> : null}
      <header className="sh-top">
        <div className="sh-top-in">
          <Link href="/" className="sh-brand">
            {shop.displayName}
          </Link>
          <form className="sh-search" action="/products" method="get" role="search">
            <label className="sr-only" htmlFor="sh-q">
              {t.search}
            </label>
            <input id="sh-q" name="q" type="search" placeholder={t.searchPlaceholder} autoComplete="off" enterKeyHint="search" maxLength={100} />
            <button type="submit" aria-label={t.search}>
              <SearchIcon size={20} />
            </button>
          </form>
          <nav className="sh-top-links" aria-label="Shop">
            <Link href="/products">{t.shop}</Link>
            <Link href="/track">{t.track}</Link>
            {wa ? (
              <a href={wa} className="sh-icon-btn" target="_blank" rel="noopener noreferrer" aria-label={t.whatsapp}>
                <ChatIcon size={20} />
              </a>
            ) : null}
            <Link href="/cart" className="sh-icon-btn sh-cart-btn" aria-label={t.cart}>
              <CartIcon size={20} />
              <CartBadge />
            </Link>
          </nav>
        </div>
      </header>
      <main id="main" className="sh-main">
        {children}
      </main>
      <footer className="sh-foot">
        <div className="sh-foot-in">
          <div>
            <p className="sh-foot-name">{shop.displayName}</p>
            {footerText ? <p className="sh-foot-text">{footerText}</p> : null}
            {shop.contact.phone ? <p className="sh-foot-text">{shop.contact.phone}</p> : null}
          </div>
          <nav aria-label="Policies" className="sh-foot-links">
            {pages.map(([key]) => (
              <Link key={key} href={`/info/${key}`}>
                {t.pages[key] ?? key}
              </Link>
            ))}
            <Link href="/contact">{t.contact}</Link>
            <Link href="/track">{t.track}</Link>
          </nav>
        </div>
        <p className="sh-foot-by">{t.poweredBy}</p>
      </footer>
      <nav className="sh-bottom" aria-label="Menu">
        <Link href="/">
          <HomeIcon />
          <span>{t.home}</span>
        </Link>
        <Link href="/products">
          <GridIcon />
          <span>{t.shop}</span>
        </Link>
        <Link href="/products?search=1">
          <SearchIcon />
          <span>{t.search}</span>
        </Link>
        <Link href="/cart" className="sh-cart-btn">
          <CartIcon />
          <span>{t.cart}</span>
          <CartBadge />
        </Link>
        <Link href="/track">
          <TruckIcon />
          <span>{t.track}</span>
        </Link>
      </nav>
    </>
  );
}

/** Closed, missing or busy: one calm message instead of the shop. */
export function Notice({ title, text, shop }: { title: string; text: string; shop?: Shop | null }) {
  return (
    <main id="main" className="sh-notice">
      <div className="sh-notice-card">
        {shop ? <p className="sh-notice-shop">{shop.displayName}</p> : null}
        <h1>{title}</h1>
        <p>{text}</p>
        {shop?.contact.phone ? (
          <p>
            <a className="sh-btn sh-btn-secondary" href={`tel:${shop.contact.phone}`}>
              {shop.contact.phone}
            </a>
          </p>
        ) : null}
      </div>
    </main>
  );
}
