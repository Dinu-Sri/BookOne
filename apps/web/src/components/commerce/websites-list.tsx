'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { RowMenu, SortHead, useDebouncedQuery, useListParams } from '@/components/assets/asset-list';
import { Badge, Card, type Tone } from '@/components/ui/bookone-ui';
import { Pager } from '@/components/ui/paged-table';
import { SearchField } from '@/components/ui/text-field';
import { SelectField } from '@/components/ui/select-field';

/** E-commerce → Websites (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 9): one row per BookOne website. */

export type WebsiteRow = {
  id: string;
  displayName: string;
  siteName: string;
  brandName: string;
  host: string | null;
  status: 'draft' | 'live' | 'paused' | 'closed';
  products: number;
  createdAt: string;
  publishedAt: string | null;
};

export const SITE_STATUS: Record<WebsiteRow['status'], { label: string; tone: Tone; help: string }> = {
  draft: { label: 'Draft', tone: 'neutral', help: 'Being set up. Customers cannot see it yet.' },
  live: { label: 'Live', tone: 'success', help: 'Open to customers.' },
  paused: { label: 'Paused', tone: 'warning', help: 'Customers see a closed sign; no new orders.' },
  closed: { label: 'Closed', tone: 'neutral', help: 'Closed for good. Its name and address are free again.' },
};

const PAGE = 10;
const day = (v: string | null) => (v ? v.slice(0, 10) : '—');

export function WebsitesList({ rows, canWrite, brandsWithout }: { rows: WebsiteRow[]; canWrite: boolean; brandsWithout: number }) {
  const { get, set, query: urlQuery } = useListParams();
  const [query, setQuery] = useDebouncedQuery(get, set);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const status = get('status') || 'open';
  const sort = get('sort') || 'created';
  const dir = get('dir') || (sort === 'created' || sort === 'products' ? 'desc' : 'asc');

  const filtered = useMemo(() => {
    const q = get('q').trim().toLowerCase();
    const list = rows.filter(
      (r) =>
        (status === 'all' || (status === 'open' ? r.status !== 'closed' : r.status === status)) &&
        (!q || [r.displayName, r.brandName, r.siteName, r.host ?? ''].some((s) => s.toLowerCase().includes(q))),
    );
    const key = (r: WebsiteRow): string | number =>
      sort === 'brand' ? r.brandName.toLowerCase() : sort === 'address' ? (r.host ?? '') : sort === 'status' ? r.status : sort === 'products' ? r.products : r.createdAt;
    return [...list].sort((a, b) => {
      const x = key(a);
      const y = key(b);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return dir === 'asc' ? c : -c;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, urlQuery]);
  useEffect(() => setPage(1), [urlQuery]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const safe = Math.min(page, pages);
  const pageRows = filtered.slice((safe - 1) * PAGE, safe * PAGE);
  const onSort = (k: string) => set({ sort: k, dir: sort === k ? (dir === 'asc' ? 'desc' : 'asc') : k === 'created' || k === 'products' ? 'desc' : 'asc' });
  const searched = Boolean(get('q')) || status !== 'open';

  return (
    <div className="workspace party-workspace">
      <div className="party-toolbar has-filters">
        <div className="party-search-form">
          <SearchField id="site-search" label="Search websites" value={query} onChange={setQuery} placeholder="Search brand, name or address…" />
        </div>
        <SelectField
          id="site-status-filter"
          label="Status"
          className="party-toolbar-filter"
          value={status}
          onChange={(v) => set({ status: v === 'open' ? '' : v })}
          options={[
            { value: 'open', label: 'Open websites' },
            { value: 'draft', label: 'Draft' },
            { value: 'live', label: 'Live' },
            { value: 'paused', label: 'Paused' },
            { value: 'closed', label: 'Closed' },
            { value: 'all', label: 'All websites' },
          ]}
        />
        {canWrite && brandsWithout > 0 && rows.length > 0 ? (
          <Link href="/ecommerce/websites/new" className="button primary">
            New website
          </Link>
        ) : null}
      </div>
      {canWrite && brandsWithout === 0 && rows.some((r) => r.status !== 'closed') ? (
        <p className="party-filter-note" role="status">
          Every brand has a website. Add a brand in Company → Brands to make another, or close one to start again.
        </p>
      ) : null}

      <Card>
        <div className="card-body" style={{ padding: 0 }}>
          {pageRows.length === 0 ? (
            <div className="empty-state" style={{ padding: 28 }}>
              <h3>{rows.length === 0 ? 'No websites yet' : searched ? 'No matches' : 'No open websites'}</h3>
              <p>
                {rows.length === 0
                  ? brandsWithout === 0
                    ? 'A website sells for one brand. Add a brand with a location in Company → Brands and Company → Locations first.'
                    : 'Make a shop for one of your brands from a BookOne template. It starts as a draft that only you can see.'
                  : searched
                    ? 'Try another search or status.'
                    : 'Choose All websites to see closed ones.'}
              </p>
              {rows.length === 0 && canWrite && brandsWithout > 0 ? (
                <p>
                  <Link href="/ecommerce/websites/new" className="button primary">
                    New website
                  </Link>
                </p>
              ) : null}
            </div>
          ) : (
            <div className="table-wrap table-wrap-actions">
              <table className="table site-table">
                <thead>
                  <tr>
                    <SortHead label="Brand" k="brand" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Address" k="address" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Status" k="status" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Products" k="products" sort={sort} dir={dir} onSort={onSort} num />
                    <SortHead label="Made" k="created" sort={sort} dir={dir} onSort={onSort} />
                    <th className="th-actions" style={{ width: 132 }} aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => (
                    <tr key={r.id}>
                      <td className="asset-wrap">
                        <Link href={`/ecommerce/websites/${r.id}`}>
                          <strong>{r.brandName}</strong>
                        </Link>
                        {r.displayName !== r.brandName ? <span className="site-sub">{r.displayName}</span> : null}
                      </td>
                      <td className="site-host">{r.host ?? <span className="asset-muted">Released</span>}</td>
                      <td>
                        <span title={SITE_STATUS[r.status].help}>
                          <Badge tone={SITE_STATUS[r.status].tone}>{SITE_STATUS[r.status].label}</Badge>
                        </span>
                      </td>
                      <td className="num">{r.products}</td>
                      <td>{day(r.createdAt)}</td>
                      <td className="td-actions">
                        <div className="party-row-actions party-row-actions-inline">
                          <RowMenu id={r.id} openId={openId} setOpenId={setOpenId}>
                            <Link href={`/ecommerce/websites/${r.id}`} className="doc-action-item" role="menuitem">
                              Open website
                            </Link>
                            {canWrite && r.status !== 'closed' ? (
                              <>
                                <Link href={`/ecommerce/websites/${r.id}#design`} className="doc-action-item" role="menuitem">
                                  Change the design
                                </Link>
                                <Link href={`/ecommerce/websites/${r.id}#publish`} className="doc-action-item" role="menuitem">
                                  {r.status === 'draft' ? 'Check and publish' : 'Pause or close'}
                                </Link>
                              </>
                            ) : null}
                          </RowMenu>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {filtered.length > 0 ? <Pager total={filtered.length} page={safe} setPage={setPage} /> : null}
        </div>
      </Card>
      <p className="party-filter-note">
        Only shops made in BookOne are listed here. A website of your own (custom-built, WooCommerce) connects through{' '}
        <Link href="/ecommerce/channels">Channels</Link> and the <Link href="/ecommerce/developer">Developer API</Link>; its orders appear in{' '}
        <Link href="/ecommerce/orders">Online orders</Link>.
      </p>
    </div>
  );
}

