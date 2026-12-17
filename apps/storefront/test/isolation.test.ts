import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DISTRICTS } from '@/lib/districts';

const app = path.resolve(__dirname, '..');
const root = path.resolve(app, '../..');

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) files(full, out);
    else if (/\.(ts|tsx|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

describe('the shop app is apart from the ERP (design 5.3 and 11)', () => {
  it('has no database, no BookOne package and no secret but the storefront key', () => {
    const pkg = JSON.parse(readFileSync(path.join(app, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(['next', 'react', 'react-dom', 'server-only']);
    for (const f of files(path.join(app, 'src'))) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/from ['"](@bookone\/|postgres|pg|drizzle-orm)/);
      expect(text, f).not.toMatch(/DATABASE_URL|BETTER_AUTH|AUTH_SECRET/);
    }
  });

  it('keeps the secret on the server: only server files read it', () => {
    for (const f of files(path.join(app, 'src'))) {
      const text = readFileSync(f, 'utf8');
      if (text.includes('STOREFRONT_SERVICE_KEY')) {
        expect(text, f).toMatch(/^import 'server-only';/);
        expect(text, f).not.toMatch(/^'use client'/);
      }
    }
  });

  it('renders no company-supplied HTML (safeguard 3): the only raw HTML is the escaped product JSON-LD', () => {
    const hits = files(path.join(app, 'src')).filter((f) => readFileSync(f, 'utf8').includes('dangerouslySetInnerHTML'));
    expect(hits.map((f) => path.relative(app, f).replace(/\\/g, '/'))).toEqual(['src/app/products/[id]/page.tsx']);
    expect(readFileSync(hits[0]!, 'utf8')).toMatch(/__html: safeJson\(/);
  });

  it('offers the same districts as BookOne checks at checkout', () => {
    const src = readFileSync(path.join(root, 'packages/commerce/src/site-builder.ts'), 'utf8');
    const block = /SRI_LANKA_DISTRICTS = \[([\s\S]*?)\] as const/.exec(src)?.[1] ?? '';
    const names = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect([...DISTRICTS]).toEqual(names);
  });
});
