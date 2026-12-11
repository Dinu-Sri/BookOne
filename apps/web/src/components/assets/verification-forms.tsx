'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { Camera, FileText, ScanLine } from 'lucide-react';
import {
  addVerificationPhotos,
  backToCounting,
  cancelVerificationRound,
  closeVerificationRound,
  decideVerificationItem,
  handOverRound,
  markRestNotFound,
  previewVerificationScope,
  recordVerificationResult,
  recordVerificationScan,
  startVerificationRound,
  type VerificationItemView,
  type VerificationRoundView,
} from '@/app/actions/asset-verification';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { Pager } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import { SearchField, TextField } from '@/components/ui/text-field';
import {
  DECISION_LABEL,
  RESULT_LABEL,
  RESULTS,
  STATUS_LABEL,
  MAX_ROUND_PHOTOS,
  decisionsFor,
  isDifference,
  type RoundStatus,
  type VerificationResult,
} from '@/lib/asset-verification';

/** Fixed assets → Asset verification (docs/ASSETS_MODULE_DESIGN.md section 13). Every write runs under withFormPending. */

const PAGE_SIZE = 10;
const opId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `op-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const ROUND_TONE: Record<RoundStatus, 'info' | 'warning' | 'success' | 'neutral'> = {
  counting: 'info',
  review: 'warning',
  closed: 'success',
  cancelled: 'neutral',
};
const RESULT_TONE: Record<VerificationResult, 'success' | 'info' | 'warning' | 'danger'> = {
  found: 'success',
  elsewhere: 'info',
  damaged: 'warning',
  not_found: 'danger',
};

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
  return { router, pending, error, setError, run };
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p className="field-error avr-msg" role="alert">
      {error}
    </p>
  ) : null;
}

/** Add-one-at-a-time picker shown as chips (locations, categories, counters). Nothing chosen means all. */
function ChipPicker({
  id,
  label,
  options,
  chosen,
  setChosen,
  placeholder,
  help,
  emptyReason,
}: {
  id: string;
  label: string;
  options: { value: string; label: string }[];
  chosen: string[];
  setChosen: (ids: string[]) => void;
  placeholder: string;
  help?: string;
  emptyReason?: string;
}) {
  const nameOf = new Map(options.map((o) => [o.value, o.label]));
  return (
    <div className="stk-chosen">
      <SelectField
        id={id}
        label={label}
        value=""
        onChange={(v) => {
          if (v && !chosen.includes(v)) setChosen([...chosen, v]);
        }}
        options={options.filter((o) => !chosen.includes(o.value))}
        searchable
        placeholder={placeholder}
        help={help}
        emptyReason={options.length ? 'Every one is chosen.' : emptyReason}
      />
      {chosen.length ? (
        <ul className="stk-chips" aria-label={label}>
          {chosen.map((c) => (
            <li key={c}>
              <span>{nameOf.get(c) ?? c}</span>
              <button type="button" className="stk-chip-remove" aria-label={`Remove ${nameOf.get(c) ?? 'item'}`} onClick={() => setChosen(chosen.filter((x) => x !== c))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// ── Start a round ──

export function StartRoundForm({
  brands,
  locations,
  categories,
  people,
  today,
}: {
  brands: { id: string; name: string }[];
  locations: { id: string; name: string; brand: string | null }[];
  categories: { id: string; name: string }[];
  people: { id: string; name: string }[];
  today: string;
}) {
  const { router, pending, error, run } = useWrite();
  const [name, setName] = useState(`Asset count ${today.slice(0, 7)}`);
  const [brandId, setBrandId] = useState('');
  const [locationIds, setLocationIds] = useState<string[]>([]);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [counterIds, setCounterIds] = useState<string[]>([]);
  const [deadline, setDeadline] = useState('');
  const [note, setNote] = useState('');
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    void previewVerificationScope({ brandId: brandId || null, locationIds, categoryIds }).then((r) => {
      if (live) setCount(r.ok ? r.assets : null);
    });
    return () => {
      live = false;
    };
  }, [brandId, locationIds, categoryIds]);

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const r = await startVerificationRound({ name, brandId: brandId || null, locationIds, categoryIds, counterIds, deadline: deadline || null, note, operationKey: opId() });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: `${r.number} started: ${r.assets} assets to count.` });
        router.push(`/assets/verification/${r.id}`);
      }
      return r;
    });
  }

  const brandLocations = brandId ? locations.filter((l) => l.brand === brands.find((b) => b.id === brandId)?.name) : locations;
  return (
    <form className="ux-card" onSubmit={save} aria-label="Start a verification round">
      <div className="ux-card-head">
        <h2>What to count</h2>
        <span aria-live="polite">{count === null ? '' : count === 1 ? '1 asset in use' : `${count} assets in use`}</span>
      </div>
      <div className="ux-card-body ux-form-grid stk-grid">
        <TextField id="avr-name" label="Round name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
        <SelectField
          id="avr-brand"
          label="Brand"
          value={brandId}
          onChange={setBrandId}
          options={[{ value: '', label: 'Every brand' }, ...brands.map((b) => ({ value: b.id, label: b.name }))]}
          placeholder="Every brand"
        />
        <DateField id="avr-deadline" label="Deadline" value={deadline} onChange={setDeadline} min={today} allowBlank help="Optional. Shown as late on the dashboard after this day." />
        <div className="stk-wide">
          <ChipPicker
            id="avr-locations"
            label="Locations"
            options={brandLocations.map((l) => ({ value: l.id, label: l.brand ? `${l.name} (${l.brand})` : l.name }))}
            chosen={locationIds}
            setChosen={setLocationIds}
            placeholder="Every location…"
            help="Leave empty to count every location."
            emptyReason="Add a location first under Company → Locations."
          />
        </div>
        <div className="stk-wide">
          <ChipPicker
            id="avr-categories"
            label="Categories"
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
            chosen={categoryIds}
            setChosen={setCategoryIds}
            placeholder="Every category…"
            help="Leave empty to count every category."
            emptyReason="Add asset categories first."
          />
        </div>
        <div className="stk-wide">
          <ChipPicker
            id="avr-counters"
            label="Counters"
            options={people.map((p) => ({ value: p.id, label: p.name }))}
            chosen={counterIds}
            setChosen={setCounterIds}
            placeholder="Anyone who may count…"
            help="Leave empty to let anyone with count access count. A counter does not approve the round."
          />
        </div>
        <TextField id="avr-note" label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="stk-wide" />
      </div>
      <ErrorLine error={error} />
      <div className="ux-card-foot">
        <Link href="/assets/verification" className="pdh-quiet">
          Cancel
        </Link>
        <Button type="submit" variant="primary" disabled={pending || !name.trim() || count === 0}>
          Start counting
        </Button>
      </div>
    </form>
  );
}

// ── The round ──

function ResultBadge({ item }: { item: VerificationItemView }) {
  if (!item.assetId) return <Badge tone="warning">Not in this round</Badge>;
  if (!item.result) return <Badge tone="neutral">Not counted</Badge>;
  return <Badge tone={RESULT_TONE[item.result]}>{RESULT_LABEL[item.result]}</Badge>;
}

function Photos({ item }: { item: VerificationItemView }) {
  if (!item.photos.length) return null;
  return (
    <span className="avr-photos">
      {item.photos.map((p, i) => (
        <a key={p.id} href={p.url} target="_blank" rel="noopener" aria-label={`Photo ${i + 1} of ${item.tag}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.url} alt="" loading="lazy" />
        </a>
      ))}
    </span>
  );
}

