/**
 * The user guide's keyword index (apps/web/content/docs), built once per server. Used by the docs search box (/api/search)
 * and by the AI's search_docs tool, so both find the same sections.
 */
import { docsPageData, source } from '@/lib/source';

export type SearchHit = {
  id: string;
  type: 'page' | 'text';
  content: string;
  url: string;
};

/**
 * Fast in-process docs search (Fumadocs-compatible hit shape).
 * Avoids Orama init issues on our stack; plenty fast for MDX doc set.
 */
function buildIndex(): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const page of source.getPages()) {
    const data = docsPageData(page);
    const title = data.title ?? 'Untitled';
    const description = typeof data.description === 'string' ? data.description : '';
    hits.push({
      id: page.url,
      type: 'page',
      content: title,
      url: page.url,
    });
    if (description) {
      hits.push({
        id: `${page.url}#desc`,
        type: 'text',
        content: description,
        url: page.url,
      });
    }
    const structured = data.structuredData;
    if (Array.isArray(structured?.headings)) {
      for (const h of structured.headings) {
        if (typeof h?.content === 'string' && h.content.trim()) {
          hits.push({
            id: `${page.url}#h-${h.id ?? h.content}`,
            type: 'text',
            content: h.content,
            url: h.id ? `${page.url}#${h.id}` : page.url,
          });
        }
      }
    }
    if (Array.isArray(structured?.contents)) {
      for (const c of structured.contents) {
        if (typeof c?.content === 'string' && c.content.trim()) {
          hits.push({
            id: `${page.url}#c-${c.heading ?? c.content.slice(0, 24)}`,
            type: 'text',
            content: c.content,
            url: c.heading ? `${page.url}#${c.heading}` : page.url,
          });
        }
      }
    }
  }
  return hits;
}

let index: SearchHit[] | null = null;

/** Hits for a query, best first: a word in the text scores its length, at the start 5 more, a page title 10 more. */
export function searchDocsHits(raw: string, limit = 24): SearchHit[] {
  const query = raw.trim().toLowerCase();
  if (!query) return [];
  index ??= buildIndex();
  const terms = query.split(/\s+/).filter(Boolean);
  return index
    .map((hit) => {
      const hay = hit.content.toLowerCase();
      let score = 0;
      for (const t of terms) {
        if (hay.includes(t)) score += t.length;
        if (hay.startsWith(t)) score += 5;
      }
      if (hit.type === 'page' && score > 0) score += 10;
      return { hit, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ hit }) => hit);
}

/** For the AI: a few sections with their text cut short, and the link to open. */
export function searchDocs(raw: string, limit = 6): { text: string; link: string }[] {
  return searchDocsHits(raw, limit).map((h) => ({ text: h.content.length > 400 ? `${h.content.slice(0, 399)}…` : h.content, link: h.url }));
}
