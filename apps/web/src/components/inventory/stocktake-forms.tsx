'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import {
  addFoundItem,
  cancelStocktake,
  closeStocktake,
  excludeLine,
  finishCounting,
  handOverForPosting,
  postStocktake,
  requestRecount,
  undoStocktake,
  saveCount,
  startStocktake,
  type StocktakeLineView,
  type StocktakeDetail,
  type StocktakePostingView,
} from '@/app/actions/stocktakes';
import { startStocktakeCampaign } from '@/app/actions/stocktake-schedules';
import { PlacePicker } from '@/components/inventory/stocktake-schedule-forms';
import { pushStatusToast } from '@/components/layout/status-toast';
import { formatLKR2 } from '@/components/module/list-page';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { Pager } from '@/components/ui/paged-table';
import { SearchField, TextField } from '@/components/ui/text-field';
import { DEFAULT_PLACE, lineForScan, lineStatusWord, matchesCountSearch, parseNrvUnit, quarantineName, type BlindLine, type StocktakeSummary } from '@/lib/stocktake';

/** Inventory → Stocktakes forms (docs/STOCKTAKE_DESIGN.md, Release A). Every write runs under withFormPending. */

function useWrite() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (work: () => Promise<{ ok: boolean; error?: string } | void>) => {
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await work();
        if (r && !r.ok) setError(r.error ?? 'Nothing was saved.');
      });
    });
  };
  return { router, pending, error, run };
}

const opId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `op-${Date.now()}-${Math.random().toString(36).slice(2)}`);

const TYPES = [
  { value: 'full', label: 'Full count: everything at the location' },
  { value: 'selected', label: 'Selected products' },
  { value: 'category', label: 'A product category' },
  { value: 'spot', label: 'Spot check: up to 20 products' },
];