function PhotoButton({ item }: { item: VerificationItemView }) {
  const { router, pending, error, run } = useWrite();
  const input = useRef<HTMLInputElement>(null);
  const full = item.photos.length >= MAX_ROUND_PHOTOS;
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (!files.length) return;
          run(async () => {
            const form = new FormData();
            form.set('itemId', item.id);
            for (const f of files) form.append('files', f);
            const r = await addVerificationPhotos(form);
            if (r.ok) router.refresh();
            return r;
          });
        }}
      />
      <Button type="button" variant="ghost" className="avr-photo-btn" disabled={pending || full} title={full ? `At most ${MAX_ROUND_PHOTOS} photos` : 'Take a photo'} onClick={() => input.current?.click()}>
        <Camera size={15} aria-hidden /> {item.photos.length ? `${item.photos.length}` : 'Photo'}
      </Button>
      {error ? (
        <span className="field-error" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

/** One asset on the count list: what the counter found, where, and a note. */
function CountRow({ view, item, canCount }: { view: VerificationRoundView; item: VerificationItemView; canCount: boolean }) {
  const { router, pending, error, run } = useWrite();
  const [result, setResult] = useState<string>(item.result ?? '');
  const [locationId, setLocationId] = useState(item.foundLocationId ?? '');
  const [areaId, setAreaId] = useState(item.foundAreaId ?? '');
  const [note, setNote] = useState(item.note ?? '');
  const changed = result !== (item.result ?? '') || locationId !== (item.foundLocationId ?? '') || areaId !== (item.foundAreaId ?? '') || note !== (item.note ?? '');
  const areas = view.places.areas.filter((a) => a.locationId === locationId);

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const r = await recordVerificationResult({
        itemId: item.id,
        result: (result || null) as VerificationResult | null,
        foundLocationId: result === 'elsewhere' ? locationId || null : null,
        foundAreaId: result === 'elsewhere' ? areaId || null : null,
        note,
      });
      if (r.ok) router.refresh();
      return r;
    });
  }

  if (!item.assetId) {
    return (
      <tr className="avr-row-unknown">
        <td>
          <strong>{item.tag}</strong>
          <span className="asset-sub">Scanned, not on the list: the reviewer notes it.</span>
        </td>
        <td data-label="Expected at">—</td>
        <td colSpan={3} data-label="Result">
          <ResultBadge item={item} />
        </td>
      </tr>
    );
  }
  if (!canCount) {
    return (
      <tr>
        <td>
          <strong>{item.tag}</strong> {item.name}
        </td>
        <td className="asset-wrap" data-label="Expected at">{item.expected}</td>
        <td data-label="Result">
          <ResultBadge item={item} />
          {item.found ? <span className="asset-sub">{item.found}</span> : null}
        </td>
        <td className="asset-wrap" data-label="Note">{item.note}</td>
        <td>
          <Photos item={item} />
        </td>
      </tr>
    );
  }
  const formId = `avr-count-${item.id}`;
  return (
    <tr>
      <td className="asset-wrap">
        <form id={formId} onSubmit={save} aria-label={`Count ${item.tag}`} />
        <strong>{item.tag}</strong> {item.name}
        {item.custodian ? <span className="asset-sub">With {item.custodian}</span> : null}
        {error ? (
          <span className="field-error avr-row-error" role="alert">
            {error}
          </span>
        ) : null}
      </td>
      <td className="asset-wrap" data-label="Expected at">{item.expected}</td>
      <td className="avr-result-cell" data-label="Result">
        <SelectField
          id={`avr-result-${item.id}`}
          label="Result"
          value={result}
          onChange={setResult}
          options={[{ value: '', label: 'Not counted' }, ...RESULTS.map((r) => ({ value: r, label: RESULT_LABEL[r] }))]}
          placeholder="Not counted"
        />
        {result === 'elsewhere' ? (
          <div className="avr-found">
            <SelectField
              id={`avr-loc-${item.id}`}
              label="Found at"
              value={locationId}
              onChange={(v) => {
                setLocationId(v);
                setAreaId('');
              }}
              options={view.places.locations.map((l) => ({ value: l.id, label: l.brand ? `${l.name} (${l.brand})` : l.name }))}
              searchable
              required
              placeholder="Where was it found?"
            />
            {areas.length ? (
              <SelectField
                id={`avr-area-${item.id}`}
                label="Area"
                value={areaId}
                onChange={setAreaId}
                options={[{ value: '', label: 'No area' }, ...areas.map((a) => ({ value: a.id, label: a.name }))]}
                placeholder="No area"
              />
            ) : null}
          </div>
        ) : null}
      </td>
      <td data-label="Note">
        <TextField id={`avr-note-${item.id}`} label="Note" form={formId} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Optional" />
      </td>
      <td className="avr-save-cell">
        <PhotoButton item={item} />
        <Button type="submit" form={formId} variant={changed ? 'primary' : 'secondary'} disabled={pending || !changed || (result === 'elsewhere' && !locationId)}>
          {changed || !item.result ? 'Save' : 'Saved'}
        </Button>
        <Photos item={item} />
      </td>
    </tr>
  );
}

