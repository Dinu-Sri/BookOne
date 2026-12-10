'use client';

import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ArrowDown, ArrowUp, ArrowUpDown, Armchair, ChevronDown, Eye, Printer, QrCode, X } from 'lucide-react';
import { removeAsset } from '@/app/actions/assets';
import { DateRangePicker } from '@/components/layout/date-range-picker';
import { pushStatusToast } from '@/components/layout/status-toast';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge, Button, Card } from '@/components/ui/bookone-ui';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { SelectField } from '@/components/ui/select-field';
import {
  filterAssetList,
  filterDisposalList,
  listTotals,
  type AssetListRow,
  type DisposalListRow,
} from '@/lib/asset-list';
import { DISPOSAL_WORDS } from '@/lib/assets';

const PAGE_SIZE = 10;

export type AssetRegisterRow = AssetListRow & {
  method: string;
  lifeMonths: number | null;
  startMonth: string;
  residual: number;
  lastMonth: string | null;
  sourceWords: string;
  canRemove: boolean;
};

/** URL-held list state (search, filters, sort), as the Products list keeps `q`. */
export function useListParams() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const get = (k: string) => searchParams.get(k) ?? '';
  function set(changes: Record<string, string>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) params.set(k, v);
      else params.delete(k);
    }
    router.replace(params.toString() ? `${pathname}?${params}` : pathname, { scroll: false });
  }
  return { get, set, query: searchParams.toString() };
}

export function useDebouncedQuery(get: (k: string) => string, set: (c: Record<string, string>) => void) {
  const [query, setQuery] = useState(get('q'));
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (get('q') !== query) set({ q: query });
    }, 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  return [query, setQuery] as const;
}

export function SortHead({ label, k, sort, dir, onSort, num }: { label: string; k: string; sort: string; dir: string; onSort: (k: string) => void; num?: boolean }) {
  const active = sort === k;
  return (
    <th className={num ? 'num' : undefined} aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="th-sort-btn" onClick={() => onSort(k)}>
        {label}
        {!active ? (
          <ArrowUpDown size={13} className="th-sort-icon" aria-hidden />
        ) : dir === 'asc' ? (
          <ArrowUp size={13} className="th-sort-icon active" aria-hidden />
        ) : (
          <ArrowDown size={13} className="th-sort-icon active" aria-hidden />
        )}
      </button>
    </th>
  );
}

