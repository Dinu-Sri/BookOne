'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { docToEditorHtml, safeHref, type RichBlock, type RichDoc, type RichRun } from '@bookone/commerce/src/rich-page';
import { askText } from '@/components/ui/ask';
import { SelectField } from '@/components/ui/select-field';

/**
 * BookOne's page editor (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 18): an editable area with a toolbar, no editor
 * library. What the area holds is never saved as HTML: `getDoc()` reads it into the page document (rich-page.ts), keeping
 * only what a page may have, and the server checks that document again. Pasted content goes through the same reader, so
 * styles, scripts and unknown tags are dropped on the way in.
 */

export type RichTextEditorHandle = { getDoc: () => RichDoc; focus: () => void };
export type UploadedImage = { id: string; url: string; width: number; height: number };

type Marks = { b?: true; i?: true; u?: true; href?: string };

function sameMarks(a: Marks, b: Marks) {
  return a.b === b.b && a.i === b.i && a.u === b.u && a.href === b.href;
}

function pushText(runs: RichRun[], text: string, marks: Marks) {
  if (!text) return;
  const last = runs[runs.length - 1];
  if (last && sameMarks(last, marks)) last.text += text;
  else runs.push({ text, ...marks });
}

/** Marks an element adds, from its tag and (for pasted content) its inline style. */
function marksOf(el: HTMLElement, marks: Marks): Marks {
  const tag = el.tagName;
  const next: Marks = { ...marks };
  const style = el.style;
  const weight = style?.fontWeight ?? '';
  if (tag === 'B' || tag === 'STRONG' || weight === 'bold' || weight === 'bolder' || Number(weight) >= 600) next.b = true;
  if (tag === 'I' || tag === 'EM' || style?.fontStyle === 'italic') next.i = true;
  if (tag === 'U' || (style?.textDecoration ?? '').includes('underline') || (style?.textDecorationLine ?? '').includes('underline')) next.u = true;
  if (tag === 'A') {
    const href = safeHref(el.getAttribute('href') ?? '');
    if (href) next.href = href;
  }
  // Google Docs wraps a whole paste in <b style="font-weight:normal">.
  if (tag === 'B' && (weight === 'normal' || weight === '400')) delete next.b;
  return next;
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'FIGURE', 'HR', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'NAV', 'PRE', 'ADDRESS', 'DL', 'DT', 'DD']);
const DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'CANVAS', 'VIDEO', 'AUDIO', 'SELECT', 'INPUT', 'BUTTON', 'TEXTAREA', 'HEAD', 'TITLE', 'META', 'LINK']);

