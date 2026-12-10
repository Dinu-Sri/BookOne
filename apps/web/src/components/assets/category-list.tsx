'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card } from '@/components/ui/bookone-ui';
import { SelectField } from '@/components/ui/select-field';
import { CATEGORY_KIND_WORDS, filterCategoryList, lifeWords } from '@/lib/asset-category-list';
import { METHOD_WORDS } from '@/lib/assets';
import { Pager, RowMenu, SortHead, useDebouncedQuery, useListParams } from './asset-list';
import { StandardCategoriesButton } from './asset-forms';

const PAGE_SIZE = 10;

export type CategoryRow = {
  id: string;
  name: string;
  kind: string;
  method: string;
  lifeMonths: number | null;
  rateBp: number | null;
  costCode: string;
  costName: string;
  accumulatedCode: string | null;
  expenseCode: string | null;
  disposalCode: string;
  assets: number;
};

/** Asset categories: the Products list pattern; adding and editing open their own screen. */
export function CategoryList({ rows, canWrite }: { rows: CategoryRow[]; canWrite: boolean }) {
  const { get, set, query: urlQuery } = useListParams();
  const [query, setQuery] = useDebouncedQuery(get, set);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const sort = get('sort') || 'name';
  const dir = get('dir') || (sort === 'assets' ? 'desc' : 'asc');
  const filtered = useMemo(
    () => filterCategoryList(rows, { q: get('q'), kind: get('kind'), sort, dir }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, urlQuery],
  );
  useEffect(() => setPage(1), [urlQuery]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safe = Math.min(page, pages);
  const pageRows = filtered.slice((safe - 1) * PAGE_SIZE, safe * PAGE_SIZE);
  const onSort = (k: string) => set({ sort: k, dir: sort === k ? (dir === 'asc' ? 'desc' : 'asc') : k === 'assets' ? 'desc' : 'asc' });
  const kinds = [...new Set(rows.map((r) => r.kind))];

  if (rows.length === 0) {
    return (
      <div className="workspace party-workspace">
        {canWrite ? (
          <StandardCategoriesButton
            extra={
              <Link href="/assets/categories/new" className="button secondary">
                Add my own category
              </Link>
            }
          />
        ) : (
          <Card>
            <div className="empty-state" style={{ padding: 28 }}>
              <h3>No asset categories yet</h3>
              <p>A category names the accounts and the depreciation for a group of assets, such as furniture or vehicles.</p>
            </div>
          </Card>
        )}
      </div>
    );
  }

  return (
    <div className="workspace party-workspace">
      <div className="party-toolbar has-filters asset-toolbar">
        <div className="party-search-form">
          <input
            className="input party-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or account…"
            aria-label="Search categories"
            autoComplete="off"
          />
        </div>
        {kinds.length > 1 ? (
          <SelectField
            id="category-kind-filter"
            label="Kind"
            className="party-toolbar-filter"
            value={get('kind')}
            onChange={(v) => set({ kind: v })}
            placeholder="All kinds"
            options={[{ value: '', label: 'All kinds' }, ...kinds.map((k) => ({ value: k, label: CATEGORY_KIND_WORDS[k] ?? k }))]}
          />
        ) : null}
        {canWrite ? (
          <Link href="/assets/categories/new">
            <Button variant="primary" type="button">
              New category
            </Button>
          </Link>
        ) : null}
      </div>

      <Card>
        <div className="card-body" style={{ padding: 0 }}>
          {pageRows.length === 0 ? (
            <div className="empty-state" style={{ padding: 28 }}>
              <h3>No matches</h3>
              <p>Try another search or kind.</p>
            </div>
          ) : (
            <div className="table-wrap table-wrap-actions">
              <table className="table asset-table">
                <thead>
                  <tr>
                    <SortHead label="Name" k="name" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Kind" k="kind" sort={sort} dir={dir} onSort={onSort} />
                    <th>Depreciation</th>
                    <SortHead label="Life" k="lifeMonths" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Cost account" k="costCode" sort={sort} dir={dir} onSort={onSort} />
                    <th>Accumulated</th>
                    <th>Expense</th>
                    <th>Gain or loss</th>
                    <SortHead label="Assets" k="assets" sort={sort} dir={dir} onSort={onSort} num />
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((c) => (
                    <tr key={c.id}>
                      <td className="asset-wrap">
                        <strong>{c.name}</strong>
                      </td>
                      <td>
                        <Badge tone="neutral">{CATEGORY_KIND_WORDS[c.kind] ?? c.kind}</Badge>
                      </td>
                      <td>
                        {METHOD_WORDS[c.method as keyof typeof METHOD_WORDS] ?? c.method}
                        {c.rateBp ? ` ${c.rateBp / 100}%` : ''}
                      </td>
                      <td>{c.lifeMonths ? lifeWords(c.lifeMonths).split(' = ').pop() : '—'}</td>
                      <td title={c.costName}>{c.costCode}</td>
                      <td>{c.accumulatedCode ?? '—'}</td>
                      <td>{c.expenseCode ?? '—'}</td>
                      <td>{c.disposalCode}</td>
                      <td className="num">
                        {c.assets ? <Link href={`/assets?status=all&category=${c.id}`}>{c.assets}</Link> : 0}
                      </td>
                      <td className="asset-act">
                        <RowMenu id={c.id} openId={openId} setOpenId={setOpenId}>
                          {canWrite ? (
                            <Link href={`/assets/categories/${c.id}`} className="doc-action-item" role="menuitem">
                              Edit category
                            </Link>
                          ) : null}
                          <Link href={`/assets?status=all&category=${c.id}`} className="doc-action-item" role="menuitem">
                            Its assets in the register
                          </Link>
                          {canWrite ? (
                            <Link href={`/assets/new?category=${c.id}`} className="doc-action-item" role="menuitem">
                              Add an asset in this category
                            </Link>
                          ) : null}
                        </RowMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager total={filtered.length} page={safe} setPage={setPage} />
        </div>
      </Card>
    </div>
  );
}
