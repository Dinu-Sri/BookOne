/**
 * Website pages as a small structured document, never HTML (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 18). The ERP's page
 * editor turns what is typed into this document; the server checks it here on every save; the shop draws it with React
 * elements. A page therefore cannot carry a script, a style or an event handler by construction. Pure: no database, no DOM.
 */

export type RichRun = { text: string; b?: true; i?: true; u?: true; href?: string };
export type RichTextBlock = { type: 'p' | 'h2' | 'h3' | 'quote'; runs: RichRun[] };
export type RichListBlock = { type: 'ul' | 'ol'; items: RichRun[][] };
export type RichTableBlock = { type: 'table'; head: boolean; rows: RichRun[][][] };
/** An image uploaded to the website. `url` is filled in by the Storefront API when the page is sent to the shop, never stored. */
export type RichImageBlock = { type: 'img'; id: string; w: number; h: number; alt: string; url?: string };
export type RichBlock = RichTextBlock | RichListBlock | RichTableBlock | RichImageBlock | { type: 'hr' };
export type RichDoc = { v: 1; blocks: RichBlock[] };

export const RICH_LIMITS = {
  blocks: 400,
  runsPerBlock: 300,
  runText: 10_000,
  listItems: 200,
  tableRows: 60,
  tableCells: 8,
  alt: 200,
  href: 500,
  /** The stored document, as JSON. */
  bytes: 120_000,
  /** Plain text across the whole page (the policies were 20,000 characters before section 18). */
  text: 40_000,
} as const;

const TEXT_TYPES = new Set(['p', 'h2', 'h3', 'quote']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function emptyDoc(): RichDoc {
  return { v: 1, blocks: [] };
}

/**
 * A link a page may carry: https, http, mailto, tel, or a path on the shop. Anything else (javascript:, data:, protocol-relative
 * //host, backslashes, control characters) is refused. Returns the cleaned link or null.
 */
export function safeHref(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const href = raw.trim();
  if (!href || href.length > RICH_LIMITS.href) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\s\\<>"`]/.test(href.replace(/ /g, '%20'))) return null;
  if (href.startsWith('/')) return href.startsWith('//') ? null : href;
  if (href.startsWith('#')) return /^#[A-Za-z0-9_-]{1,80}$/.test(href) ? href : null;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href)?.[1]?.toLowerCase();
  if (scheme === 'https' || scheme === 'http') {
    try {
      const u = new URL(href);
      return u.hostname ? u.toString() : null;
    } catch {
      return null;
    }
  }
  if (scheme === 'mailto') return /^mailto:[^\s@]+@[^\s@]+$/i.test(href) ? href : null;
  if (scheme === 'tel') return /^tel:\+?[0-9() -]{3,20}$/i.test(href) ? href : null;
  return null;
}

type Problem = { error: string };

function cleanRuns(raw: unknown, where: string, budget: { text: number }): RichRun[] | Problem {
  if (!Array.isArray(raw)) return { error: `${where}: the text is not in the right form.` };
  if (raw.length > RICH_LIMITS.runsPerBlock) return { error: `${where}: too much formatting in one paragraph. Split it.` };
  const out: RichRun[] = [];
  for (const r of raw) {
    const o = (r ?? {}) as Record<string, unknown>;
    if (typeof o.text !== 'string') return { error: `${where}: the text is not in the right form.` };
    // Line breaks are kept; other control characters and the replacement character are dropped.
    // eslint-disable-next-line no-control-regex
    const text = o.text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\ufffd]/g, '');
    if (text.length > RICH_LIMITS.runText) return { error: `${where}: a paragraph is too long. Split it.` };
    if (!text) continue;
    budget.text -= text.length;
    const run: RichRun = { text };
    if (o.b === true) run.b = true;
    if (o.i === true) run.i = true;
    if (o.u === true) run.u = true;
    if (o.href !== undefined && o.href !== null && o.href !== '') {
      const href = safeHref(o.href);
      if (!href) return { error: `${where}: the link “${String(o.href).slice(0, 60)}” is not allowed. Use a web address (https://…), an email, a phone number or a page of the shop.` };
      run.href = href;
    }
    const prev = out[out.length - 1];
    if (prev && prev.b === run.b && prev.i === run.i && prev.u === run.u && prev.href === run.href) prev.text += run.text;
    else out.push(run);
  }
  // A paragraph does not start or end with a bare line break.
  if (out.length) {
    out[0]!.text = out[0]!.text.replace(/^\n+/, '');
    const last = out[out.length - 1]!;
    last.text = last.text.replace(/\n+$/, '');
  }
  return out.filter((r) => r.text.length > 0);
}