export function Pager({ total, page, setPage, extra }: { total: number; page: number; setPage: (p: number) => void; extra?: ReactNode }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="party-pagination">
      <span>
        {total} total
        {total > PAGE_SIZE ? ` · page ${page} of ${pages}` : ''}
        {extra}
      </span>
      {total > PAGE_SIZE ? (
        <div className="party-pagination-actions">
          <Button variant="secondary" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button variant="secondary" type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** One Actions menu per row, portaled and placed like the Products list (LIST_TABLE_UX_GUIDE §D). */
export function RowMenu({ id, openId, setOpenId, children }: { id: string; openId: string | null; setOpenId: (id: string | null) => void; children: ReactNode }) {
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const open = openId === id;

  function place() {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const up = window.innerHeight - r.bottom < 200 && r.top > 200;
    setPos({ top: up ? r.top - 4 : r.bottom + 4, left: Math.min(Math.max(8, r.right - 220), window.innerWidth - 228), up });
  }
  useEffect(() => {
    if (!open) return;
    place();
    const close = (e: Event) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || btn.current?.contains(t)) return;
      setOpenId(null);
    };
    const shut = () => setOpenId(null);
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', shut, true);
    window.addEventListener('resize', shut);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', shut, true);
      window.removeEventListener('resize', shut);
    };
  }, [open, setOpenId]);

  return (
    <div className="doc-action-menu">
      <Button variant="secondary" type="button" className="doc-action-trigger" ref={btn} onClick={() => setOpenId(open ? null : id)} aria-haspopup="menu" aria-expanded={open}>
        Actions
        <ChevronDown size={14} />
      </Button>
      {open && pos
        ? createPortal(
            <div
              ref={panel}
              className={`doc-action-panel doc-action-panel-fixed ${pos.up ? 'open-up' : ''}`}
              role="menu"
              style={{ position: 'fixed', top: pos.top, left: pos.left, transform: pos.up ? 'translateY(-100%)' : 'none', zIndex: 300, minWidth: 220, visibility: 'visible', opacity: 1, pointerEvents: 'auto' }}
              onClick={() => setOpenId(null)}
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function AssetSnapshot({ asset, onClose }: { asset: AssetRegisterRow; onClose: () => void }) {
  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="modal-panel party-snapshot" role="dialog" aria-modal="true" aria-label={`${asset.tag} ${asset.name}`} onClick={(e) => e.stopPropagation()}>
        <button className="party-snapshot-close" type="button" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
        <div className="party-snapshot-hero">
          <div className="party-snapshot-avatar" aria-hidden>
            <Armchair size={22} />
          </div>
          <div className="party-snapshot-hero-text">
            <p className="party-snapshot-kicker">{asset.category}</p>
            <h2>{asset.name}</h2>
            <div className="party-snapshot-meta">
              <span className="party-snapshot-chip">{asset.tag}</span>
              {asset.status === 'active' ? <Badge tone="success">In use</Badge> : <Badge tone="neutral">Disposed</Badge>}
            </div>
          </div>
        </div>
        <div className="party-snapshot-metrics">
          <div>
            <span>Cost</span>
            <strong>{formatLKR2(asset.cost)}</strong>
          </div>
          <div>
            <span>Depreciation</span>
            <strong>{formatLKR2(asset.accumulated)}</strong>
          </div>
          <div>
            <span>Book value</span>
            <strong>{formatLKR2(asset.bookValue)}</strong>
          </div>
        </div>
        <div className="party-snapshot-grid">
          <div className="party-snapshot-item">
            <div className="party-snapshot-item-label">Bought</div>
            <p>{asset.acquiredOn}</p>
          </div>
          <div className="party-snapshot-item">
            <div className="party-snapshot-item-label">Units</div>
            <p>{asset.units}</p>
          </div>
          <div className="party-snapshot-item">
            <div className="party-snapshot-item-label">Where</div>
            <p>{asset.where ?? 'Not placed yet'}</p>
          </div>
          <div className="party-snapshot-item">
            <div className="party-snapshot-item-label">With</div>
            <p>{asset.custodian ?? 'No one'}</p>
          </div>
          <div className="party-snapshot-item">
            <div className="party-snapshot-item-label">Depreciation</div>
            <p>
              {asset.method}
              {asset.lifeMonths ? ` · ${asset.lifeMonths} months from ${asset.startMonth}` : ''}
            </p>
          </div>
          <div className="party-snapshot-item">
            <div className="party-snapshot-item-label">Last month posted</div>
            <p>{asset.lastMonth ?? 'None yet'}</p>
          </div>
          <div className="party-snapshot-item">
            <div className="party-snapshot-item-label">Residual value</div>
            <p>{formatLKR2(asset.residual)}</p>
          </div>
          <div className="party-snapshot-item">
            <div className="party-snapshot-item-label">Serial</div>
            <p>{asset.serialNumber || '—'}</p>
          </div>
          <div className="party-snapshot-item wide">
            <div className="party-snapshot-item-label">Source</div>
            <p>
              {asset.sourceWords}
              {asset.sourceDocument ? ` · ${asset.sourceDocument}` : ''}
            </p>
          </div>
        </div>
        <div className="party-snapshot-actions">
          <Link href={`/assets/${asset.id}`} className="button secondary">
            Open asset
          </Link>
        </div>
      </div>
    </div>
  );
}

/** Asset register: the Products list pattern with status, category and date-bought filters, sorting, pages and print. */
export function AssetRegisterList({
  rows,
  categories,
  locations = [],
  toAdd,
  nextMonth,
  canWrite,
}: {
  rows: AssetRegisterRow[];
  categories: { id: string; name: string }[];
  locations?: { id: string; name: string }[];
  toAdd: number;
  nextMonth: string | null;
  canWrite: boolean;
}) {
  const router = useRouter();
  const { get, set, query: urlQuery } = useListParams();
  const [query, setQuery] = useDebouncedQuery(get, set);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [preview, setPreview] = useState<AssetRegisterRow | null>(null);
  const [removing, setRemoving] = useState<AssetRegisterRow | null>(null);
  const [busy, setBusy] = useState(false);
  const status = get('status') || 'active';
  const sort = get('sort') || 'tag';
  const dir = get('dir') || (sort === 'tag' || sort === 'acquiredOn' ? 'desc' : 'asc');

  const filtered = useMemo(
    () => filterAssetList(rows, { q: get('q'), status, category: get('category'), location: get('location'), from: get('from'), to: get('to'), sort, dir }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, urlQuery],
  );
  useEffect(() => setPage(1), [urlQuery]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safe = Math.min(page, pages);
  const pageRows = filtered.slice((safe - 1) * PAGE_SIZE, safe * PAGE_SIZE);
  const totals = listTotals(filtered);
  const searched = Boolean(get('q') || get('category') || get('location') || get('from') || get('to'));
  const onSort = (k: string) => set({ sort: k, dir: sort === k ? (dir === 'asc' ? 'desc' : 'asc') : ['cost', 'accumulated', 'bookValue', 'units', 'acquiredOn', 'tag'].includes(k) ? 'desc' : 'asc' });
  const printParams = new URLSearchParams(urlQuery);
  printParams.delete('page');

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      const r = await removeAsset(removing.id);
      if (!r.ok) pushStatusToast({ kind: 'error', message: r.error });
      else {
        pushStatusToast({ kind: 'success', message: `${removing.tag} removed from the register.` });
        router.refresh();
      }
      setRemoving(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="workspace party-workspace">
      <div className="party-toolbar has-filters asset-toolbar">
        <div className="party-search-form">
          <input
            className="input party-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tag, name, place or person…"
            title="Search by tag, name, place, custodian, serial or purchase"
            aria-label="Search assets"
            autoComplete="off"
          />
        </div>
        <SelectField
          id="asset-status-filter"
          label="Status"
          className="party-toolbar-filter"
          value={status}
          onChange={(v) => set({ status: v === 'active' ? '' : v })}
          options={[
            { value: 'active', label: 'In use' },
            { value: 'disposed', label: 'Disposed' },
            { value: 'all', label: 'All assets' },
          ]}
        />
        {categories.length ? (
          <SelectField
            id="asset-category-filter"
            label="Category"
            className="party-toolbar-filter"
            value={get('category')}
            onChange={(v) => set({ category: v })}
            placeholder="All categories"
            options={[{ value: '', label: 'All categories' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
          />
        ) : null}
        {locations.length ? (
          <SelectField
            id="asset-location-filter"
            label="Location"
            className="party-toolbar-filter"
            value={get('location')}
            onChange={(v) => set({ location: v })}
            placeholder="All locations"
            options={[{ value: '', label: 'All locations' }, { value: 'none', label: 'No location yet' }, ...locations.map((l) => ({ value: l.id, label: l.name }))]}
          />
        ) : null}
        <div className="party-toolbar-period" title="Date bought">
          <DateRangePicker compact />
        </div>
        <Link href={`/assets/print${printParams.toString() ? `?${printParams}` : ''}`} className="button secondary" target="_blank" rel="noopener">
          <Printer size={15} aria-hidden /> Print
        </Link>
        <Link href={`/assets/labels${printParams.toString() ? `?${printParams}` : ''}`} className="button secondary" title="Print labels for the assets listed">
          <QrCode size={15} aria-hidden /> Labels
        </Link>
        {canWrite && nextMonth ? (
          <Link href={`/assets/depreciation?month=${nextMonth}`}>
            <Button variant="secondary" type="button">
              Run depreciation for {nextMonth}
            </Button>
          </Link>
        ) : null}
        {canWrite ? (
          <Link href="/assets/new">
            <Button variant="primary" type="button">
              Add asset
            </Button>
          </Link>
        ) : null}
      </div>
      {toAdd > 0 ? (
        <p className="party-filter-note asset-waiting" role="status">
          {toAdd} purchase{toAdd === 1 ? ' is' : 's are'} posted to an asset account but not yet in the register.{' '}
          {canWrite ? <Link href="/assets/new/purchase">Add {toAdd === 1 ? 'it' : 'them'}</Link> : null}
        </p>
      ) : null}

      <Card>
        <div className="card-body" style={{ padding: 0 }}>
          {pageRows.length === 0 ? (
            <div className="empty-state" style={{ padding: 28 }}>
              <h3>{rows.length === 0 ? 'No assets yet' : searched ? 'No matches' : status === 'active' ? 'No assets in use' : 'None here'}</h3>
              <p>
                {rows.length === 0
                  ? categories.length === 0
                    ? 'Set up Asset categories first; bills and cash purchases posted to their cost accounts then wait here to be added.'
                    : 'Add an asset from a posted purchase, or one owned before BookOne.'
                  : searched
                    ? 'Try another search, category or date range.'
                    : 'Choose All assets to see disposed ones too.'}
              </p>
            </div>
          ) : (
            <div className="table-wrap table-wrap-actions">
              <table className="table asset-table">
                <thead>
                  <tr>
                    <SortHead label="Tag" k="tag" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Name" k="name" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Category" k="category" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Where" k="where" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="With" k="custodian" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Bought" k="acquiredOn" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Cost" k="cost" sort={sort} dir={dir} onSort={onSort} num />
                    <SortHead label="Book value" k="bookValue" sort={sort} dir={dir} onSort={onSort} num />
                    <SortHead label="Status" k="status" sort={sort} dir={dir} onSort={onSort} />
                    <th className="th-actions" style={{ width: 132 }} aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <Link href={`/assets/${a.id}`}>
                          <strong>{a.tag}</strong>
                        </Link>
                      </td>
                      <td className="asset-wrap">{a.name}</td>
                      <td className="asset-wrap">{a.category}</td>
                      <td className="asset-wrap">{a.where ?? <span className="asset-muted">Not placed</span>}</td>
                      <td className="asset-wrap">{a.custodian ?? <span className="asset-muted">—</span>}</td>
                      <td>{a.acquiredOn}</td>
                      <td className="num">{formatLKR2(a.cost)}</td>
                      <td className="num">{formatLKR2(a.bookValue)}</td>
                      <td>{a.status === 'active' ? <Badge tone="success">In use</Badge> : <Badge tone="neutral">Disposed</Badge>}</td>
                      <td className="td-actions">
                        <div className="party-row-actions party-row-actions-inline">
                          <Button variant="ghost" className="icon" type="button" title="Quick view" aria-label={`Quick view ${a.tag}`} onClick={() => setPreview(a)}>
                            <Eye size={16} />
                          </Button>
                          <RowMenu id={a.id} openId={openId} setOpenId={setOpenId}>
                            <Link href={`/assets/${a.id}`} className="doc-action-item" role="menuitem">
                              Open asset and schedule
                            </Link>
                            <Link href={`/assets/labels?ids=${a.id}`} className="doc-action-item" role="menuitem">
                              Print label
                            </Link>
                            {canWrite && a.status === 'active' ? (
                              <Link href={`/assets/${a.id}#where`} className="doc-action-item" role="menuitem">
                                Move, assign or return
                              </Link>
                            ) : null}
                            {canWrite && a.status === 'active' ? (
                              <Link href={`/assets/${a.id}#dispose`} className="doc-action-item" role="menuitem">
                                Sell or write off
                              </Link>
                            ) : null}
                            {canWrite ? (
                              <Link href={`/assets/${a.id}#details`} className="doc-action-item" role="menuitem">
                                Edit name, serial or note
                              </Link>
                            ) : null}
                            {canWrite && a.canRemove ? (
                              <button type="button" className="doc-action-item danger" role="menuitem" onClick={() => setRemoving(a)}>
                                Remove from the register
                              </button>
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
          {filtered.length > 0 ? (
            <Pager
              total={filtered.length}
              page={safe}
              setPage={setPage}
              extra={
                <>
                  {' · cost '}
                  {formatLKR2(totals.cost)}
                  {' · depreciation '}
                  {formatLKR2(totals.accumulated)}
                  {' · book value '}
                  <strong>{formatLKR2(totals.bookValue)}</strong>
                </>
              }
            />
          ) : null}
        </div>
      </Card>

      <ConfirmDialog
        open={Boolean(removing)}
        title={`Remove ${removing?.tag ?? ''} from the register?`}
        message="Only for an asset added by mistake. Nothing is posted; its purchase stays in the books and can be added again."
        confirmLabel="Remove from the register"
        tone="danger"
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={remove}
      />
      {preview ? <AssetSnapshot asset={preview} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}

/** Disposals: what happened to assets that left, with the same list chrome. */
export function DisposalList({ rows }: { rows: DisposalListRow[] }) {
  const { get, set, query: urlQuery } = useListParams();
  const [query, setQuery] = useDebouncedQuery(get, set);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const sort = get('sort') || 'date';
  const dir = get('dir') || (sort === 'date' ? 'desc' : 'asc');
  const filtered = useMemo(
    () => filterDisposalList(rows, { q: get('q'), kind: get('kind'), from: get('from'), to: get('to'), sort, dir }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, urlQuery],
  );
  useEffect(() => setPage(1), [urlQuery]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safe = Math.min(page, pages);
  const pageRows = filtered.slice((safe - 1) * PAGE_SIZE, safe * PAGE_SIZE);
  const onSort = (k: string) => set({ sort: k, dir: sort === k ? (dir === 'asc' ? 'desc' : 'asc') : k === 'date' || k === 'cost' || k === 'proceeds' ? 'desc' : 'asc' });
  const gain = Math.round(filtered.reduce((s, d) => s + d.gain, 0) * 100) / 100;
  const printParams = new URLSearchParams(urlQuery);
  printParams.set('list', 'disposals');

  return (
    <div className="workspace party-workspace">
      <div className="party-toolbar has-filters asset-toolbar">
        <div className="party-search-form">
          <input className="input party-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by tag, name or reason…" aria-label="Search disposals" autoComplete="off" />
        </div>
        <SelectField
          id="disposal-kind-filter"
          label="What happened"
          className="party-toolbar-filter"
          value={get('kind')}
          onChange={(v) => set({ kind: v })}
          placeholder="Any"
          options={[{ value: '', label: 'Any' }, ...Object.entries(DISPOSAL_WORDS).map(([value, label]) => ({ value, label }))]}
        />
        <div className="party-toolbar-period" title="Disposal date">
          <DateRangePicker compact />
        </div>
        <Link href={`/assets/print?${printParams}`} className="button secondary" target="_blank" rel="noopener">
          <Printer size={15} aria-hidden /> Print
        </Link>
      </div>
      <Card>
        <div className="card-body" style={{ padding: 0 }}>
          {pageRows.length === 0 ? (
            <div className="empty-state" style={{ padding: 28 }}>
              <h3>{rows.length === 0 ? 'No disposals yet' : 'No matches'}</h3>
              <p>{rows.length === 0 ? 'Open an asset in the Asset register and use Sell or write off when it leaves.' : 'Try another search, kind or date range.'}</p>
            </div>
          ) : (
            <div className="table-wrap table-wrap-actions">
              <table className="table asset-table">
                <thead>
                  <tr>
                    <SortHead label="Date" k="date" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Asset" k="tag" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="What happened" k="kind" sort={sort} dir={dir} onSort={onSort} />
                    <SortHead label="Units" k="units" sort={sort} dir={dir} onSort={onSort} num />
                    <SortHead label="Cost" k="cost" sort={sort} dir={dir} onSort={onSort} num />
                    <SortHead label="Depreciation" k="accumulated" sort={sort} dir={dir} onSort={onSort} num />
                    <SortHead label="Proceeds" k="proceeds" sort={sort} dir={dir} onSort={onSort} num />
                    <SortHead label="Gain or loss" k="gain" sort={sort} dir={dir} onSort={onSort} num />
                    <th className="th-actions" style={{ width: 132 }} aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((d) => (
                    <tr key={d.id}>
                      <td>{d.date}</td>
                      <td className="asset-wrap">
                        <strong>{d.tag}</strong> {d.name}
                      </td>
                      <td className="asset-wrap">
                        {DISPOSAL_WORDS[d.kind as keyof typeof DISPOSAL_WORDS] ?? d.kind}
                        {d.reason ? <div className="asset-sub">{d.reason}</div> : null}
                      </td>
                      <td className="num">{d.units}</td>
                      <td className="num">{formatLKR2(d.cost)}</td>
                      <td className="num">{formatLKR2(d.accumulated)}</td>
                      <td className="num">{formatLKR2(d.proceeds)}</td>
                      <td className="num">{formatLKR2(d.gain)}</td>
                      <td className="td-actions">
                        <div className="party-row-actions party-row-actions-inline">
                          <RowMenu id={d.id} openId={openId} setOpenId={setOpenId}>
                            <Link href={`/assets/${d.assetId}`} className="doc-action-item" role="menuitem">
                              Open asset
                            </Link>
                          </RowMenu>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {filtered.length > 0 ? (
            <Pager
              total={filtered.length}
              page={safe}
              setPage={setPage}
              extra={
                <>
                  {' · gain or loss '}
                  <strong>{formatLKR2(gain)}</strong>
                </>
              }
            />
          ) : null}
        </div>
      </Card>
    </div>
  );
}
