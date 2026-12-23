// Local preview. Rebuilds on each page load and sends the same headers as production.
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = fileURLToPath(new URL('.', import.meta.url));
const dist = join(root, 'dist');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8' };
const headers = Object.fromEntries(readFileSync(join(root, 'public/_headers'), 'utf8').split('\n/')[0].split('\n').slice(1)
  .map((l) => l.trim()).filter(Boolean).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
delete headers['Strict-Transport-Security'];

const port = Number(process.env.PORT ?? 4321);
createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) execFileSync(process.execPath, [join(root, 'build.mjs')]);
  let file = join(dist, normalize(path), path.endsWith('/') ? 'index.html' : '');
  const found = file.startsWith(dist) && existsSync(file) && extname(file);
  if (!found) file = join(dist, '404.html');
  res.writeHead(found ? 200 : 404, { ...headers, 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
