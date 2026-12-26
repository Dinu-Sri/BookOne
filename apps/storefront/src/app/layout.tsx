import type { Metadata, Viewport } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { leadToMainAddress, loadShop } from '@/lib/shop';
import { Notice, Shell } from '@/templates/mobile-shop/shell';
import { strings } from '@/templates/mobile-shop/strings';
import { str, themeVars } from '@/templates/mobile-shop/theme';
import './globals.css';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const state = await loadShop();
  if (state.kind !== 'open' && state.kind !== 'closed') return { title: strings().noShopTitle, robots: { index: false, follow: false } };
  const { shop } = state;
  const description = str(shop.settings, 'heroSubtitle') || `${shop.displayName}: order online with delivery across Sri Lanka.`;
  const base = shop.primaryHost ? `https://${shop.primaryHost}` : undefined;
  return {
    title: { default: shop.displayName, template: `%s | ${shop.displayName}` },
    description,
    ...(base ? { metadataBase: new URL(base), alternates: { canonical: '/' } } : {}),
    openGraph: { siteName: shop.displayName, title: shop.displayName, description, type: 'website' },
    // The uploaded browser icon, or the shop's first letter on its main colour (app/favicon.svg).
    icons: shop.faviconUrl
      ? { icon: [{ url: shop.faviconUrl, type: 'image/webp' }], apple: [{ url: shop.faviconUrl }] }
      : { icon: [{ url: '/favicon.svg', type: 'image/svg+xml' }] },
    robots: shop.preview || state.kind === 'closed' ? { index: false, follow: false } : undefined,
  };
}

export async function generateViewport(): Promise<Viewport> {
  const state = await loadShop();
  const color = state.kind === 'open' || state.kind === 'closed' ? themeVars(state.shop.settings)['--shop-primary'] : '#1f5fbf';
  return { width: 'device-width', initialScale: 1, themeColor: color };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const state = await loadShop();
  const main = await leadToMainAddress(state);
  if (main) redirect(main);
  const t = strings();
  const style = (state.kind === 'open' || state.kind === 'closed' ? themeVars(state.shop.settings) : themeVars({})) as CSSProperties;
  return (
    <html lang="en">
      <body style={style}>
        {state.kind === 'open' ? (
          <Shell shop={state.shop} ctx={state.ctx}>
            {children}
          </Shell>
        ) : state.kind === 'closed' ? (
          <Notice title={t.closedTitle} text={t.closedText(state.shop.displayName)} shop={state.shop} />
        ) : state.kind === 'missing' ? (
          <Notice title={t.noShopTitle} text={state.reason === 'expired_preview' ? t.previewExpired : t.noShopText} />
        ) : (
          <Notice title={t.downTitle} text={t.downText} />
        )}
      </body>
    </html>
  );
}
