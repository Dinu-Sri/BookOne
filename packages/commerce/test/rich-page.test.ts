import { describe, expect, it } from 'vitest';
import {
  checkPageSlug,
  docImageIds,
  docToEditorHtml,
  docToText,
  RICH_LIMITS,
  safeHref,
  slugFromTitle,
  textToDoc,
  validatePageDoc,
  validateSitePage,
  type RichDoc,
} from '../src/rich-page';

const IMG = '0b6b1d8e-3c1a-4f39-9f5e-1a2b3c4d5e6f';

describe('website page documents (design section 18)', () => {
  it('keeps headings, marks, lists, quotes, tables, images and lines', () => {
    const r = validatePageDoc(
      {
        v: 1,
        blocks: [
          { type: 'h2', runs: [{ text: 'Delivery' }] },
          { type: 'p', runs: [{ text: 'We ship ' }, { text: 'fast', b: true, i: true }, { text: '.', b: false }] },
          { type: 'ul', items: [[{ text: 'Colombo' }], [{ text: 'Kandy', u: true }]] },
          { type: 'quote', runs: [{ text: 'Best shop', href: 'https://example.lk/reviews' }] },
          { type: 'table', head: true, rows: [[[{ text: 'Area' }], [{ text: 'Fee' }]], [[{ text: 'Colombo' }], [{ text: '350' }]]] },
          { type: 'hr' },
          { type: 'img', id: IMG.toUpperCase(), w: 800, h: 600, alt: ' A  van ' },
        ],
      },
      { imageIds: new Set([IMG]) },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.blocks.map((b) => b.type)).toEqual(['h2', 'p', 'ul', 'quote', 'table', 'hr', 'img']);
    expect(r.doc.blocks[1]).toEqual({ type: 'p', runs: [{ text: 'We ship ' }, { text: 'fast', b: true, i: true }, { text: '.' }] });
    expect(r.doc.blocks[6]).toEqual({ type: 'img', id: IMG, w: 800, h: 600, alt: 'A van' });
  });

  it('joins runs with the same marks, drops empty paragraphs and trailing lines', () => {
    const r = validatePageDoc({ v: 1, blocks: [{ type: 'p', runs: [{ text: 'a' }, { text: 'b' }, { text: '' }] }, { type: 'p', runs: [] }, { type: 'hr' }, { type: 'hr' }] });
    expect(r.ok && r.doc.blocks).toEqual([{ type: 'p', runs: [{ text: 'ab' }] }]);
  });

  it('refuses unknown block kinds and stored HTML or scripts as blocks', () => {
    expect(validatePageDoc({ v: 1, blocks: [{ type: 'script', runs: [{ text: 'alert(1)' }] }] }).ok).toBe(false);
    expect(validatePageDoc({ v: 1, blocks: [{ type: 'html', html: '<b>x</b>' }] }).ok).toBe(false);
    expect(validatePageDoc('<p>hi</p>').ok).toBe(false);
    expect(validatePageDoc({ v: 2, blocks: [] }).ok).toBe(false);
  });

  it('keeps text that looks like HTML as text, and the editor HTML escapes it', () => {
    const r = validatePageDoc({ v: 1, blocks: [{ type: 'p', runs: [{ text: '<img src=x onerror=alert(1)>' }] }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(docToEditorHtml(r.doc, () => '')).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  });

  it('refuses unsafe links', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' data:text/html,x', '//evil.example', 'vbscript:x', 'https://a.lk/\\x', 'java\tscript:x', 'mailto:', 'tel:abc']) {
      expect(safeHref(bad), bad).toBeNull();
      expect(validatePageDoc({ v: 1, blocks: [{ type: 'p', runs: [{ text: 'x', href: bad }] }] }).ok, bad).toBe(false);
    }
    expect(safeHref('https://example.lk/a?b=1')).toBe('https://example.lk/a?b=1');
    expect(safeHref('/pages/size-guide')).toBe('/pages/size-guide');
    expect(safeHref('mailto:hello@shop.lk')).toBe('mailto:hello@shop.lk');
    expect(safeHref('tel:+94 77 123 4567')).toBe('tel:+94 77 123 4567');
  });

  it('accepts only images uploaded to the website', () => {
    const doc = { v: 1, blocks: [{ type: 'img', id: IMG, w: 1, h: 1, alt: '' }] };
    expect(validatePageDoc(doc, { imageIds: new Set() }).ok).toBe(false);
    expect(validatePageDoc({ v: 1, blocks: [{ type: 'img', id: 'https://evil.example/x.png' }] }).ok).toBe(false);
    const ok = validatePageDoc({ ...doc, blocks: [{ ...doc.blocks[0], url: 'https://evil.example/x.png' }] }, { imageIds: new Set([IMG]) });
    expect(ok.ok && ok.doc.blocks[0]).toEqual({ type: 'img', id: IMG, w: 1, h: 1, alt: '' });
    expect(ok.ok && docImageIds(ok.doc)).toEqual([IMG]);
  });

  it('evens out table rows and enforces the size limits', () => {
    const r = validatePageDoc({ v: 1, blocks: [{ type: 'table', head: false, rows: [[[{ text: 'a' }], [{ text: 'b' }]], [[{ text: 'c' }]], [[], []]] }] });
    expect(r.ok && r.doc.blocks[0]).toEqual({ type: 'table', head: false, rows: [[[{ text: 'a' }], [{ text: 'b' }]], [[{ text: 'c' }], []]] });
    const many = { v: 1, blocks: Array.from({ length: RICH_LIMITS.blocks + 1 }, () => ({ type: 'p', runs: [{ text: 'x' }] })) };
    expect(validatePageDoc(many).ok).toBe(false);
    const long = { v: 1, blocks: Array.from({ length: 5 }, () => ({ type: 'p', runs: [{ text: 'x'.repeat(9000) }] })) };
    expect(validatePageDoc(long).ok).toBe(false);
  });

  it('turns documents into plain text and plain text into documents', () => {
    const doc: RichDoc = {
      v: 1,
      blocks: [
        { type: 'h2', runs: [{ text: 'Returns' }] },
        { type: 'ol', items: [[{ text: 'Call us' }], [{ text: 'Send it' }]] },
      ],
    };
    expect(docToText(doc)).toBe('Returns\n\n1. Call us\n2. Send it');
    expect(textToDoc('One\nline\n\n\nTwo')).toEqual({ v: 1, blocks: [{ type: 'p', runs: [{ text: 'One\nline' }] }, { type: 'p', runs: [{ text: 'Two' }] }] });
    expect(docToEditorHtml(textToDoc('a\nb'), () => '')).toBe('<p>a<br>b</p>');
  });
});

