import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMDX } from 'fumadocs-mdx/next';

function readAppVersion() {
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
    return readFileSync(join(root, 'VERSION'), 'utf8').trim();
  } catch {
    return '0.0.0';
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_APP_VERSION: readAppVersion(),
  },
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: true },
  serverExternalPackages: ['bcryptjs', 'postgres', 'sharp', 'qrcode'],
  // Product photo uploads send the original image; server compresses to 400x400 WebP.
  // Tenant archive data restore uploads a .bookone-data file (cap 40 MB).
  // Attachments packs over 8 MB use chunked POST /api/company/backup/restore-files.
  experimental: {
    serverActions: {
      bodySizeLimit: '40mb',
    },
  },
  // Tax and E-commerce menus (v2.66.0): every old address keeps working. The CommerceBridge tab addresses
  // (/company/commerce?tab=…) are mapped by app/company/commerce/page.tsx, which reads the tab.
  async redirects() {
    return [
      { source: '/purchase/input-vat', destination: '/tax/input-vat', permanent: true },
      { source: '/purchase/withholding', destination: '/tax/withholding', permanent: true },
      { source: '/purchase/withholding/:path*', destination: '/tax/withholding/:path*', permanent: true },
      { source: '/company/tax', destination: '/tax/registrations', permanent: true },
      { source: '/company/commerce/packing-slip', destination: '/ecommerce/orders/packing-slip', permanent: true },
    ];
  },
  // Browser protections on every page. No script or style policy yet: that needs a value made for each request (as the shop app does).
  // HSTS is per host on purpose (no includeSubDomains), and browsers ignore it on plain http, so local work is unaffected.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // The asset scanner uses the camera, the POS printer the serial port.
          { key: 'Permissions-Policy', value: 'camera=(self), serial=(self), microphone=(), geolocation=(), payment=(), usb=()' },
        ],
      },
    ];
  },
  // Intentionally NO global no-cache headers: Cloudflare's edge cache was
  // caching stale HTML that referenced deleted JS chunks, which caused the
  // "Unexpected token '<'" errors. We let Next.js send its own Cache-Control
  // (immutable for _next/static, short max-age for HTML) and rely on the
  // build stamp in the HTML to force a fresh fetch when the deploy changes.
};

const withMDX = createMDX({
  configPath: 'source.config.ts',
});

export default withMDX(nextConfig);