const isProblem = (x: unknown): x is Problem => Boolean(x && typeof x === 'object' && 'error' in (x as object));

/**
 * Checks a page document from the browser and returns it cleaned: known blocks only, empty paragraphs dropped, neighbouring
 * runs with the same marks joined, links checked, images limited to `imageIds` (the website's own uploads; null skips that
 * check, for tests and for documents read back from the database).
 */
export function validatePageDoc(raw: unknown, opts: { imageIds?: ReadonlySet<string> | null } = {}): { ok: true; doc: RichDoc } | { ok: false; error: string } {
  const o = (raw ?? {}) as Record<string, unknown>;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || o.v !== 1 || !Array.isArray(o.blocks)) {
    return { ok: false, error: 'The page could not be read. Reload the page and try again.' };
  }
  if (o.blocks.length > RICH_LIMITS.blocks) return { ok: false, error: `A page has at most ${RICH_LIMITS.blocks} paragraphs, headings, lists, tables and images. Split it into two pages.` };
  const budget = { text: RICH_LIMITS.text };
  const blocks: RichBlock[] = [];
  for (const [i, b] of (o.blocks as unknown[]).entries()) {
    const block = (b ?? {}) as Record<string, unknown>;
    const where = `Part ${i + 1}`;
    const type = block.type;
    if (typeof type === 'string' && TEXT_TYPES.has(type)) {
      const runs = cleanRuns(block.runs, where, budget);
      if (isProblem(runs)) return { ok: false, error: runs.error };
      if (runs.length) blocks.push({ type: type as RichTextBlock['type'], runs });
      continue;
    }
    if (type === 'ul' || type === 'ol') {
      if (!Array.isArray(block.items)) return { ok: false, error: `${where}: the list is not in the right form.` };
      if (block.items.length > RICH_LIMITS.listItems) return { ok: false, error: `${where}: a list has at most ${RICH_LIMITS.listItems} points.` };
      const items: RichRun[][] = [];
      for (const it of block.items) {
        const runs = cleanRuns(it, where, budget);
        if (isProblem(runs)) return { ok: false, error: runs.error };
        if (runs.length) items.push(runs);
      }
      if (items.length) blocks.push({ type, items });
      continue;
    }
    if (type === 'table') {
      if (!Array.isArray(block.rows)) return { ok: false, error: `${where}: the table is not in the right form.` };
      if (block.rows.length > RICH_LIMITS.tableRows) return { ok: false, error: `${where}: a table has at most ${RICH_LIMITS.tableRows} rows.` };
      const rows: RichRun[][][] = [];
      let width = 0;
      for (const row of block.rows) {
        if (!Array.isArray(row)) return { ok: false, error: `${where}: the table is not in the right form.` };
        if (row.length > RICH_LIMITS.tableCells) return { ok: false, error: `${where}: a table has at most ${RICH_LIMITS.tableCells} columns.` };
        const cells: RichRun[][] = [];
        for (const cell of row) {
          const runs = cleanRuns(cell, where, budget);
          if (isProblem(runs)) return { ok: false, error: runs.error };
          cells.push(runs);
        }
        width = Math.max(width, cells.length);
        rows.push(cells);
      }
      // Every row has the same number of cells; rows that are empty throughout are dropped.
      const even = rows.map((r) => [...r, ...Array.from({ length: width - r.length }, () => [] as RichRun[])]).filter((r) => r.some((c) => c.length));
      if (even.length && width) blocks.push({ type: 'table', head: block.head === true, rows: even });
      continue;
    }
    if (type === 'img') {
      const id = typeof block.id === 'string' ? block.id.toLowerCase() : '';
      if (!UUID.test(id)) return { ok: false, error: `${where}: the picture is not one uploaded to this website. Upload it again.` };
      if (opts.imageIds && !opts.imageIds.has(id)) return { ok: false, error: `${where}: the picture is not one uploaded to this website. Upload it again.` };
      const w = Number(block.w);
      const h = Number(block.h);
      const alt = typeof block.alt === 'string' ? block.alt.replace(/\s+/g, ' ').trim() : '';
      if (alt.length > RICH_LIMITS.alt) return { ok: false, error: `${where}: the picture description is at most ${RICH_LIMITS.alt} characters.` };
      blocks.push({ type: 'img', id, w: Number.isInteger(w) && w > 0 && w <= 4000 ? w : 1200, h: Number.isInteger(h) && h > 0 && h <= 4000 ? h : 800, alt });
      continue;
    }
    if (type === 'hr') {
      if (blocks.length && blocks[blocks.length - 1]!.type !== 'hr') blocks.push({ type: 'hr' });
      continue;
    }
    return { ok: false, error: `${where}: this kind of content is not allowed on a page.` };
  }
  while (blocks.length && blocks[blocks.length - 1]!.type === 'hr') blocks.pop();
  if (budget.text < 0) return { ok: false, error: `A page has at most ${RICH_LIMITS.text.toLocaleString('en-US')} characters. Split it into two pages.` };
  const doc: RichDoc = { v: 1, blocks };
  if (JSON.stringify(doc).length > RICH_LIMITS.bytes) return { ok: false, error: 'The page is too long. Split it into two pages.' };
  return { ok: true, doc };
}