describe('own pages', () => {
  it('suggests and checks addresses', () => {
    expect(slugFromTitle('Our Story & Team!')).toBe('our-story-team');
    expect(slugFromTitle('Café Menu')).toBe('cafe-menu');
    expect(checkPageSlug('size-guide')).toEqual({ ok: true, slug: 'size-guide' });
    for (const bad of ['', 'Size Guide', 'a--b', '-a', 'terms', 'cart', 'x'.repeat(61)]) expect(checkPageSlug(bad).ok, bad).toBe(false);
  });

  it('checks the page fields', () => {
    expect(validateSitePage({ title: ' Size  guide ', slug: 'size-guide', status: 'published', placement: 'footer' })).toEqual({
      ok: true,
      page: { title: 'Size guide', slug: 'size-guide', status: 'published', placement: 'footer' },
    });
    const bad = validateSitePage({ title: '<b>', slug: 'privacy', status: 'live', placement: 'side' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['placement', 'slug', 'status', 'title']);
  });
});

describe('policies with documents', () => {
  it('writes the plain text from the document and keeps the document', async () => {
    const { validatePages, validateSettings } = await import('../src/site-builder');
    const doc = { v: 1, blocks: [{ type: 'h2', runs: [{ text: 'Returns' }] }, { type: 'p', runs: [{ text: 'Within ' }, { text: '7 days', b: true }] }] };
    const r = validatePages({ returns: 'old text', docs: { returns: doc, terms: { v: 1, blocks: [] } } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pages.returns).toBe('Returns\n\nWithin 7 days');
    expect(r.pages.docs?.returns?.blocks).toHaveLength(2);
    expect(r.pages.terms).toBe('');
    expect(r.pages.docs?.terms).toBeUndefined();
    const bad = validatePages({ docs: { privacy: { v: 1, blocks: [{ type: 'p', runs: [{ text: 'x', href: 'javascript:alert(1)' }] }] } } });
    expect(bad.ok).toBe(false);
    expect(validateSettings('mobile-shop', { heroImage: IMG }).ok).toBe(true);
    expect(validateSettings('mobile-shop', { heroImage: 'https://evil.example/x.png' }).ok).toBe(false);
  });
});
