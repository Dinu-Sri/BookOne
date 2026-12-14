import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

/**
 * "Open app" from /docs. The docs here are served by the same app on every
 * host, so a relative link keeps the user on the host (and session) they are
 * on. The static docs site (apps/docs) builds its own absolute app link.
 */
function appHomeUrl(): string {
  return '/';
}

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="docs-brand">
          <img src="/logo.webp" alt="BookOne" width={284} height={73} />
          <span>Help</span>
        </span>
      ),
      url: '/docs',
    },
    // The app has one light theme; the help pages match it.
    themeSwitch: { enabled: false },
    links: [
      {
        text: 'Open app',
        url: appHomeUrl(),
        active: 'none',
      },
    ],
  };
}