export function StartStocktakeForm({
  locations,
  products,
  categories = [],
  today,
  costingMethod,
}: {
  locations: { id: string; name: string; counting: string | null }[];
  products: { id: string; label: string }[];
  categories?: { id: string; label: string }[];
  today: string;
  costingMethod: string;
}) {
  const { router, pending, error, run } = useWrite();
  const [locationIds, setLocationIds] = useState<string[]>([]);
  const [campaignName, setCampaignName] = useState('');
  const locationId = locationIds[0] ?? '';
  const [countType, setCountType] = useState<'full' | 'selected' | 'spot' | 'category'>('full');
  const [categoryId, setCategoryId] = useState('');
  const picksProducts = countType === 'selected' || countType === 'spot';
  const [date, setDate] = useState(today);
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const busyPlace = locations.find((l) => locationIds.includes(l.id) && l.counting) ?? null;
  const busy = busyPlace?.counting ?? null;
  const labelOf = new Map(products.map((p) => [p.id, p.label]));

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      if (locationIds.length > 1) {
        const many = await startStocktakeCampaign({
          name: campaignName,
          locationIds,
          countType,
          productIds: picksProducts ? chosen : [],
          categoryId: countType === 'category' ? categoryId : undefined,
          accountingDate: date,
          note,
        });
        if (many.ok) {
          pushStatusToast({ kind: 'success', message: `${many.reference} started: ${many.sessionIds.length} locations are held until counting finishes.` });
          router.push(`/inventory/stocktakes?campaign=${many.campaignId}`);
        }
        return many;
      }
      const r = await startStocktake({
        locationId,
        countType,
        productIds: picksProducts ? chosen : [],
        categoryId: countType === 'category' ? categoryId : undefined,
        accountingDate: date,
        note,
      });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: 'Counting started. Stock at this location is held until counting finishes.' });
        router.push(`/inventory/stocktakes/${r.id}`);
      }
      return r;
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="Start a stocktake">
      <div className="ux-card-head">
        <h2>What to count</h2>
        <span>Costing: {costingMethod === 'fifo' ? 'FIFO' : costingMethod === 'average' ? 'Weighted average' : costingMethod}</span>
      </div>
      <div className="ux-card-body ux-form-grid stk-grid">
        <PlacePicker
          id="stk-location"
          label="Locations"
          places={locations}
          chosen={locationIds}
          setChosen={setLocationIds}
          help={busy ? undefined : 'Choose two or more to count them together as one campaign.'}
        />
        {busy ? (
          <p className="field-error stk-wide" role="alert">
            {busyPlace?.name} is already being counted ({busy}).
          </p>
        ) : null}
        {locationIds.length > 1 ? (
          <TextField id="stk-campaign" label="Campaign name" value={campaignName} onChange={(e) => setCampaignName(e.target.value)} maxLength={120} placeholder="e.g. Year-end count" />
        ) : null}
        <SelectField id="stk-type" label="Count" value={countType} onChange={(v) => setCountType(v as typeof countType)} options={TYPES} required />
        <DateField id="stk-date" label="Count date" value={date} onChange={setDate} required help="The date the count is for." />
        {countType === 'category' ? (
          <SelectField
            id="stk-category"
            label="Category"
            value={categoryId}
            onChange={setCategoryId}
            options={categories.map((c) => ({ value: c.id, label: c.label }))}
            searchable
            required
            className="stk-wide"
            help="Every stocked product in the category and its sub-categories, as they are when counting starts."
            emptyReason="Add product categories first under Inventory → Categories."
          />
        ) : null}
        {picksProducts ? (
          <div className="stk-wide stk-chosen">
            <SelectField
              id="stk-add-product"
              label="Add a product to count"
              value=""
              onChange={(v) => {
                if (v && !chosen.includes(v)) setChosen([...chosen, v]);
              }}
              options={products.filter((p) => !chosen.includes(p.id)).map((p) => ({ value: p.id, label: p.label }))}
              searchable
              placeholder="Search products…"
              emptyReason="No physical products to count."
            />
            {chosen.length ? (
              <ul className="stk-chips" aria-label="Products to count">
                {chosen.map((id) => (
                  <li key={id}>
                    <span>{labelOf.get(id) ?? id}</span>
                    <button type="button" className="stk-chip-remove" aria-label={`Remove ${labelOf.get(id) ?? 'product'}`} onClick={() => setChosen(chosen.filter((c) => c !== id))}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="field-help">Choose at least one product.</p>
            )}
          </div>
        ) : null}
        <TextField id="stk-note" label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="stk-wide" help="For example the team counting or the aisle." />
      </div>
      {error ? (
        <p className="field-error stk-msg" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Link href="/inventory/stocktakes" className="pdh-quiet">
          Cancel
        </Link>
        <Button type="submit" variant="primary" disabled={pending || !locationId || Boolean(busy) || (picksProducts && chosen.length === 0) || (countType === 'category' && !categoryId)}>
          {locationIds.length > 1 ? `Start counting ${locationIds.length} locations` : 'Start counting'}
        </Button>
      </div>
    </form>
  );
}

const itemName = (l: { productName: string | null; sku: string | null; foundDescription: string | null }) =>
  l.productName || l.foundDescription || l.sku || 'Item';

/** One row of the count sheet: what the counter saw, good and damaged. A second save replaces the first. */
function CountRow({ sessionId, line, expected }: { sessionId: string; line: BlindLine; expected?: string }) {
  const { router, pending, error, run } = useWrite();
  const [good, setGood] = useState(line.counted?.qtyGood ?? '');
  const [damaged, setDamaged] = useState(line.counted?.qtyDamaged && line.counted.qtyDamaged !== '0' ? line.counted.qtyDamaged : '');
  const changed = good !== (line.counted?.qtyGood ?? '') || (damaged || '0') !== (line.counted?.qtyDamaged ?? '0');

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const r = await saveCount({ sessionId, lineId: line.id, qtyGood: good, qtyDamaged: damaged, clientOpId: opId() });
      if (r.ok) router.refresh();
      return r;
    });
  }

  if (line.resolution === 'excluded') {
    return (
      <tr className="stk-row-muted">
        <td>
          <strong>{itemName(line)}</strong>
          {line.sku && line.productName ? <span className="stk-sku">{line.sku}</span> : null}
        </td>
        {expected !== undefined ? <td className="num">{expected}</td> : null}
        <td colSpan={3}>Left out of this count</td>
      </tr>
    );
  }
  return (
    <tr>
      <td>
        <strong>{itemName(line)}</strong>
        {line.sku && line.productName ? <span className="stk-sku">{line.sku}</span> : null}
        {line.source === 'found' ? <Badge tone="info">Found</Badge> : null}
        {error ? (
          <span className="field-error stk-row-error" role="alert">
            {error}
          </span>
        ) : null}
      </td>
      {expected !== undefined ? <td className="num">{expected}</td> : null}
      <td className="num">
        <form id={`stk-count-${line.id}`} onSubmit={save} aria-label={`Count ${itemName(line)}`} />
        <TextField id={`stk-good-${line.id}`} label="Good" form={`stk-count-${line.id}`} className="stk-qty-field" inputMode="decimal" value={good} onChange={(e) => setGood(e.target.value)} placeholder="Count" />
      </td>
      <td className="num">
        <TextField id={`stk-dmg-${line.id}`} label="Damaged" form={`stk-count-${line.id}`} className="stk-qty-field" inputMode="decimal" value={damaged} onChange={(e) => setDamaged(e.target.value)} placeholder="0" />
      </td>
      <td className="stk-save-cell">
        <Button type="submit" variant={line.counted && !changed ? 'secondary' : 'primary'} form={`stk-count-${line.id}`} disabled={pending || !good.trim() || !changed}>
          {line.counted && !changed ? 'Saved' : 'Save'}
        </Button>
      </td>
    </tr>
  );
}

