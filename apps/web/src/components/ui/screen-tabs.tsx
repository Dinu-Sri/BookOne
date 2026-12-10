'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';

export type ScreenTab = { id: string; label: string; count?: number; tone?: 'danger' | 'warning' };

/**
 * BookOne design system: a screen of tabs in the product page's shell (Back, tabs, actions, one scrolling panel), so a long record
 * page, an overview or a settings page with several lists is read one section at a time instead of one long scroll.
 * `#id` in the link opens that tab. Rules: docs/UI_DESIGN_RULEBOOK.md "Screens with sections use tabs".
 */
export function ScreenTabs({
  backHref,
  backLabel,
  tabs,
  panels,
  head,
  initial,
  actions,
  label = 'Sections',
}: {
  /** Leave out on a top-level screen (an overview) that has no list to go back to. */
  backHref?: string;
  backLabel?: string;
  tabs: ScreenTab[];
  panels: Record<string, ReactNode>;
  /** A strip under the tabs that stays while tabs change: what the screen is about (name, status). */
  head?: ReactNode;
  initial?: string;
  /** Buttons at the right of the tab bar; at most one primary. */
  actions?: ReactNode;
  label?: string;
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
    <div className="party-form-shell screen-tabs">
      <div className="party-form-top">
        {backHref ? (
          <Link href={backHref} className="party-back-btn">
            <span className="party-back-arrow" aria-hidden>
              ←
            </span>
            <span>
              <strong>Back to list</strong>
              <small>{backLabel}</small>
            </span>
          </Link>
        ) : null}
        <div className="party-tabs" role="tablist" aria-label={label}>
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
              {t.count ? <span className={`screen-tab-count${t.tone ? ` is-${t.tone}` : ''}`}>{t.count}</span> : null}
            </button>
          ))}
        </div>
        {actions ? <div className="screen-tabs-actions">{actions}</div> : null}
      </div>
      {head}
      <div className="party-form-body screen-tabs-body">
        {tabs.map((t) => (
          <div key={t.id} id={`panel-${t.id}`} role="tabpanel" aria-labelledby={`tab-${t.id}`} className="party-tab-panel screen-tab-panel" hidden={tab !== t.id}>
            {panels[t.id]}
          </div>
        ))}
      </div>
    </div>
  );
}
