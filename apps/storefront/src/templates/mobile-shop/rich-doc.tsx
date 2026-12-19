import Link from 'next/link';
import type { ReactNode } from 'react';
import type { RichBlock, RichDoc, RichRun } from '@/lib/types';

/**
 * Draws a page document (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 18) with React elements, one per block and run. It
 * never sets raw HTML (no inner-HTML prop) and never receives HTML, so a page cannot carry a script, a style or an event handler.
 * Links and pictures are checked again here: the shop does not take the ERP's word for it.
 */

/** A link a page may carry: https, http, mailto, tel, a path on the shop or a #anchor. */
export function pageHref(raw: string | undefined): string | null {
  if (!raw) return null;
  const href = raw.trim();
  // eslint-disable-next-line no-control-regex
  if (!href || href.length > 500 || /[\u0000-\u001f\u007f\\<>"`]/.test(href)) return null;
  if (href.startsWith('/')) return href.startsWith('//') ? null : href;
  if (/^#[A-Za-z0-9_-]{1,80}$/.test(href)) return href;
  if (/^https?:\/\/[^/\s]+/i.test(href)) return href;
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(href)) return href;
  if (/^tel:\+?[0-9() -]{3,20}$/i.test(href)) return href;
  return null;
}

/** A picture address from the API: BookOne's media address over http(s) only. */
export function pageImage(raw: string | undefined): string | null {
  if (!raw) return null;
  return /^https?:\/\/[^/\s]+\/api\/commerce\/media\/[0-9a-f-]{36}\/s_[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/i.test(raw) ? raw : null;
}

function Run({ r }: { r: RichRun }) {
  const lines = r.text.split('\n');
  let node: ReactNode = lines.map((line, i) => (
    <span key={i}>
      {i > 0 ? <br /> : null}
      {line}
    </span>
  ));
  if (lines.length === 1) node = lines[0];
  if (r.u) node = <u>{node}</u>;
  if (r.i) node = <em>{node}</em>;
  if (r.b) node = <strong>{node}</strong>;
  const href = pageHref(r.href);
  if (href) {
    if (href.startsWith('/')) node = <Link href={href}>{node}</Link>;
    else if (href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) node = <a href={href}>{node}</a>;
    else
      node = (
        <a href={href} target="_blank" rel="noopener noreferrer nofollow">
          {node}
        </a>
      );
  }
  return <>{node}</>;
}

function Runs({ runs }: { runs: RichRun[] }) {
  return (
    <>
      {runs.map((r, i) => (
        <Run key={i} r={r} />
      ))}
    </>
  );
}

function Block({ b, eager }: { b: RichBlock; eager: boolean }) {
  switch (b.type) {
    case 'p':
      return (
        <p>
          <Runs runs={b.runs} />
        </p>
      );
    case 'h2':
      return (
        <h2>
          <Runs runs={b.runs} />
        </h2>
      );
    case 'h3':
      return (
        <h3>
          <Runs runs={b.runs} />
        </h3>
      );
    case 'quote':
      return (
        <blockquote>
          <Runs runs={b.runs} />
        </blockquote>
      );
    case 'ul':
    case 'ol': {
      const items = b.items.map((it, i) => (
        <li key={i}>
          <Runs runs={it} />
        </li>
      ));
      return b.type === 'ul' ? <ul>{items}</ul> : <ol>{items}</ol>;
    }
    case 'table': {
      const [first, ...rest] = b.rows;
      const head = b.head && first ? first : null;
      const body = head ? rest : b.rows;
      return (
        <div className="sh-table-wrap">
          <table>
            {head ? (
              <thead>
                <tr>
                  {head.map((c, i) => (
                    <th key={i} scope="col">
                      <Runs runs={c} />
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {body.map((row, i) => (
                <tr key={i}>
                  {row.map((c, j) => (
                    <td key={j}>
                      <Runs runs={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'img': {
      const src = pageImage(b.url);
      if (!src) return null;
      return (
        <figure>
          <img src={src} alt={b.alt} width={b.w} height={b.h} loading={eager ? 'eager' : 'lazy'} decoding="async" />
        </figure>
      );
    }
    case 'hr':
      return <hr />;
    default:
      return null;
  }
}

export function RichDocView({ doc }: { doc: RichDoc }) {
  const blocks = Array.isArray(doc?.blocks) ? doc.blocks : [];
  const firstImage = blocks.findIndex((b) => b.type === 'img');
  return (
    <div className="sh-prose">
      {blocks.map((b, i) => (
        <Block key={i} b={b} eager={i === firstImage && i < 3} />
      ))}
    </div>
  );
}
