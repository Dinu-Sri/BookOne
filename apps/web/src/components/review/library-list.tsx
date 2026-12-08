import type { LibrarySource } from '@/lib/golden-review';

/** The standards an expert can cite, with download and link buttons. */
export function LibraryList({ sources }: { sources: LibrarySource[] }) {
  if (!sources.length) {
    return (
      <div className="ux-empty">
        <h2>The library is empty</h2>
        <p>The BookOne owner adds the standards here. Ask them for the one you want to cite.</p>
      </div>
    );
  }
  return (
    <section className="ux-card" aria-label="Standards">
      <div className="ux-rows">
        {sources.map((s) => (
          <div className="ux-row" key={s.id}>
            <div className="ux-row-text">
              <strong>{s.title}</strong>
              <span>{[s.issuer, s.versionLabel, s.effectiveDate ? `effective ${s.effectiveDate}` : null].filter(Boolean).join(' · ') || ' '}</span>
            </div>
            <div className="ux-row-side">
              {s.hasFile ? (
                <a className="button secondary" href={`/review/library/${s.id}/file`}>
                  Download PDF
                </a>
              ) : null}
              {s.url ? (
                <a className="button ghost" href={s.url} target="_blank" rel="noreferrer">
                  Open link
                </a>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