type SheetTab = 'to_count' | 'counted' | 'all';

/**
 * Release C: the count sheet in three tabs (to count, counted, all), searched by name, SKU or barcode, 10 lines a page.
 * A scanner types the code and Enter: the line opens with its Good field ready.
 */
export function CountSheet({ sessionId, lines, expectedById }: { sessionId: string; lines: BlindLine[]; expectedById?: Record<string, string> }) {
  const showExpected = Boolean(expectedById);
  const [tab, setTab] = useState<SheetTab>('to_count');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  useEffect(() => {
    if (!focusId) return;
    const el = document.getElementById(`stk-good-${focusId}`) as HTMLInputElement | null;
    el?.focus();
    el?.select();
    setFocusId(null);
  }, [focusId]);
  if (!lines.length) return <p className="ux-empty">Nothing on the count list yet. Add what you find on the shelf below.</p>;
  const open = lines.filter((l) => l.resolution === 'open');
  const toCount = open.filter((l) => !l.counted);
  const counted = open.filter((l) => l.counted);
  const inTab = tab === 'to_count' ? toCount : tab === 'counted' ? counted : lines;
  const shown = inTab.filter((l) => matchesCountSearch(l, query));
  const pages = Math.max(1, Math.ceil(shown.length / 10));
  const safe = Math.min(page, pages);
  const choose = (t: SheetTab) => {
    setTab(t);
    setPage(1);
  };
  function scan(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement) || e.target.id !== 'stk-sheet-search') return;
    e.preventDefault();
    const hit = lineForScan(lines, query);
    if (!hit) {
      setScanMsg(query.trim() ? `${query.trim()} is not on this count list. Add it under "Found something that is not on the list".` : null);
      return;
    }
    setScanMsg(null);
    setTab('all');
    setPage(1);
    setFocusId(hit.id);
  }
  return (
    <>
      <div className="stk-sheet-tools" onKeyDown={scan}>
        <nav className="ux-tabs" aria-label="Count sheet view">
          {(
            [
              ['to_count', 'To count', toCount.length],
              ['counted', 'Counted', counted.length],
              ['all', 'All', lines.length],
            ] as const
          ).map(([id, label, n]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => choose(id)}>
              {label} <span className="ux-count">{n}</span>
            </button>
          ))}
        </nav>
        <SearchField
          id="stk-sheet-search"
          label="Search or scan"
          value={query}
          onChange={(v) => {
            setQuery(v);
            setPage(1);
            setScanMsg(null);
          }}
          placeholder="Search or scan a barcode"
          className="stk-sheet-search"
        />
      </div>
      {scanMsg ? (
        <p className="field-error stk-msg" role="alert">
          {scanMsg}
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="ux-empty">{query.trim() ? 'No line matches the search.' : tab === 'to_count' ? 'Every line has a count.' : 'Nothing here yet.'}</p>
      ) : (
        <div className="table-wrap">
          <table className="table stk-table stk-count-table">
            <thead>
              <tr>
                <th>Item</th>
                {showExpected ? <th className="num">Expected</th> : null}
                <th className="num">Good</th>
                <th className="num">Damaged</th>
                <th aria-label="Save" />
              </tr>
            </thead>
            <tbody>
              {shown.slice((safe - 1) * 10, safe * 10).map((l) => (
                <CountRow key={`${l.id}-${l.counted?.qtyGood ?? ''}-${l.counted?.qtyDamaged ?? ''}`} sessionId={sessionId} line={l} expected={expectedById?.[l.id]} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager total={shown.length} page={safe} setPage={setPage} />
    </>
  );
}

export function AddFoundItemForm({ sessionId, products }: { sessionId: string; products: { id: string; label: string }[] }) {
  const { router, pending, error, run } = useWrite();
  const [productId, setProductId] = useState('');
  const [description, setDescription] = useState('');
  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const r = await addFoundItem({ sessionId, productId: productId || undefined, description: productId ? undefined : description });
      if (r.ok) {
        setProductId('');
        setDescription('');
        router.refresh();
      }
      return r;
    });
  }
  return (
    <details className="ux-disclosure">
      <summary>Found something that is not on the list</summary>
      <form className="ux-form-grid stk-grid" onSubmit={save} aria-label="Add a found item">
        <SelectField id="stk-found-product" label="Product" value={productId} onChange={setProductId} options={products.map((p) => ({ value: p.id, label: p.label }))} searchable placeholder="Search products…" />
        <TextField id="stk-found-desc" label="Or describe it" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} disabled={Boolean(productId)} help="When it is not a product in BookOne." />
        <div className="stk-inline-action">
          <Button type="submit" variant="secondary" disabled={pending || (!productId && !description.trim())}>
            Add to the list
          </Button>
        </div>
        {error ? (
          <p className="field-error stk-wide" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </details>
  );
}

export function FinishCountingButton({ sessionId, version, toCount }: { sessionId: string; version: number; toCount: number }) {
  const { router, pending, error, run } = useWrite();
  function go() {
    run(async () => {
      const ok = await askConfirm({
        title: 'Finish counting?',
        message: toCount
          ? `${toCount} line${toCount === 1 ? ' is' : 's are'} still to count. Stock at this location moves again once counting finishes; you can recount lines from review.`
          : 'Stock at this location moves again, and the counts go to review.',
        confirmLabel: 'Finish counting',
      });
      if (!ok) return;
      const r = await finishCounting({ sessionId, expectedVersion: version });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: 'Counting finished. The location is open again.' });
        router.refresh();
      }
      return r;
    });
  }
  return (
    <div className="stk-actions">
      <Button type="button" variant="primary" onClick={go} disabled={pending}>
        Finish counting
      </Button>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}