type CountFilter = 'to_count' | 'counted' | 'all';

function CountPanel({ view }: { view: VerificationRoundView }) {
  const { router, pending, error, run } = useWrite();
  const counting = view.status === 'counting';
  const canCount = counting && view.access.mayCount;
  const [filter, setFilter] = useState<CountFilter>(counting ? 'to_count' : 'all');
  const [query, setQuery] = useState('');
  const [scan, setScan] = useState('');
  const [page, setPage] = useState(1);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return view.items.filter((i) => {
      if (filter === 'to_count' && (i.result || !i.assetId)) return false;
      if (filter === 'counted' && !i.result && i.assetId) return false;
      return !q || `${i.tag} ${i.name} ${i.expected ?? ''}`.toLowerCase().includes(q);
    });
  }, [view.items, filter, query]);
  useEffect(() => setPage(1), [filter, query]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const safe = Math.min(page, pages);

  function onScan(e: React.FormEvent) {
    e.preventDefault();
    const text = scan.trim();
    if (!text) return;
    run(async () => {
      const r = await recordVerificationScan({ roundId: view.id, text });
      if (r.ok) {
        setScan('');
        pushStatusToast({
          kind: r.unknown ? 'info' : 'success',
          message: r.unknown
            ? r.notInRound
              ? `${r.tag} is not on this round's list; kept for the reviewer.`
              : `${text} is not in the register; kept for the reviewer.`
            : r.already
              ? `${r.tag} ${r.name} was already counted.`
              : `${r.tag} ${r.name}: found.`,
        });
        router.refresh();
      }
      return r;
    });
  }

  const toCount = view.items.filter((i) => i.assetId && !i.result).length;
  async function restNotFound() {
    const ok = await askConfirm({
      title: `Mark ${toCount} ${toCount === 1 ? 'asset' : 'assets'} not found?`,
      message: 'Every asset not counted yet is marked not found. The reviewer then decides to write off or keep looking.',
      confirmLabel: 'Mark not found',
      tone: 'warning',
    });
    if (!ok) return;
    run(async () => {
      const r = await markRestNotFound({ roundId: view.id });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: `${r.marked} marked not found.` });
        router.refresh();
      }
      return r;
    });
  }
  return (
    <div className="ux-main">
      {canCount ? (
        <form className="ux-card avr-scan" onSubmit={onScan} aria-label="Scan an asset label">
          <div className="ux-card-body avr-scan-body">
            <TextField
              id="avr-scan"
              label="Scan or type a tag"
              value={scan}
              onChange={(e) => setScan(e.target.value)}
              placeholder="Point the scanner at the label, or type the tag"
              autoComplete="off"
              help="A scanned asset on the list is marked found. Anything else is kept for the reviewer."
            />
            <Button type="submit" variant="secondary" disabled={pending || !scan.trim()}>
              <ScanLine size={15} aria-hidden /> Found
            </Button>
          </div>
          <ErrorLine error={error} />
        </form>
      ) : null}
      <section className="ux-card" aria-label="Assets to count">
        <div className="party-toolbar avr-toolbar">
          <div className="avr-filter" role="group" aria-label="Show">
            {(
              [
                ['to_count', `To count (${toCount})`],
                ['counted', 'Counted'],
                ['all', 'All'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" className={`avr-pill${filter === k ? ' is-active' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {label}
              </button>
            ))}
          </div>
          <div className="avr-toolbar-side">
            <SearchField id="avr-search" label="Search assets" value={query} onChange={setQuery} placeholder="Search by tag, name or place…" />
            {canCount && toCount > 0 ? (
              <Button type="button" variant="secondary" disabled={pending} onClick={restNotFound}>
                Mark the rest not found
              </Button>
            ) : null}
          </div>
        </div>
        {shown.length === 0 ? (
          <p className="ux-empty">{filter === 'to_count' ? 'Every asset is counted.' : 'No assets match.'}</p>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table asset-table avr-table">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th>Expected at</th>
                    <th>Result</th>
                    <th>Note</th>
                    <th aria-label="Photos and save" />
                  </tr>
                </thead>
                <tbody>
                  {shown.slice((safe - 1) * PAGE_SIZE, safe * PAGE_SIZE).map((i) => (
                    <CountRow key={`${i.id}-${i.result ?? ''}-${i.note ?? ''}-${i.foundLocationId ?? ''}`} view={view} item={i} canCount={canCount} />
                  ))}
                </tbody>
              </table>
            </div>
            <Pager total={shown.length} page={safe} setPage={setPage} />
          </>
        )}
      </section>
    </div>
  );
}

