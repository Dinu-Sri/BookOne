'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';

export type AssetTab = { id: string; label: string; count?: number };

/**
 * A screen of tabs in the product page's shell (Back, tabs, one scrolling panel), so a long asset page or a settings page with
 * several lists is read one section at a time instead of one long scroll. `#id` in the link opens that tab.
 */
export function AssetTabs({
  backHref,
  backLabel,
  tabs,
  panels,
  head,
  initial,
}: {
  backHref: string;
  backLabel: string;
  tabs: AssetTab[];
  panels: Record<string, ReactNode>;
  head?: ReactNode;
  initial?: string;
}) {
  const first = tabs.find((t) => t.id === initial)?.id ?? tabs[0]?.id ?? '';
  const [tab, setTab] = useState(first);

  useEffect(() => {
    const fromHash = () => {
      const id = window.location.hash.slice(1);
      if (tabs.some((t) => t.id === id)) setTab(id);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, [tabs]);

  function choose(id: string) {
    setTab(id);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${id}`);
  }

  return (
    <div className="party-form-shell asset-tabs-shell">
      <div className="party-form-top">
        <Link href={backHref} className="party-back-btn">
          <span className="party-back-arrow" aria-hidden>
            ←
          </span>
          <span>
            <strong>Back to list</strong>
            <small>{backLabel}</small>
          </span>
        </Link>
        <div className="party-tabs" role="tablist" aria-label="Sections">
          {tabs.map((t) => (
            <button
              key={t.id}
              id={`tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              className={`party-tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => choose(t.id)}
            >
              {t.label}
              {t.count ? <span className="asset-tab-count">{t.count}</span> : null}
            </button>
          ))}
        </div>
      </div>
      {head}
      <div className="party-form-body asset-tabs-body">
        {tabs.map((t) => (
          <div key={t.id} id={`panel-${t.id}`} role="tabpanel" aria-labelledby={`tab-${t.id}`} className="party-tab-panel asset-tab-panel" hidden={tab !== t.id}>
            {panels[t.id]}
          </div>
        ))}
      </div>
    </div>
  );
}