/** Inline content of a node into runs. Nested blocks inside are read as line breaks. */
function inlineRuns(node: Node, marks: Marks, runs: RichRun[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    // Spaces and line ends in the source are one space, as the browser shows them (a no-break space included).
    pushText(runs, (node.textContent ?? '').replace(/\s+/g, ' '), marks);
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  if (DROP_TAGS.has(el.tagName) || el.tagName === 'IMG' || el.tagName === 'FIGURE') return;
  if (el.tagName === 'BR') return pushText(runs, '\n', marks);
  const m = marksOf(el, marks);
  const block = BLOCK_TAGS.has(el.tagName);
  if (block && runs.length && !runs[runs.length - 1]!.text.endsWith('\n')) pushText(runs, '\n', marks);
  el.childNodes.forEach((c) => inlineRuns(c, m, runs));
}

function tidy(runs: RichRun[]): RichRun[] {
  // Collapse spaces the browser would not show, and trim each paragraph.
  const out = runs.map((r) => ({ ...r, text: r.text.replace(/ {2,}/g, ' ').replace(/ *\n */g, '\n') }));
  if (out[0]) out[0].text = out[0].text.replace(/^\s+/, '');
  const last = out[out.length - 1];
  if (last) last.text = last.text.replace(/\s+$/, '');
  return out.filter((r) => r.text);
}

/** Reads an element (the editable area, or a pasted fragment) into a page document. */
export function readDoc(root: HTMLElement): { doc: RichDoc; droppedImages: number } {
  const blocks: RichBlock[] = [];
  let loose: RichRun[] = [];
  let droppedImages = 0;
  const flush = () => {
    const runs = tidy(loose);
    if (runs.length) blocks.push({ type: 'p', runs });
    loose = [];
  };
  const textBlock = (type: 'p' | 'h2' | 'h3' | 'quote', el: HTMLElement) => {
    const runs: RichRun[] = [];
    el.childNodes.forEach((c) => inlineRuns(c, {}, runs));
    const clean = tidy(runs);
    if (clean.length) blocks.push({ type, runs: clean });
  };
  const visit = (node: Node, inQuote: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      inlineRuns(node, {}, loose);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName;
    if (DROP_TAGS.has(tag)) return;
    const imageId = el.getAttribute('data-image-id');
    if (imageId && (tag === 'FIGURE' || tag === 'IMG')) {
      flush();
      const img = tag === 'IMG' ? (el as HTMLImageElement) : el.querySelector('img');
      blocks.push({ type: 'img', id: imageId, w: Number(img?.getAttribute('width')) || 1200, h: Number(img?.getAttribute('height')) || 800, alt: img?.getAttribute('alt') ?? '' });
      return;
    }
    if (tag === 'IMG') {
      droppedImages += 1;
      return;
    }
    if (!BLOCK_TAGS.has(tag)) {
      // Inline at the top level (text typed before any paragraph, or a pasted fragment): gather into a paragraph.
      if (el.querySelector('p,div,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,figure,hr')) {
        el.childNodes.forEach((c) => visit(c, inQuote));
        return;
      }
      droppedImages += el.querySelectorAll('img:not([data-image-id])').length;
      inlineRuns(el, {}, loose);
      return;
    }
    flush();
    switch (tag) {
      case 'H1':
      case 'H2':
        return textBlock(inQuote ? 'quote' : 'h2', el);
      case 'H3':
      case 'H4':
      case 'H5':
      case 'H6':
        return textBlock(inQuote ? 'quote' : 'h3', el);
      case 'BLOCKQUOTE':
        if (el.querySelector('p,div,h1,h2,h3,h4,h5,h6')) el.childNodes.forEach((c) => visit(c, true));
        else textBlock('quote', el);
        flush();
        return;
      case 'UL':
      case 'OL': {
        const items: RichRun[][] = [];
        el.querySelectorAll('li').forEach((li) => {
          const runs: RichRun[] = [];
          li.childNodes.forEach((c) => {
            if (c.nodeType === Node.ELEMENT_NODE && ((c as HTMLElement).tagName === 'UL' || (c as HTMLElement).tagName === 'OL')) return;
            inlineRuns(c, {}, runs);
          });
          const clean = tidy(runs);
          if (clean.length) items.push(clean);
        });
        if (items.length) blocks.push({ type: tag === 'UL' ? 'ul' : 'ol', items });
        return;
      }
      case 'TABLE': {
        const rows: RichRun[][][] = [];
        let head = false;
        el.querySelectorAll('tr').forEach((tr, i) => {
          const cells: RichRun[][] = [];
          tr.querySelectorAll(':scope > td, :scope > th').forEach((cell) => {
            const runs: RichRun[] = [];
            cell.childNodes.forEach((c) => inlineRuns(c, {}, runs));
            cells.push(tidy(runs));
          });
          if (i === 0 && tr.querySelector(':scope > th')) head = true;
          rows.push(cells.slice(0, 8));
        });
        if (rows.length) blocks.push({ type: 'table', head, rows: rows.slice(0, 60) });
        return;
      }
      case 'HR':
        blocks.push({ type: 'hr' });
        return;
      case 'LI':
      case 'DT':
      case 'DD':
      case 'P':
      case 'PRE':
      case 'ADDRESS':
        if (el.querySelector('p,div,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,figure,hr')) {
          el.childNodes.forEach((c) => visit(c, inQuote));
          flush();
          return;
        }
        return textBlock(inQuote ? 'quote' : 'p', el);
      default:
        // div, section and the like: their children decide.
        el.childNodes.forEach((c) => visit(c, inQuote));
        flush();
    }
  };
  root.childNodes.forEach((c) => visit(c, false));
  flush();
  return { doc: { v: 1, blocks }, droppedImages };
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

type Block = 'p' | 'h2' | 'h3' | 'blockquote';

type ToolState = { b: boolean; i: boolean; u: boolean; ul: boolean; ol: boolean; link: boolean; table: boolean; block: Block };
const IDLE: ToolState = { b: false, i: false, u: false, ul: false, ol: false, link: false, table: false, block: 'p' };

function Tool({ label, keys, on, onClick, disabled, children }: { label: string; keys?: string; on?: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      className={`rte-tool${on ? ' is-on' : ''}`}
      aria-label={label}
      aria-pressed={on === undefined ? undefined : on}
      title={keys ? `${label} (${keys})` : label}
      disabled={disabled}
      // Keep the caret in the text while a tool is clicked.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

const I = {
  bold: <b>B</b>,
  italic: <i style={{ fontFamily: 'Georgia, serif' }}>I</i>,
  underline: <u>U</u>,
  svg: (d: string) => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  ),
};

export const RichTextEditor = forwardRef<
  RichTextEditorHandle,
  {
    id: string;
    label: string;
    initial: RichDoc;
    imageUrl: (id: string) => string;
    onDirty?: () => void;
    upload?: (file: File) => Promise<{ ok: true; image: UploadedImage } | { ok: false; error: string }>;
    disabled?: boolean;
    error?: string;
    help?: string;
  }
>(function RichTextEditor({ id, label, initial, imageUrl, onDirty, upload, disabled, error, help }, ref) {
  const area = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [tools, setTools] = useState<ToolState>(IDLE);
  const [note, setNote] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const saved = useRef<Range | null>(null);

  useImperativeHandle(ref, () => ({
    getDoc: () => (area.current ? readDoc(area.current).doc : { v: 1, blocks: [] }),
    focus: () => area.current?.focus(),
  }));

  // The starting document, once. After that the browser owns the area until the page is saved.
  useEffect(() => {
    if (!area.current) return;
    area.current.innerHTML = docToEditorHtml(initial, imageUrl) || '<p><br></p>';
    try {
      document.execCommand('defaultParagraphSeparator', false, 'p');
      document.execCommand('styleWithCSS', false, 'false');
    } catch {
      /* older browsers */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const inArea = useCallback((node: Node | null) => Boolean(node && area.current && area.current.contains(node)), []);

  const refresh = useCallback(() => {
    const sel = document.getSelection();
    if (!sel || !sel.rangeCount || !inArea(sel.anchorNode)) return;
    saved.current = sel.getRangeAt(0).cloneRange();
    const el = (sel.anchorNode?.nodeType === Node.ELEMENT_NODE ? sel.anchorNode : sel.anchorNode?.parentElement) as HTMLElement | null;
    const closest = (q: string) => Boolean(el?.closest(q) && area.current?.contains(el.closest(q)));
    const blockEl = el?.closest('h1,h2,h3,h4,h5,h6,blockquote,p,li,td,th');
    const tag = blockEl && area.current?.contains(blockEl) ? blockEl.tagName : 'P';
    const block: Block = tag === 'H1' || tag === 'H2' ? 'h2' : tag.startsWith('H') && tag.length === 2 ? 'h3' : closest('blockquote') ? 'blockquote' : 'p';
    const q = (c: string) => {
      try {
        return document.queryCommandState(c);
      } catch {
        return false;
      }
    };
    setTools({ b: q('bold'), i: q('italic'), u: q('underline'), ul: closest('ul'), ol: closest('ol'), link: closest('a'), table: closest('table'), block });
  }, [inArea]);

  useEffect(() => {
    document.addEventListener('selectionchange', refresh);
    return () => document.removeEventListener('selectionchange', refresh);
  }, [refresh]);

  const restore = () => {
    area.current?.focus();
    const sel = document.getSelection();
    if (saved.current && sel) {
      sel.removeAllRanges();
      sel.addRange(saved.current);
    }
  };

  const changed = () => {
    onDirty?.();
    refresh();
  };

  const run = (cmd: string, value?: string) => {
    restore();
    document.execCommand(cmd, false, value);
    changed();
  };

  const setBlock = (b: string) => {
    restore();
    const block = b as Block;
    // A second click on Quote turns it back into a paragraph.
    document.execCommand('formatBlock', false, block === tools.block && block !== 'p' ? 'p' : block);
    changed();
  };

  const insertHtml = (html: string) => {
    restore();
    document.execCommand('insertHTML', false, html);
    changed();
  };

  /**
   * Tables and pictures go in as whole blocks after the block holding the cursor (replacing it when it is an empty
   * line). The browser's own insertHTML splits a table dropped into a paragraph into loose rows, so it is not used here.
   * `html` is BookOne's own markup (docToEditorHtml or the fixed table below); a template element keeps it inert.
   */
  const insertBlocks = (html: string) => {
    restore();
    const root = area.current;
    if (!root) return;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const nodes = Array.from(tpl.content.childNodes);
    const sel = document.getSelection();
    // Pasting over selected text replaces it, as for plain text (the browser's delete keeps undo working).
    if (sel?.rangeCount && !sel.isCollapsed && root.contains(sel.getRangeAt(0).commonAncestorContainer)) document.execCommand('delete');
    let top: Node | null = sel?.rangeCount ? sel.getRangeAt(0).startContainer : null;
    while (top && top.parentNode !== root) top = top.parentNode;
    if (top instanceof Element) {
      const empty = top.tagName === 'P' && !(top.textContent ?? '').trim() && !top.querySelector('img');
      top.after(...nodes);
      if (empty) top.remove();
    } else {
      root.append(...nodes);
    }
    const first = nodes.find((n): n is Element => n instanceof Element && n.tagName === 'TABLE')?.querySelector('th,td');
    const last = [...nodes].reverse().find((n): n is Element => n instanceof Element && n.getAttribute('contenteditable') !== 'false');
    const target = first ?? last;
    if (target && sel) {
      const r = document.createRange();
      r.selectNodeContents(target);
      r.collapse(!!first);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    changed();
  };

  async function addLink() {
    const sel = saved.current;
    const text = sel?.toString() ?? '';
    const typed = await askText({
      title: tools.link ? 'Change the link' : 'Add a link',
      label: 'Web address, email or page of the shop',
      placeholder: 'e.g. https://example.lk or /pages/size-guide',
      confirmLabel: 'Add link',
    });
    if (typed === null) return;
    const raw = typed.trim();
    const href = safeHref(/^[^\s@/]+@[^\s@]+\.[^\s@]+$/.test(raw) ? `mailto:${raw}` : /^www\./i.test(raw) ? `https://${raw}` : /^\+?[0-9][0-9 ()-]{6,}$/.test(raw) ? `tel:${raw}` : raw);
    if (!href) {
      setNote('That link is not allowed. Use a web address (https://…), an email, a phone number or a page of the shop starting with /.');
      return;
    }
    setNote(null);
    if (text) run('createLink', href);
    else insertHtml(`<a href="${escapeHtml(href)}">${escapeHtml(raw)}</a>&nbsp;`);
  }

  async function pickedImage(file: File | undefined) {
    if (!file || !upload) return;
    setUploading(true);
    setNote(null);
    const r = await upload(file);
    setUploading(false);
    if (fileInput.current) fileInput.current.value = '';
    if (!r.ok) {
      setNote(r.error);
      return;
    }
    const alt = await askText({ title: 'Describe the picture', label: 'What it shows (for people who cannot see it, and search engines)', placeholder: 'e.g. Our shop in Kandy', confirmLabel: 'Add picture' });
    const img = r.image;
    insertBlocks(
      `<figure data-image-id="${escapeHtml(img.id)}" contenteditable="false"><img src="${escapeHtml(img.url)}" alt="${escapeHtml((alt ?? '').slice(0, 200))}" width="${img.width}" height="${img.height}"></figure><p><br></p>`,
    );
  }

  const cellOf = (): HTMLTableCellElement | null => {
    const n = saved.current?.startContainer ?? null;
    const el = (n?.nodeType === Node.ELEMENT_NODE ? n : n?.parentElement) as HTMLElement | null;
    const cell = el?.closest('td,th') as HTMLTableCellElement | null;
    return cell && area.current?.contains(cell) ? cell : null;
  };

  function tableEdit(action: 'row' | 'col' | 'delrow' | 'delcol' | 'head') {
    const cell = cellOf();
    const table = cell?.closest('table');
    const row = cell?.parentElement as HTMLTableRowElement | null;
    if (!cell || !table || !row) return;
    const col = cell.cellIndex;
    const rows = Array.from(table.querySelectorAll('tr'));
    if (action === 'row') {
      const next = document.createElement('tr');
      for (let i = 0; i < row.cells.length; i++) next.appendChild(Object.assign(document.createElement('td'), { innerHTML: '<br>' }));
      row.after(next);
    } else if (action === 'col') {
      rows.forEach((r, i) => {
        if (r.cells.length >= 8) return;
        const c = document.createElement(rows[0]!.cells[0]?.tagName === 'TH' && i === 0 ? 'th' : 'td');
        c.innerHTML = '<br>';
        (r.cells[col] ?? r.lastElementChild)?.after(c);
      });
    } else if (action === 'delrow') {
      if (rows.length <= 1) table.remove();
      else row.remove();
    } else if (action === 'delcol') {
      if (row.cells.length <= 1) table.remove();
      else rows.forEach((r) => r.cells[col]?.remove());
    } else if (action === 'head') {
      const first = rows[0];
      if (!first) return;
      const toTag = first.cells[0]?.tagName === 'TH' ? 'td' : 'th';
      Array.from(first.cells).forEach((c) => {
        const n = document.createElement(toTag);
        n.innerHTML = c.innerHTML || '<br>';
        c.replaceWith(n);
      });
    }
    changed();
  }

  function onPaste(e: React.ClipboardEvent<HTMLDivElement>) {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html');
    if (html) {
      // DOMParser builds an inert document: nothing in it runs or loads.
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      const { doc, droppedImages } = readDoc(parsed.body);
      setNote(droppedImages ? 'Pictures copied from elsewhere were left out. Add them with the Picture button.' : null);
      const markup = docToEditorHtml(doc, imageUrl);
      // Tables and pictures go in as whole blocks; text, headings and lists through the browser, which splits the line.
      if (doc.blocks.some((b) => b.type === 'table' || b.type === 'img')) insertBlocks(markup);
      else document.execCommand('insertHTML', false, markup);
    } else {
      document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
    }
    changed();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      void addLink();
    }
  }

  const describedBy = [help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`field rte${error ? ' has-error' : ''}`}>
      <span className="rte-label" id={`${id}-label`} onClick={() => area.current?.focus()}>
        {label}
      </span>
      <div className="rte-box">
        {disabled ? null : (
          <div className="rte-toolbar" role="toolbar" aria-label="Formatting" aria-controls={id}>
            <div className="rte-style">
              <SelectField
                id={`${id}-style`}
                label="Text style"
                value={tools.block}
                onChange={setBlock}
                options={[
                  { value: 'p', label: 'Paragraph' },
                  { value: 'h2', label: 'Heading' },
                  { value: 'h3', label: 'Subheading' },
                  { value: 'blockquote', label: 'Quote' },
                ]}
              />
            </div>
            <span className="rte-sep" aria-hidden />
            <Tool label="Bold" keys="Ctrl+B" on={tools.b} onClick={() => run('bold')}>
              {I.bold}
            </Tool>
            <Tool label="Italic" keys="Ctrl+I" on={tools.i} onClick={() => run('italic')}>
              {I.italic}
            </Tool>
            <Tool label="Underline" keys="Ctrl+U" on={tools.u} onClick={() => run('underline')}>
              {I.underline}
            </Tool>
            <span className="rte-sep" aria-hidden />
            <Tool label="Bulleted list" on={tools.ul} onClick={() => run('insertUnorderedList')}>
              {I.svg('M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01')}
            </Tool>
            <Tool label="Numbered list" on={tools.ol} onClick={() => run('insertOrderedList')}>
              {I.svg('M10 6h10M10 12h10M10 18h10M4 5h1v4M4 9h2M4 14.5a1 1 0 0 1 2 0c0 .8-2 1.5-2 2.5h2')}
            </Tool>
            <Tool label="Quote" on={tools.block === 'blockquote'} onClick={() => setBlock('blockquote')}>
              {I.svg('M7 7h4v5c0 2.5-1.5 4-4 5M14 7h4v5c0 2.5-1.5 4-4 5')}
            </Tool>
            <span className="rte-sep" aria-hidden />
            <Tool label={tools.link ? 'Change link' : 'Link'} keys="Ctrl+K" on={tools.link} onClick={() => void addLink()}>
              {I.svg('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1')}
            </Tool>
            {tools.link ? (
              <Tool label="Remove link" onClick={() => run('unlink')}>
                {I.svg('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7M4 4l16 16')}
              </Tool>
            ) : null}
            {upload ? (
              <Tool label={uploading ? 'Uploading the picture…' : 'Picture'} onClick={() => fileInput.current?.click()} disabled={uploading}>
                {I.svg('M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15.5 9h.01')}
              </Tool>
            ) : null}
            <Tool
              label="Table"
              onClick={() =>
                insertBlocks('<table><tbody><tr><th><br></th><th><br></th><th><br></th></tr><tr><td><br></td><td><br></td><td><br></td></tr><tr><td><br></td><td><br></td><td><br></td></tr></tbody></table><p><br></p>')
              }
            >
              {I.svg('M4 5h16v14H4zM4 10h16M4 15h16M10 5v14M15 5v14')}
            </Tool>
            <Tool label="Line" onClick={() => run('insertHorizontalRule')}>
              {I.svg('M4 12h16')}
            </Tool>
            <span className="rte-sep" aria-hidden />
            <Tool label="Clear formatting" onClick={() => run('removeFormat')}>
              {I.svg('M6 5h12M12 5l-4 14M4 20l16-16')}
            </Tool>
            <Tool label="Undo" keys="Ctrl+Z" onClick={() => run('undo')}>
              {I.svg('M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3')}
            </Tool>
            <Tool label="Redo" keys="Ctrl+Y" onClick={() => run('redo')}>
              {I.svg('m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3')}
            </Tool>
            {tools.table ? (
              <div className="rte-table-tools" role="group" aria-label="Table">
                <button type="button" className="rte-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => tableEdit('row')}>
                  + Row
                </button>
                <button type="button" className="rte-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => tableEdit('col')}>
                  + Column
                </button>
                <button type="button" className="rte-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => tableEdit('head')}>
                  Heading row
                </button>
                <button type="button" className="rte-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => tableEdit('delrow')}>
                  − Row
                </button>
                <button type="button" className="rte-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => tableEdit('delcol')}>
                  − Column
                </button>
              </div>
            ) : null}
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={(e) => void pickedImage(e.target.files?.[0])} />
          </div>
        )}
        <div
          ref={area}
          id={id}
          className="rte-area sh-prose-preview"
          role="textbox"
          aria-multiline="true"
          aria-labelledby={`${id}-label`}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          contentEditable={!disabled}
          suppressContentEditableWarning
          spellCheck
          onInput={changed}
          onPaste={onPaste}
          onKeyDown={onKeyDown}
          onKeyUp={refresh}
          onMouseUp={refresh}
          onDrop={(e) => e.preventDefault()}
        />
      </div>
      {note ? (
        <p className="rte-note" role="status">
          {note}
        </p>
      ) : null}
      {error ? (
        <p className="form-error inline" id={`${id}-error`} role="alert">
          {error}
        </p>
      ) : help ? (
        <p className="field-help" id={`${id}-help`}>
          {help}
        </p>
      ) : null}
    </div>
  );
});
