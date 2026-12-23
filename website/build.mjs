import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openItems, site } from './site.config.mjs';
import { layout } from './src/layout.mjs';
import { llms, markdown } from './src/agents.mjs';
import { pages } from './src/pages/index.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');

export function build({ release = false } = {}) {
  const open = openItems();
  if (release && open.length) throw new Error(`Not ready to go public:\n- ${open.join('\n- ')}`);

  rmSync(dist, { recursive: true, force: true });
  cpSync(join(root, 'public'), dist, { recursive: true });

  // The content hash in the address lets browsers keep these files for good.
  const asset = (file) => {
    const body = readFileSync(join(root, 'src', file));
    const name = file.replace('.', `.${createHash('sha256').update(body).digest('hex').slice(0, 10)}.`);
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'assets', name), body);
    return `/assets/${name}`;
  };
  const files = { css: asset('site.css'), js: asset('site.js') };

  for (const page of pages) {
    const out = page.path.endsWith('.html') ? page.path : `${page.path}index.html`;
    mkdirSync(dirname(join(dist, out)), { recursive: true });
    writeFileSync(join(dist, out), layout(page, files));
  }

  const listed = pages.filter((p) => !p.hidden);
  writeFileSync(join(dist, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${listed.map((p) => `  <url><loc>${site.origin}${p.path}</loc><lastmod>${site.updated}</lastmod></url>`).join('\n')}\n</urlset>\n`);
  writeFileSync(join(dist, 'robots.txt'), `# Search engines and AI assistants are welcome. A short guide for assistants: ${site.origin}/llms.txt\nUser-agent: *\nAllow: /\nSitemap: ${site.origin}/sitemap.xml\n`);

  const copies = listed.map((p) => [p, markdown(p)]);
  for (const [p, text] of copies) writeFileSync(join(dist, p.path, 'index.md'), text);
  writeFileSync(join(dist, 'llms.txt'), llms(listed));
  writeFileSync(join(dist, 'llms-full.txt'), copies.map(([, text]) => text).join('\n---\n\n'));
  return { pages: pages.length, open };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { pages: n, open } = build({ release: process.argv.includes('--release') });
    console.log(`Built ${n} pages into dist/`);
    if (open.length) console.log(`Preview only. Before going public:\n- ${open.join('\n- ')}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
