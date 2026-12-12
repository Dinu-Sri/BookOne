'use client';

/**
 * The few pieces of Markdown an answer uses, drawn as React elements (never as HTML from the model): paragraphs, headings,
 * bullet and numbered lists, tables, **bold**, `code` and links. A link opens only a BookOne page (a path starting with /)
 * or an https page in a new tab; anything else shows as plain text.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';

/** Only same-site paths and https links are followed; anything else (javascript:, data:, //host) shows as plain text. */
export function safeHref(href: string): { href: string; internal: boolean } | null {
  const h = href.trim();
  if (h.startsWith('/') && !h.startsWith('//')) return { href: h, internal: true };
  if (/^https:\/\/[^\s]+$/i.test(h)) return { href: h, internal: false };
  return null;
}

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1] !== undefined) {
      const link = safeHref(m[2]!);
      if (!link) out.push(m[1]);
      else if (link.internal)
        out.push(
          <Link key={k} href={link.href}>
            {m[1]}
          </Link>,
        );
      else
        out.push(
          <a key={k} href={link.href} target="_blank" rel="noopener noreferrer">
            {m[1]}
          </a>,
        );
    } else if (m[3] !== undefined) out.push(<strong key={k}>{m[3]}</strong>);
    else if (m[4] !== undefined) out.push(<code key={k}>{m[4]}</code>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
const isRule = (row: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(row);
const numeric = (s: string) => /^[-(]?\s*(LKR\s*)?[\d,]+(\.\d+)?\s*\)?%?$/.test(s.replace(/\*\*/g, ''));

export function AiMarkdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let b = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const key = `b${b++}`;
    if (!line.trim()) {
      i += 1;
      continue;
    }
    if (line.trim().startsWith('|') && i + 1 < lines.length && isRule(lines[i + 1]!)) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.trim().startsWith('|')) rows.push(cells(lines[i++]!));
      blocks.push(
        <div key={key} className="ai-md-table">
          <table>
            <thead>
              <tr>
                {head.map((h, j) => (
                  <th key={j}>{inline(h, `${key}h${j}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, j) => (
                    <td key={j} className={numeric(c) ? 'num' : undefined}>
                      {inline(c, `${key}r${ri}c${j}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <p key={key} className="ai-md-h">
          {inline(heading[2]!, key)}
        </p>,
      );
      i += 1;
      continue;
    }
    if (/^\s*([-*]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+[.)])\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*([-*]|\d+[.)])\s+/, ''));
      const ListTag = ordered ? 'ol' : 'ul';
      blocks.push(
        <ListTag key={key}>
          {items.map((it, j) => (
            <li key={j}>{inline(it, `${key}i${j}`)}</li>
          ))}
        </ListTag>,
      );
      continue;
    }
    // The first line always joins the paragraph, so a stray "|" line can never stop the loop.
    const para: string[] = [lines[i++]!];
    while (i < lines.length && lines[i]!.trim() && !/^\s*([-*]|\d+[.)])\s+/.test(lines[i]!) && !/^#{1,4}\s/.test(lines[i]!) && !lines[i]!.trim().startsWith('|'))
      para.push(lines[i++]!);
    blocks.push(<p key={key}>{inline(para.join(' '), key)}</p>);
  }
  return <div className="ai-md">{blocks}</div>;
}