function DecisionCell({ item, editable }: { item: VerificationItemView; editable: boolean }) {
  const { router, pending, error, run } = useWrite();
  const allowed = decisionsFor(item.result, item.assetId === null);
  if (!editable) {
    return item.decision ? <span>{DECISION_LABEL[item.decision]}</span> : <span className="asset-sub">Not decided</span>;
  }
  return (
    <>
      <SelectField
        id={`avr-decide-${item.id}`}
        label="Decision"
        value={item.decision ?? ''}
        disabled={pending}
        onChange={(v) =>
          run(async () => {
            const r = await decideVerificationItem({ itemId: item.id, decision: (v || null) as never });
            if (r.ok) router.refresh();
            return r;
          })
        }
        options={[{ value: '', label: 'Choose…' }, ...allowed.map((d) => ({ value: d, label: DECISION_LABEL[d] }))]}
        placeholder="Choose…"
      />
      {error ? (
        <span className="field-error" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

function DifferencesPanel({ view }: { view: VerificationRoundView }) {
  const rows = view.items.filter(isDifference);
  const editable = view.status === 'review' && view.access.canStart;
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safe = Math.min(page, pages);
  return (
    <section className="ux-card" aria-label="Differences">
      <div className="ux-card-head">
        <h2>Differences</h2>
        <span>{view.status === 'counting' ? 'Decided in review, after counting is handed over.' : `${view.summary.undecided} not decided`}</span>
      </div>
      {rows.length === 0 ? (
        <p className="ux-empty">No differences: every asset counted so far was found where it should be.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table asset-table avr-table">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Expected at</th>
                  <th>What was found</th>
                  <th>Decision</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice((safe - 1) * PAGE_SIZE, safe * PAGE_SIZE).map((i) => (
                  <tr key={i.id}>
                    <td className="asset-wrap">
                      {i.assetId ? (
                        <Link href={`/assets/${i.assetId}`}>
                          <strong>{i.tag}</strong>
                        </Link>
                      ) : (
                        <strong>{i.tag}</strong>
                      )}{' '}
                      {i.name}
                      {i.countedBy ? <span className="asset-sub">Counted by {i.countedBy}</span> : null}
                    </td>
                    <td className="asset-wrap" data-label="Expected at">{i.expected ?? '—'}</td>
                    <td className="asset-wrap" data-label="What was found">
                      <ResultBadge item={i} />
                      {i.found ? <span className="asset-sub">At {i.found}</span> : null}
                      {i.note ? <span className="asset-sub">{i.note}</span> : null}
                      <Photos item={i} />
                    </td>
                    <td className="avr-decision-cell" data-label="Decision">
                      <DecisionCell item={i} editable={editable} />
                      {i.decision === 'write_off' && view.status !== 'closed' ? <span className="asset-sub">Posts a write-off when the round closes.</span> : null}
                      {i.decision === 'update_location' && view.status !== 'closed' ? <span className="asset-sub">Moves the asset when the round closes.</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager total={rows.length} page={safe} setPage={setPage} />
        </>
      )}
    </section>
  );
}

/** A drawn signature on a phone or with a mouse. */
function SignatureBox({ onDrawn, boxRef }: { onDrawn: (drawn: boolean) => void; boxRef: React.RefObject<HTMLCanvasElement | null> }) {
  const drawing = useRef(false);
  // Size the drawing surface whenever the box changes size. The pad can mount inside a hidden tab
  // (0 wide), so sizing once on mount left a 0x0 surface that never took ink.
  useEffect(() => {
    const c = boxRef.current;
    if (!c) return;
    const fit = () => {
      const scale = window.devicePixelRatio || 1;
      const rect = c.getBoundingClientRect();
      const w = Math.round(rect.width * scale);
      const h = Math.round(rect.height * scale);
      if (!w || !h || (c.width === w && c.height === h)) return;
      c.width = w; // resizing clears the drawing
      c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.scale(scale, scale);
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#111827';
      onDrawn(false);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(c);
    return () => watch.disconnect();
    // onDrawn is a state setter wrapper; re-running on its identity would clear a signature.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxRef]);
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  return (
    <div className="field">
      <label htmlFor="avr-pad">Signature</label>
      <canvas
        id="avr-pad"
        ref={boxRef}
        className="accept-pad avr-pad"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          const ctx = e.currentTarget.getContext('2d')!;
          const p = point(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext('2d')!;
          const p = point(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          onDrawn(true);
        }}
        onPointerUp={() => (drawing.current = false)}
        onPointerCancel={() => (drawing.current = false)}
        aria-label="Signature box: draw your signature"
      />
    </div>
  );
}

function ApprovePanel({ view }: { view: VerificationRoundView }) {
  const { router, pending, error, setError, run } = useWrite();
  const pad = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  const [name, setName] = useState('');
  const s = view.summary;
  const ready = s.undecided === 0;

  function clear() {
    const c = pad.current;
    if (c) c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    setDrawn(false);
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!drawn) return setError('Sign in the box first.');
    const posts = [s.writeOffs ? `${s.writeOffs} write-off${s.writeOffs === 1 ? '' : 's'}` : '', s.moves ? `${s.moves} move${s.moves === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
    const ok = await askConfirm({
      title: `Approve and close ${view.number}?`,
      message: `${posts ? `This posts ${posts}, dated today.` : 'Nothing is posted.'} The round cannot change after it closes.`,
      confirmLabel: 'Approve and close',
      tone: s.writeOffs ? 'warning' : 'primary',
    });
    if (!ok) return;
    const signature = pad.current!.toDataURL('image/png');
    run(async () => {
      const r = await closeVerificationRound({ roundId: view.id, approverName: name, signature, operationKey: opId() });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: `${view.number} closed: ${r.verified} verified, ${r.writeOffs} written off, ${r.moves} moved.` });
        router.refresh();
      }
      return r;
    });
  }

  if (!view.access.canApprove) {
    return <p className="ux-empty">Someone with approval access approves and closes the round.</p>;
  }
  if (!view.access.mayApprove) {
    return <p className="ux-empty">You counted in this round, so someone else approves it.</p>;
  }
  return (
    <form className="ux-card-body avr-approve" onSubmit={submit} aria-label="Approve and close">
      {!ready ? <p className="field-error">Decide every difference first ({s.undecided} left).</p> : null}
      <TextField id="avr-approver" label="Your name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" required />
      <SignatureBox boxRef={pad} onDrawn={setDrawn} />
      <ErrorLine error={error} />
      <div className="accept-actions">
        <Button type="button" variant="ghost" onClick={clear}>
          Clear
        </Button>
        <Button type="submit" variant="primary" disabled={pending || !ready || name.trim().length < 2}>
          Approve and close
        </Button>
      </div>
    </form>
  );
}

function SummaryPanel({ view }: { view: VerificationRoundView }) {
  const s = view.summary;
  const line = (label: string, value: ReactNode, total = false) => (
    <div className={total ? 'is-total' : undefined}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <div className="ux-main avr-summary">
      <section className="ux-card" aria-label="Counts">
        <div className="ux-card-head">
          <h2>Counts</h2>
          <span>{view.scope}</span>
        </div>
        <div className="ux-card-body">
          <dl className="ux-statement">
            {line('Found where expected', s.found)}
            {line('Found somewhere else', s.elsewhere)}
            {line('Damaged', s.damaged)}
            {line('Not found', s.notFound)}
            {line('Not counted yet', s.uncounted)}
            {line('Assets in the round', s.total, true)}
            {line('Tags not on the list', s.unknown)}
          </dl>
          <p>{view.counters.length ? `Counted by ${view.counters.join(', ')}.` : 'Anyone with count access may count.'}</p>
        </div>
      </section>
      <section className="ux-card" aria-label="What closing does">
        <div className="ux-card-head">
          <h2>{view.status === 'closed' ? 'What closing did' : 'What closing will do'}</h2>
        </div>
        <div className="ux-card-body">
          <dl className="ux-statement">
            {line('Write-offs (disposal entries)', s.writeOffs)}
            {line('Moves (a transfer entry when the branch changes)', s.moves)}
            {line('Differences not decided', s.undecided)}
          </dl>
          <p>Write-offs post exactly as Disposals does: cost and depreciation leave at book value, dated the day the round closes.</p>
        </div>
      </section>
      {view.status === 'review' ? (
        <section className="ux-card" aria-label="Approve and close">
          <div className="ux-card-head">
            <h2>Approve and close</h2>
            <span>Signed by the approver</span>
          </div>
          <ApprovePanel view={view} />
        </section>
      ) : null}
      {view.closed ? (
        <section className="ux-card" aria-label="Approved">
          <div className="ux-card-head">
            <h2>Approved</h2>
            <span>{view.closed.on}</span>
          </div>
          <div className="ux-card-body avr-signed">
            <p>
              Approved by <strong>{view.closed.approverName}</strong>
              {view.closed.by ? ` (signed in as ${view.closed.by})` : ''}
              {view.closed.ownerOverride ? '. The company owner approved a round they counted in.' : '.'}
            </p>
            {view.closed.signatureUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={view.closed.signatureUrl} alt={`Signature of ${view.closed.approverName}`} className="avr-signature" />
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function HistoryPanel({ view }: { view: VerificationRoundView }) {
  const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const events: { at: string; text: string }[] = [{ at: view.started.on, text: `Started${view.started.by ? ` by ${view.started.by}` : ''}` }];
  if (view.handedOver) events.push({ at: when(view.handedOver.at), text: `Handed over for review${view.handedOver.by ? ` by ${view.handedOver.by}` : ''}` });
  if (view.closed) events.push({ at: view.closed.on, text: `Approved and closed by ${view.closed.approverName}` });
  if (view.cancelled) events.push({ at: when(view.cancelled.at), text: `Cancelled${view.cancelled.by ? ` by ${view.cancelled.by}` : ''}${view.cancelled.reason ? `: ${view.cancelled.reason}` : ''}` });
  return (
    <section className="ux-card" aria-label="History">
      <div className="ux-rows">
        {events.map((e, i) => (
          <div className="ux-row" key={i}>
            <div className="ux-row-text">
              <strong>{e.text}</strong>
              <span>{e.at}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function RoundScreen({ view }: { view: VerificationRoundView }) {
  const { router, pending, error, run } = useWrite();
  const s = view.summary;
  const open = view.status === 'counting' || view.status === 'review';

  const act = (work: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    run(async () => {
      const r = await work();
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: done });
        router.refresh();
      }
      return r;
    });

  async function cancel() {
    const reason = await askText({ title: `Cancel ${view.number}?`, message: 'Nothing was posted. The round and its counts are kept as cancelled.', label: 'Reason', confirmLabel: 'Cancel round', tone: 'danger' });
    if (reason) act(() => cancelVerificationRound({ roundId: view.id, reason }), `${view.number} cancelled.`);
  }

  const actions = (
    <>
      <Link href={`/assets/verification/${view.id}/report`} className="button ghost" target="_blank" rel="noopener">
        <FileText size={15} aria-hidden /> Report
      </Link>
      {view.status === 'review' && view.access.canStart ? (
        <Button type="button" variant="secondary" disabled={pending} onClick={() => act(() => backToCounting({ roundId: view.id }), 'Back to counting.')}>
          Back to counting
        </Button>
      ) : null}
      {open && view.access.canStart ? (
        <Button type="button" variant="ghost" disabled={pending} onClick={cancel}>
          Cancel round
        </Button>
      ) : null}
      {view.status === 'counting' && view.access.mayCount ? (
        <Button type="button" variant="primary" disabled={pending || s.uncounted > 0} title={s.uncounted ? 'Count every asset first' : undefined} onClick={() => act(() => handOverRound({ roundId: view.id }), 'Handed over for review.')}>
          Hand over for review
        </Button>
      ) : null}
    </>
  );

  const head = (
    <div className="avr-head">
      <div>
        <strong>{view.number}</strong> {view.name}
        <span className="asset-sub">
          {view.scope}
          {view.deadline ? ` · deadline ${view.deadline}` : ''}
        </span>
      </div>
      <div className="avr-head-side">
        <span className="avr-progress">
          {s.total - s.uncounted} of {s.total} counted
        </span>
        <Badge tone={ROUND_TONE[view.status]}>{STATUS_LABEL[view.status]}</Badge>
      </div>
      <ErrorLine error={error} />
    </div>
  );

  const differences = view.items.filter(isDifference).length;
  return (
    <ScreenTabs
      backHref="/assets/verification"
      backLabel="Asset verification"
      label="Round"
      head={head}
      initial={view.status === 'review' ? 'differences' : view.status === 'counting' ? 'count' : 'summary'}
      actions={actions}
      tabs={[
        { id: 'count', label: 'Count', count: view.status === 'counting' ? s.uncounted : undefined },
        { id: 'differences', label: 'Differences', count: differences || undefined, tone: view.status === 'review' && s.undecided ? 'warning' : undefined },
        { id: 'summary', label: 'Summary' },
        { id: 'history', label: 'History' },
      ]}
      panels={{
        count: <CountPanel view={view} />,
        differences: <DifferencesPanel view={view} />,
        summary: <SummaryPanel view={view} />,
        history: <HistoryPanel view={view} />,
      }}
    />
  );
}

/** On the scan page: count a scanned asset in the open round it is in. */
export function CountInRound({ rounds }: { rounds: { roundId: string; number: string; name: string; itemId: string; result: VerificationResult | null }[] }) {
  const { router, pending, error, run } = useWrite();
  if (!rounds.length) return null;
  return (
    <div className="avr-in-round" role="status">
      {rounds.map((r) => (
        <div key={r.roundId} className="ux-row">
          <div className="ux-row-text">
            <strong>
              In {r.number} {r.name}
            </strong>
            <span>{r.result ? `Counted: ${RESULT_LABEL[r.result]}` : 'Not counted yet'}</span>
          </div>
          <div className="ux-row-side">
            <Link href={`/assets/verification/${r.roundId}#count`} className="pdh-quiet">
              Open round
            </Link>
            {!r.result ? (
              <Button
                type="button"
                variant="primary"
                disabled={pending}
                onClick={() =>
                  run(async () => {
                    const x = await recordVerificationResult({ itemId: r.itemId, result: 'found' });
                    if (x.ok) {
                      pushStatusToast({ kind: 'success', message: `Counted as found in ${r.number}.` });
                      router.refresh();
                    }
                    return x;
                  })
                }
              >
                Found here
              </Button>
            ) : null}
          </div>
        </div>
      ))}
      <ErrorLine error={error} />
    </div>
  );
}

