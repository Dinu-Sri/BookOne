import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

function appVersion() {
  try {
    return readFileSync(join(here, '../../VERSION'), 'utf8').trim();
  } catch {
    return '0.0.0';
  }
}

/**
 * The shop app (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.3). The Docker build (docker/Dockerfile.storefront) sets
 * STOREFRONT_STANDALONE=1 for a small standalone server; a plain `next build` (CI, Windows) skips it. The content security policy is set per request in src/middleware.ts; the headers here are
 * the ones that never change.
 *
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  ...(process.env.STOREFRONT_STANDALONE === '1' ? { output: 'standalone', outputFileTracingRoot: join(here, '../..') } : {}),
  poweredByHeader: false,
  devIndicators: false,
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  env: { NEXT_PUBLIC_APP_VERSION: appVersion() },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
