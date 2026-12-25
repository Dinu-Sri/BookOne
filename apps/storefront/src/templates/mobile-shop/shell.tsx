import Link from 'next/link';
import type { ReactNode } from 'react';
import { CartBadge } from '@/components/cart-badge';
import { CartIcon, ChatIcon, CloseIcon, GridIcon, HomeIcon, MailIcon, MenuIcon, PhoneIcon, PinIcon, SearchIcon, TruckIcon } from '@/components/icons';
import { facets } from '@/lib/catalog';
import { telLink, whatsappLink } from '@/lib/links';
import { listProducts } from '@/lib/shop';
import type { CallContext } from '@/lib/api';
import type { Shop } from '@/lib/types';
import { strings } from './strings';
import { str } from './theme';

const NAV_CATEGORIES = 4;

/**
 * Template 1's frame (design 5.4, second look in section 18): announcement, a header with the brand, the menu (shop,
 * categories, own pages, track), search, WhatsApp and the cart; on phones a menu drawer and the bottom bar for one thumb;
 * and a four-column footer. Everything renders on the server and works without JavaScript; only the cart count runs in the
 * browser.
 */
export async function Shell({ shop, ctx, children }: { shop: Shop; ctx: CallContext; children: ReactNode }) {
  const t = strings();
  const announcement = str(shop.settings, 'announcement');
  const footerText = str(shop.settings, 'footerText');
  const wa = whatsappLink(str(shop.settings, 'whatsappNumber'), t.whatsappHello(shop.displayName));
  const tel = telLink(shop.contact.phone);
  const policies = Object.entries(shop.pages).filter(([, text]) => text.trim());
  const links = shop.pageLinks ?? [];
  const menuPages = links.filter((p) => p.placement === 'menu' || p.placement === 'both');
  const footerPages = links.filter((p) => p.placement === 'footer' || p.placement === 'both');
  const categories = facets(await listProducts(ctx))
    .categories.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, NAV_CATEGORIES);
  const year = Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' }).slice(0, 4));

  const navLinks = (
    <>
      <li>
        <Link href="/products">{t.allProducts}</Link>
      </li>
      {categories.map((c) => (
        <li key={c.id}>
          <Link href={`/products?category=${encodeURIComponent(c.id)}`}>{c.name}</Link>
        </li>
      ))}
      {menuPages.map((p) => (
        <li key={p.slug}>
          <Link href={`/pages/${p.slug}`}>{p.title}</Link>
        </li>
      ))}
      <li>
        <Link href="/track">{t.track}</Link>
      </li>
    </>
  );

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
        <div className="sh-wrap sh-top-in">
          <details className="sh-drawer">
            {/* No script: the summary opens and closes the drawer. Open, it also covers the page (a tap outside closes it) and
                shows the close button over the drawer. */}
            <summary className="sh-icon-btn" aria-label={t.menu}>
              <MenuIcon size={22} />
              <span className="sh-drawer-x" aria-hidden>
                <CloseIcon size={20} />
              </span>
            </summary>
            <div className="sh-drawer-panel">
              <div className="sh-drawer-head">
                <span className="sh-drawer-name">{shop.displayName}</span>
              </div>
              <nav aria-label={t.menu}>
                <ul className="sh-drawer-links">{navLinks}</ul>
              </nav>
              {policies.length ? (
                <ul className="sh-drawer-links is-quiet">
                  {policies.map(([key]) => (
                    <li key={key}>
                      <Link href={`/info/${key}`}>{t.pages[key] ?? key}</Link>
                    </li>
                  ))}
                  <li>
                    <Link href="/contact">{t.contact}</Link>
                  </li>
                </ul>
              ) : null}
            </div>
          </details>
          <Link href="/" className={`sh-brand${shop.logoUrl ? ' has-logo' : ''}`} aria-label={shop.logoUrl ? shop.displayName : undefined}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {shop.logoUrl ? <img src={shop.logoUrl} alt="" /> : shop.displayName}
          </Link>
          <form className="sh-search" action="/products" method="get" role="search">
            <label className="sr-only" htmlFor="sh-q">
              {t.search}
            </label>
            <input id="sh-q" name="q" type="search" placeholder={t.searchPlaceholder} autoComplete="off" enterKeyHint="search" maxLength={100} />
            <button type="submit" aria-label={t.search}>
              <SearchIcon size={19} />
            </button>
          </form>
          <div className="sh-top-actions">
            <Link href="/products?search=1" className="sh-icon-btn sh-only-phone" aria-label={t.search}>
              <SearchIcon size={21} />
            </Link>
            {wa ? (
              <a href={wa} className="sh-icon-btn sh-wa-btn" target="_blank" rel="noopener noreferrer" aria-label={t.whatsapp}>
                <ChatIcon size={21} />
              </a>
            ) : null}
            <Link href="/cart" className="sh-icon-btn sh-cart-btn" aria-label={t.cart}>
              <CartIcon size={21} />
              <CartBadge />
            </Link>
          </div>
        </div>
        <nav className="sh-nav" aria-label="Shop">
          <ul className="sh-wrap sh-nav-in">{navLinks}</ul>
        </nav>
      </header>
      <main id="main" className="sh-main">
        {children}
      </main>
      <footer className="sh-foot">
        <div className="sh-wrap sh-foot-grid">
          <div className="sh-foot-about">
            <p className="sh-foot-name">{shop.displayName}</p>
            {footerText ? <p className="sh-foot-text">{footerText}</p> : null}
            {shop.payments.length ? (
              <div className="sh-foot-pay">
                <span className="sh-foot-label">{t.waysToPay}</span>
                <ul>
                  {shop.payments.map((p) => (
                    <li key={p.method}>{p.label}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
          <nav aria-label={t.footerShop}>
            <p className="sh-foot-head">{t.footerShop}</p>
            <ul>
              <li>
                <Link href="/products">{t.allProducts}</Link>
              </li>
              <li>
                <Link href="/products?sort=new">{t.newArrivals}</Link>
              </li>
              {categories.slice(0, 3).map((c) => (
                <li key={c.id}>
                  <Link href={`/products?category=${encodeURIComponent(c.id)}`}>{c.name}</Link>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label={t.footerHelp}>
            <p className="sh-foot-head">{t.footerHelp}</p>
            <ul>
              <li>
                <Link href="/track">{t.track}</Link>
              </li>
              {policies.map(([key]) => (
                <li key={key}>
                  <Link href={`/info/${key}`}>{t.pages[key] ?? key}</Link>
                </li>
              ))}
              {footerPages.map((p) => (
                <li key={p.slug}>
                  <Link href={`/pages/${p.slug}`}>{p.title}</Link>
                </li>
              ))}
            </ul>
          </nav>
          <div>
            <p className="sh-foot-head">{t.footerContact}</p>
            <ul className="sh-foot-contact">
              {tel ? (
                <li>
                  <a href={tel}>
                    <PhoneIcon size={16} /> {shop.contact.phone}
                  </a>
                </li>
              ) : null}
              {wa ? (
                <li>
                  <a href={wa} target="_blank" rel="noopener noreferrer">
                    <ChatIcon size={16} /> {t.whatsapp}
                  </a>
                </li>
              ) : null}
              {shop.contact.email ? (
                <li>
                  <a href={`mailto:${shop.contact.email}`}>
                    <MailIcon size={16} /> {shop.contact.email}
                  </a>
                </li>
              ) : null}
              {shop.contact.address ? (
                <li>
                  <span>
                    <PinIcon size={16} /> {shop.contact.address}
                  </span>
                </li>
              ) : null}
              <li>
                <Link href="/contact">{t.contact}</Link>
              </li>
            </ul>
          </div>
        </div>
        <div className="sh-wrap sh-foot-base">
          <span>{t.allRights(shop.displayName, year)}</span>
          <span className="sh-foot-by">{t.poweredBy}</span>
        </div>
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