const signed = (n: string | null) => (n == null ? '' : n.startsWith('-') ? n : n === '0' ? '0' : `+${n}`);

/** Review: every line with expected, counted and the difference. Recount, leave out, close, hand over. */
export function ReviewTable({
  sessionId,
  version,
  lines,
  summary,
  editable,
  leaveOut = editable,
}: {
  sessionId: string;
  version: number;
  lines: StocktakeLineView[];
  summary: StocktakeSummary;
  editable: boolean;
  /** Awaiting posting: lines can still be left out (for example a found item that is not a product), nothing else. */
  leaveOut?: boolean;
}) {
  const { router, pending, error, run } = useWrite();
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id]);

  function recount() {
    run(async () => {
      const ok = await askConfirm({
        title: `Count ${picked.length} line${picked.length === 1 ? '' : 's'} again?`,
        message: 'The location is held again until counting finishes. Each line gets a new expected quantity, read now; earlier counts stay on record.',
        confirmLabel: 'Recount',
      });
      if (!ok) return;
      const r = await requestRecount({ sessionId, expectedVersion: version, lineIds: picked });
      if (r.ok) {
        setPicked([]);
        router.refresh();
      }
      return r;
    });
  }
  function exclude(line: StocktakeLineView) {
    run(async () => {
      const reason = await askText({
        title: `Leave ${itemName(line)} out of this count?`,
        label: 'Why',
        placeholder: 'For example: belongs to a customer',
        confirmLabel: 'Leave out',
      });
      if (!reason?.trim()) return;
      const r = await excludeLine({ sessionId, lineId: line.id, reason });
      if (r.ok) router.refresh();
      return r;
    });
  }

  return (
    <>
      <div className="table-wrap">
        <table className="table stk-table">
          <thead>
            <tr>
              {editable ? <th aria-label="Choose" /> : null}
              <th>Item</th>
              <th className="num">Expected</th>
              <th className="num">Good</th>
              <th className="num">Damaged</th>
              <th className="num">Difference</th>
              <th className="num">Est. value</th>
              <th>Status</th>
              {leaveOut ? <th aria-label="Actions" /> : null}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const st = lineStatusWord(l.outcome);
              return (
                <tr key={l.id} className={l.outcome.status === 'excluded' ? 'stk-row-muted' : undefined}>
                  {editable ? (
                    <td className="stk-pick">
                      {l.resolution === 'open' ? (
                        <input type="checkbox" aria-label={`Choose ${itemName(l)}`} checked={picked.includes(l.id)} onChange={() => toggle(l.id)} />
                      ) : null}
                    </td>
                  ) : null}
                  <td>
                    <strong>{itemName(l)}</strong>
                    {l.sku && l.productName ? <span className="stk-sku">{l.sku}</span> : null}
                    {l.source === 'found' ? <Badge tone="info">Found</Badge> : null}
                    {l.currentBaseline > 1 ? <span className="stk-sku">Recount {l.currentBaseline - 1}</span> : null}
                    {l.excludeReason ? <span className="stk-sku">{l.excludeReason}</span> : null}
                  </td>
                  <td className="num">{l.outcome.expected}</td>
                  <td className="num">{l.outcome.saleable ?? '—'}</td>
                  <td className="num">{l.outcome.damaged ?? '—'}</td>
                  <td className={`num ${l.outcome.difference?.startsWith('-') ? 'stk-short' : ''}`}>{signed(l.outcome.difference) || '—'}</td>
                  <td className="num">{l.outcome.differenceValue && l.outcome.differenceValue !== '0.00' ? formatLKR2(Number(l.outcome.differenceValue)) : '—'}</td>
                  <td>
                    <Badge tone={st.tone}>{l.outcome.zeroCount && l.outcome.status === 'difference' ? 'Counted zero' : st.word}</Badge>
                  </td>
                  {leaveOut ? (
                    <td className="stk-row-actions">
                      {l.resolution === 'open' ? (
                        <button type="button" className="pdh-quiet stk-link-button" onClick={() => exclude(l)} disabled={pending}>
                          Leave out
                        </button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error ? (
        <p className="field-error stk-msg" role="alert">
          {error}
        </p>
      ) : null}
      {editable ? (
        <div className="ux-card-foot stk-review-foot">
          <Button type="button" variant="secondary" onClick={recount} disabled={pending || picked.length === 0}>
            Recount chosen lines{picked.length ? ` (${picked.length})` : ''}
          </Button>
          <ReviewDecision sessionId={sessionId} version={version} summary={summary} />
        </div>
      ) : null}
    </>
  );
}

function ReviewDecision({ sessionId, version, summary }: { sessionId: string; version: number; summary: StocktakeSummary }) {
  const { router, pending, error, run } = useWrite();
  const noDifference = summary.differences === 0;
  function decide() {
    run(async () => {
      const ok = await askConfirm(
        noDifference
          ? { title: 'Close the stocktake?', message: 'Every counted line matches. The count is recorded and nothing changes in stock or the books.', confirmLabel: 'Close stocktake' }
          : {
              title: 'Hand over the differences?',
              message: `${summary.differences} line${summary.differences === 1 ? '' : 's'} differ (estimated ${formatLKR2(Number(summary.differenceValue))}). They wait for an Owner or Admin to post them. Stock and the books do not change now.`,
              confirmLabel: 'Hand over',
            },
      );
      if (!ok) return;
      const r = noDifference ? await closeStocktake({ sessionId, expectedVersion: version }) : await handOverForPosting({ sessionId, expectedVersion: version });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: noDifference ? 'Stocktake closed.' : 'Differences handed over for posting.' });
        router.refresh();
      }
      return r;
    });
  }
  return (
    <div className="stk-actions">
      <Button type="button" variant="primary" onClick={decide} disabled={pending || summary.toCount > 0}>
        {noDifference ? 'Close stocktake' : 'Hand over differences'}
      </Button>
      {summary.toCount > 0 ? <p className="field-help">Recount or leave out the {summary.toCount} line{summary.toCount === 1 ? '' : 's'} not counted first.</p> : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function CancelStocktakeForm({ sessionId, version }: { sessionId: string; version: number }) {
  const { router, pending, error, run } = useWrite();
  const [reason, setReason] = useState('');
  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const ok = await askConfirm({
        title: 'Cancel this stocktake?',
        message: 'Its counts stay on record and stock at the location moves again. Nothing changes in stock or the books.',
        confirmLabel: 'Cancel stocktake',
        tone: 'danger',
      });
      if (!ok) return;
      const r = await cancelStocktake({ sessionId, expectedVersion: version, reason });
      if (r.ok) router.refresh();
      return r;
    });
  }
  return (
    <details className="ux-disclosure">
      <summary>Cancel this stocktake</summary>
      <form className="ux-form-grid stk-grid" onSubmit={save} aria-label="Cancel stocktake">
        <TextField id="stk-cancel-reason" label="Why" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} required help='For example "Counted the wrong location".' />
        <div className="stk-inline-action">
          <Button type="submit" variant="secondary" disabled={pending || !reason.trim()}>
            Cancel stocktake
          </Button>
        </div>
        {error ? (
          <p className="field-error stk-wide" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </details>
  );
}

const PURPOSE_WORDS: Record<string, string> = {
  difference: 'Difference at the location',
  damaged_move: 'Damaged stock moved to quarantine',
  write_down: 'Write-down to value',
  undo_difference: 'Undo: difference at the location',
  undo_damaged_move: 'Undo: damaged stock moved back',
  undo_write_down: 'Undo: write-down reversed',
};

/**
 * Release B: approve and post (docs/STOCKTAKE_DESIGN.md 11.2). Shortage and surplus accounts, a value per unit for damaged
 * stock (FIFO), then one confirmed posting under withFormPending.
 */
export function PostStocktakePanel({
  sessionId,
  version,
  placeName,
  posting,
  expenseAccounts,
  incomeAccounts,
}: {
  sessionId: string;
  version: number;
  placeName: string;
  posting: StocktakePostingView;
  expenseAccounts: { code: string; name: string }[];
  incomeAccounts: { code: string; name: string }[];
}) {
  const { router, pending, error, run } = useWrite();
  const pick = (list: { code: string }[]) => (list.some((a) => a.code === '6800') ? '6800' : (list[0]?.code ?? ''));
  const [shortage, setShortage] = useState(pick(expenseAccounts));
  const [surplus, setSurplus] = useState(pick(expenseAccounts));
  const [writeDown, setWriteDown] = useState(pick(expenseAccounts));
  const [values, setValues] = useState<Record<string, string>>({});
  const fifo = posting.currentCostingMethod === 'fifo';
  const shortages = posting.plan.filter((p) => p.difference.startsWith('-'));
  const surpluses = posting.plan.filter((p) => p.difference !== '0' && !p.difference.startsWith('-'));
  const damaged = posting.plan.filter((p) => p.damaged !== '0');
  const typed = Object.entries(values).filter(([, v]) => v.trim());
  const badValue = typed.some(([, v]) => parseNrvUnit(v) == null);
  const ownCountRefused = posting.countedByMe && !posting.isOwner;
  const blocked = posting.blockers.length > 0 || ownCountRefused || !posting.canApprove;
  const accountOptions = (list: { code: string; name: string }[]) => list.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }));

  function post() {
    run(async () => {
      const parts = [
        shortages.length ? `${shortages.length} shortage${shortages.length === 1 ? '' : 's'} written off at cost` : '',
        surpluses.length ? `${surpluses.length} surplus${surpluses.length === 1 ? '' : 'es'} added` : '',
        damaged.length ? `damaged stock moved to ${quarantineName(placeName === DEFAULT_PLACE ? null : placeName)}` : '',
        typed.length ? `${typed.length} line${typed.length === 1 ? '' : 's'} written down to the value you entered` : '',
      ].filter(Boolean);
      const ok = await askConfirm({
        title: 'Post this stocktake?',
        message: `${parts.join('; ')}. Stock and the books change on the count date. A posted stocktake cannot be edited.${
          posting.countedByMe ? ' You counted this stocktake: the history records that the owner approved their own count.' : ''
        }`,
        confirmLabel: 'Post stocktake',
      });
      if (!ok) return;
      const r = await postStocktake({
        sessionId,
        expectedVersion: version,
        accounts: { shortage, surplus, writeDown },
        writeDowns: typed.map(([lineId, nrvUnit]) => ({ lineId, nrvUnit })),
        operationKey: opId(),
      });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: 'Stocktake posted. Stock and the books now match the count.' });
        router.refresh();
      }
      return r;
    });
  }

  return (
    <section className="ux-card" aria-label="Post the stocktake">
      <div className="ux-card-head">
        <h2>Post the stocktake</h2>
        <span>{posting.canApprove ? 'Owner or Admin approval' : 'Waiting for an Owner or Admin'}</span>
      </div>
      <div className="stk-post-body">
        {posting.blockers.length ? (
          <ul className="stk-blockers" role="alert">
            {posting.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        ) : null}
        {ownCountRefused ? (
          <p className="field-error" role="alert">
            You counted this stocktake, so someone else with approval must post it.
          </p>
        ) : null}
        <div className="stk-grid">
          {shortages.length ? (
            <SelectField id="stk-acct-shortage" label="Shortage account" value={shortage} onChange={setShortage} options={accountOptions(expenseAccounts)} required help="Missing goods leave stock at their cost." />
          ) : null}
          {surpluses.length ? (
            <SelectField
              id="stk-acct-surplus"
              label="Surplus account"
              value={surplus}
              onChange={setSurplus}
              options={accountOptions([...expenseAccounts, ...incomeAccounts])}
              required
              help="Extra goods enter stock at the estimated cost."
            />
          ) : null}
          {damaged.length && fifo ? (
            <SelectField id="stk-acct-writedown" label="Write-down account" value={writeDown} onChange={setWriteDown} options={accountOptions(expenseAccounts)} required help="Used only where you enter a value below cost." />
          ) : null}
        </div>
        <div className="table-wrap">
          <table className="table stk-table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">Difference</th>
                <th className="num">Damaged</th>
                <th className="num">Est. cost a unit</th>
                {fifo && damaged.length ? <th className="num">Value a unit</th> : null}
              </tr>
            </thead>
            <tbody>
              {posting.plan.map((p) => (
                <tr key={p.lineId}>
                  <td>
                    <strong>{p.product}</strong>
                  </td>
                  <td className={`num ${p.difference.startsWith('-') ? 'stk-short' : ''}`}>{signed(p.difference)}</td>
                  <td className="num">{p.damaged === '0' ? '—' : p.damaged}</td>
                  <td className="num">{formatLKR2(Number(p.unitCostEstimate))}</td>
                  {fifo && damaged.length ? (
                    <td className="num">
                      {p.damaged !== '0' ? (
                        <TextField
                          id={`stk-nrv-${p.lineId}`}
                          label={`Value a unit for ${p.product}`}
                          className="stk-qty-field"
                          inputMode="decimal"
                          value={values[p.lineId] ?? ''}
                          onChange={(e) => setValues((v) => ({ ...v, [p.lineId]: e.target.value }))}
                          placeholder="At cost"
                        />
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {damaged.length ? (
          <p className="field-help">
            {fifo
              ? 'Damaged stock stays yours and moves to its quarantine place, not offered for sale. Leave the value empty to keep it at cost, or enter what it will sell for (net realisable value) to write it down.'
              : posting.currentCostingMethod === 'average'
                ? 'Damaged stock stays yours and moves to its quarantine place at cost. With average costing there is no write-down here; ask the accountant for a journal if it is worth less.'
                : 'Damaged stock stays yours and moves to its quarantine place at cost.'}
          </p>
        ) : null}
      </div>
      {error ? (
        <p className="field-error stk-msg" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot stk-review-foot">
        <span className="field-help">Uses the actual lot cost at posting; the estimate above may differ slightly.</span>
        <Button type="button" variant="primary" onClick={post} disabled={pending || blocked || badValue}>
          Post stocktake
        </Button>
      </div>
    </section>
  );
}

/** A posted stocktake: the documents it wrote and any write-downs. */
export function PostedDocuments({ posting }: { posting: StocktakePostingView }) {
  return (
    <section className="ux-card" aria-label="Posted documents">
      <div className="ux-card-head">
        <h2>Posted</h2>
        <span>{posting.postedAt ? posting.postedAt.slice(0, 16) : ''}</span>
      </div>
      <ul className="stk-events">
        {posting.documents.map((d) => (
          <li key={d.number}>
            <span className="stk-nowrap">{d.number}</span>
            <span>{PURPOSE_WORDS[d.purpose] ?? d.purpose}</span>
          </li>
        ))}
        {posting.writeDowns.map((w) => (
          <li key={w.product}>
            <span className="stk-nowrap">{formatLKR2(Number(w.amount))}</span>
            <span>
              {w.product}: {Number(w.qty)} written down from {formatLKR2(Number(w.cost))} to {formatLKR2(Number(w.value))}
            </span>
          </li>
        ))}
      </ul>
      <div className="ux-card-foot">
        <Link href="/inventory/ledger" className="pdh-quiet">
          Open the stock ledger
        </Link>
        <Link href="/journal" className="pdh-quiet">
          Open the journal
        </Link>
      </div>
    </section>
  );
}

/**
 * Release C: undo a posted stocktake (docs/STOCKTAKE_DESIGN.md section 12). Approvers only, with a reason, once.
 * Refused when the counted goods have moved since posting; then a new stocktake or an adjustment corrects stock.
 */
export function UndoStocktakeForm({ sessionId, version, reference }: { sessionId: string; version: number; reference: string }) {
  const { router, pending, error, run } = useWrite();
  const [reason, setReason] = useState('');
  const [key] = useState(opId);
  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const ok = await askConfirm({
        title: `Undo ${reference}?`,
        message:
          'Stock, its cost and the journal go back to how they were before posting, with new reversing documents dated today. The posted documents stay on record. This can be done once.',
        confirmLabel: 'Undo stocktake',
        tone: 'danger',
      });
      if (!ok) return;
      const r = await undoStocktake({ sessionId, expectedVersion: version, reason, operationKey: key });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: `${reference} was undone.` });
        router.refresh();
      }
      return r;
    });
  }
  return (
    <details className="ux-disclosure">
      <summary>Undo this stocktake</summary>
      <form className="ux-form-grid stk-grid" onSubmit={save} aria-label="Undo stocktake">
        <TextField
          id="stk-undo-reason"
          label="Why"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          required
          help='For example "Counted the wrong shelf". Works only while the counted goods have not moved since posting.'
        />
        <div className="stk-inline-action">
          <Button type="submit" variant="secondary" disabled={pending || reason.trim().length < 3}>
            Undo stocktake
          </Button>
        </div>
        {error ? (
          <p className="field-error stk-wide" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </details>
  );
}

/** Release C: every count saved on this stocktake, newest first, 10 a page. The count in use for each line is marked. */
export function CountAttempts({ log }: { log: StocktakeDetail['attemptLog'] }) {
  const [page, setPage] = useState(1);
  if (!log.length) return <p className="ux-empty">No count has been saved yet.</p>;
  const pages = Math.max(1, Math.ceil(log.length / 10));
  const safe = Math.min(page, pages);
  return (
    <>
      <div className="table-wrap">
        <table className="table stk-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>Round</th>
              <th className="num">Good</th>
              <th className="num">Damaged</th>
              <th>Counted by</th>
              <th>Saved</th>
              <th>Used</th>
            </tr>
          </thead>
          <tbody>
            {log.slice((safe - 1) * 10, safe * 10).map((a, i) => (
              <tr key={`${a.lineId}-${a.at}-${i}`} className={a.accepted ? undefined : 'stk-row-muted'}>
                <td>
                  <strong>{a.item}</strong>
                </td>
                <td className="stk-nowrap">{a.recount ? `Recount ${a.recount}` : 'First count'}</td>
                <td className="num">{Number(a.good)}</td>
                <td className="num">{Number(a.damaged)}</td>
                <td>{a.countedBy ?? '—'}</td>
                <td className="stk-nowrap">{a.at.slice(0, 16)}</td>
                <td>{a.accepted ? <Badge tone="success">In use</Badge> : <span className="stk-sku">Replaced</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager total={log.length} page={safe} setPage={setPage} />
    </>
  );
}

/** Release C: the stocktake's record in two tabs: what happened (events) and every count saved. */
export function StocktakeRecord({ events, attempts }: { events: ReactNode; attempts: StocktakeDetail['attemptLog'] }) {
  const [tab, setTab] = useState<'history' | 'attempts'>('history');
  return (
    <section className="ux-card" aria-label="Record">
      <nav className="ux-tabs stk-record-tabs" aria-label="Record view">
        <button type="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>
          History
        </button>
        <button type="button" aria-pressed={tab === 'attempts'} onClick={() => setTab('attempts')}>
          Count attempts <span className="ux-count">{attempts.length}</span>
        </button>
      </nav>
      {tab === 'history' ? events : <CountAttempts log={attempts} />}
    </section>
  );
}