/** The images a document shows. */
export function docImageIds(doc: RichDoc): string[] {
  return doc.blocks.filter((b): b is RichImageBlock => b.type === 'img').map((b) => b.id);
}

const runsText = (runs: RichRun[]) => runs.map((r) => r.text).join('');

/** The page as plain text: what the publish checklist, order emails and search engines' descriptions read. */
export function docToText(doc: RichDoc): string {
  return doc.blocks
    .map((b) => {
      switch (b.type) {
        case 'ul':
          return b.items.map((it) => `- ${runsText(it)}`).join('\n');
        case 'ol':
          return b.items.map((it, i) => `${i + 1}. ${runsText(it)}`).join('\n');
        case 'table':
          return b.rows.map((r) => r.map(runsText).join(' | ')).join('\n');
        case 'img':
          return b.alt;
        case 'hr':
          return '';
        default:
          return runsText(b.runs);
      }
    })
    .filter((s) => s.trim())
    .join('\n\n');
}

/** Plain text (a policy written before section 18) as a document: blank lines part paragraphs, single line breaks stay. */
export function textToDoc(text: string): RichDoc {
  const blocks: RichBlock[] = text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({ type: 'p' as const, runs: [{ text: p }] }));
  return { v: 1, blocks };
}

export function docIsEmpty(doc: RichDoc | null | undefined): boolean {
  return !doc || doc.blocks.length === 0;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function runsHtml(runs: RichRun[]): string {
  return runs
    .map((r) => {
      let h = esc(r.text).replace(/\n/g, '<br>');
      if (r.u) h = `<u>${h}</u>`;
      if (r.i) h = `<em>${h}</em>`;
      if (r.b) h = `<strong>${h}</strong>`;
      const href = r.href ? safeHref(r.href) : null;
      if (href) h = `<a href="${esc(href)}">${h}</a>`;
      return h;
    })
    .join('');
}

/**
 * The document as HTML for the ERP editor to start from (the editor reads it back into a document on every change). Every
 * text and attribute is escaped; only the document's own tags are written. The shop never uses this.
 */
export function docToEditorHtml(doc: RichDoc, imageUrl: (id: string) => string): string {
  return doc.blocks
    .map((b) => {
      switch (b.type) {
        case 'p':
          return `<p>${runsHtml(b.runs)}</p>`;
        case 'h2':
        case 'h3':
          return `<${b.type}>${runsHtml(b.runs)}</${b.type}>`;
        case 'quote':
          return `<blockquote>${runsHtml(b.runs)}</blockquote>`;
        case 'ul':
        case 'ol':
          return `<${b.type}>${b.items.map((it) => `<li>${runsHtml(it)}</li>`).join('')}</${b.type}>`;
        case 'table': {
          const rows = b.rows.map((r, i) => {
            const tag = b.head && i === 0 ? 'th' : 'td';
            return `<tr>${r.map((c) => `<${tag}>${runsHtml(c) || '<br>'}</${tag}>`).join('')}</tr>`;
          });
          return `<table><tbody>${rows.join('')}</tbody></table>`;
        }
        case 'img':
          return `<figure data-image-id="${esc(b.id)}" contenteditable="false"><img src="${esc(imageUrl(b.id))}" alt="${esc(b.alt)}" width="${b.w}" height="${b.h}"></figure>`;
        case 'hr':
          return '<hr>';
      }
    })
    .join('');
}

// ---------------------------------------------------------------------------
// The website's own pages (migration 100)

export const PAGE_STATUSES = ['draft', 'published'] as const;
export type SitePageStatus = (typeof PAGE_STATUSES)[number];
export const PAGE_PLACEMENTS = ['menu', 'footer', 'both', 'none'] as const;
export type SitePagePlacement = (typeof PAGE_PLACEMENTS)[number];
export const PAGE_PLACEMENT_LABELS: Record<SitePagePlacement, string> = {
  menu: 'Top menu',
  footer: 'Footer',
  both: 'Top menu and footer',
  none: 'Not linked (open by its address)',
};
export const MAX_SITE_PAGES = 30;

/** Addresses an own page may not take: the policies have their own pages, and these words name shop screens. */
export const RESERVED_PAGE_SLUGS: readonly string[] = ['about', 'delivery', 'returns', 'privacy', 'terms', 'contact', 'track', 'cart', 'checkout', 'products', 'search', 'pages', 'info', 'new'];

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A suggested address from a title: "Our Story & Team" → "our-story-team". */
export function slugFromTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

export function checkPageSlug(raw: string): { ok: true; slug: string } | { ok: false; message: string } {
  const slug = raw.trim().toLowerCase();
  if (!slug) return { ok: false, message: 'Give the page an address, e.g. our-story.' };
  if (slug.length > 60) return { ok: false, message: 'An address has at most 60 characters.' };
  if (!SLUG.test(slug)) return { ok: false, message: 'Use small letters, digits and single hyphens, e.g. size-guide.' };
  if (RESERVED_PAGE_SLUGS.includes(slug)) return { ok: false, message: `“${slug}” is used by the shop. Choose another address.` };
  return { ok: true, slug };
}

export type SitePageInput = { title: string; slug: string; status: SitePageStatus; placement: SitePagePlacement };

export function validateSitePage(raw: { title?: unknown; slug?: unknown; status?: unknown; placement?: unknown }): { ok: true; page: SitePageInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const title = typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim() : '';
  if (!title || title.length > 120) errors.title = 'A title of 1 to 120 characters.';
  else if (/[<>]/.test(title)) errors.title = 'A title cannot have < or >.';
  const slugCheck = checkPageSlug(typeof raw.slug === 'string' ? raw.slug : '');
  if (!slugCheck.ok) errors.slug = slugCheck.message;
  const status = (PAGE_STATUSES as readonly string[]).includes(raw.status as string) ? (raw.status as SitePageStatus) : null;
  if (!status) errors.status = 'Choose Published or Draft.';
  const placement = (PAGE_PLACEMENTS as readonly string[]).includes(raw.placement as string) ? (raw.placement as SitePagePlacement) : null;
  if (!placement) errors.placement = 'Choose where the page is linked.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, page: { title, slug: (slugCheck as { slug: string }).slug, status: status!, placement: placement! } };
}
