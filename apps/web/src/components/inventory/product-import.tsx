'use client';

import Link from 'next/link';
import { FileSpreadsheet, Loader2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { importProducts, previewProductImport, type ProductImportPreview } from '@/app/actions/inventory';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { FormBackLink } from '@/components/ui/form-shell';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { sriLankaToday } from '@/lib/opening-stock-date';
import { IMPORT_FIELDS, isKnownUnit, type ImportColumns, type ImportField } from '@/lib/product-import';
import { productUnitLabel } from '@/lib/product-units';
import { formatDisplayDate } from '@/lib/cashbook-prefs';
import { useOperationKey } from '@/lib/use-operation-key';

const money = (n: number) => n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const STATUS = {
  new: { tone: 'success', label: 'New' },
  exists: { tone: 'neutral', label: 'Already in BookOne' },
  problem: { tone: 'danger', label: 'Needs a fix' },
} as const;

export function ProductImport({ locations }: { locations: { id: string; name: string }[] }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ProductImportPreview | null>(null);
  const [date, setDate] = useState('');
  const [place, setPlace] = useState(locations.length === 1 ? locations[0]!.id : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [done, setDone] = useState<{ created: number; skipped: number; stockValue: number } | null>(null);
  const [key, renewKey] = useOperationKey();

  async function check(next: File, columns?: ImportColumns) {
    setBusy(true);
    setError(null);
    const data = new FormData();
    data.set('file', next);
    if (columns) data.set('columns', JSON.stringify(columns));
    try {
      const r = await previewProductImport(data);
      if (r.ok) {
        setFile(next);
        setPreview(r.data);
      } else setError(r.error);
    } catch {
      setError('Could not read the file. Check your connection and choose it again.');
    } finally {
      setBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !preview) return;
    setBusy(true);
    setError(null);
    const data = new FormData();
    data.set('file', file);
    data.set('columns', JSON.stringify(preview.columns));
    data.set('expected', JSON.stringify(preview.summary));
    data.set('idempotencyKey', key);
    data.set('openingDate', date);
    data.set('openingLocationId', place);
    try {
      const r = await withFormPending(() => importProducts(data));
      if (r.ok) {
        setDone(r);
        renewKey();
      } else setError(r.error);
    } catch {
      setError('The import did not answer. Press Import again: products are never added twice.');
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setFile(null);
    setPreview(null);
    setDone(null);
    setError(null);
  }

  const picker = (
    <input
      ref={input}
      type="file"
      accept=".xlsx,.xls,.csv"
      hidden
      data-testid="product-import-file"
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) void check(f);
        e.target.value = '';
      }}
    />
  );
  const head = (
    <>
      <FormBackLink href="/inventory/products" parent="Products" />
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">Import products</h1>
            <p>Add many products from one Excel or CSV file, with the stock you had on one day.</p>
          </div>
        </div>
      </header>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </>
  );

  if (done) {
    return (
      <div className="workspace ux-page">
        {head}
        <section className="ux-next" aria-label="What's next">
          <div className="ux-next-row is-ok">
            <div>
              <strong>{plural(done.created, 'product')} added</strong>
              <span>
                {done.stockValue > 0 ? `Opening stock LKR ${money(done.stockValue)}, dated ${formatDisplayDate(date)}. ` : ''}
                {done.skipped ? `${plural(done.skipped, 'product')} already in BookOne left unchanged. ` : ''}
                Next: enter purchases and sales after that day, oldest first.
              </span>
            </div>
            <div className="product-import-actions">
              <Button variant="secondary" type="button" onClick={restart}>Import another file</Button>
              <Link className="button primary" href="/inventory/products">View products</Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="workspace ux-page">
        {head}
        <div className="ux-split">
          <div className="ux-main">
            <section className="ux-card">
              <div className="ux-card-body product-import-drop">
                <div
                  className={`bis-drop ${over ? 'over' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label="Choose a product file"
                  onClick={() => input.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      input.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOver(true);
                  }}
                  onDragLeave={() => setOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setOver(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f && !busy) void check(f);
                  }}
                >
                  {busy ? <Loader2 className="spin" size={32} /> : <FileSpreadsheet size={32} />}
                  <strong>{busy ? 'Reading the file…' : 'Drop your product file here'}</strong>
                  <small>or click to choose a file · Excel or CSV · up to 500 products</small>
                </div>
                {picker}
              </div>
            </section>
          </div>
          <aside className="ux-guide" aria-label="How it works">
            <h2>How it works</h2>
            <ol>
              <li><strong>Prepare the file</strong><span>One product in each row. Item code and name are needed; the rest is optional.</span></li>
              <li><strong>Check it</strong><span>BookOne shows what it will add before it saves anything.</span></li>
              <li><strong>Import</strong><span>All products are added together, or none of them.</span></li>
            </ol>
            <div className="ux-guide-links">
              <a href="/samples/products-import.csv" download>Download a sample file</a>
              <Link href="/docs/inventory/products#import-products">Read the guide</Link>
            </div>
          </aside>
        </div>
      </div>
    );
  }

  const { summary, header, columns, missing } = preview;
  const matched = Object.keys(columns).length;
  const needsStock = summary.withStock > 0;
  const ready = !missing.length && !summary.problems && summary.create > 0 && (!needsStock || (date && (place || !locations.length)));
  // Rows to fix come first.
  const rows = [...preview.rows].sort((a, b) => Number(b.status === 'problem') - Number(a.status === 'problem'));
  const options = [{ value: '', label: 'Not in the file' }, ...header.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` }))];

  function setColumn(field: ImportField, value: string) {
    const next: ImportColumns = { ...columns };
    for (const k of Object.keys(next) as ImportField[]) if (String(next[k]) === value) delete next[k];
    if (value) next[field] = Number(value);
    else delete next[field];
    void check(file!, next);
  }

  return (
    <div className="workspace ux-page">
      {head}
      <form className="ux-split" onSubmit={save}>
        <div className="ux-main">
          {needsStock ? (
            <section className="ux-card">
              <div className="ux-card-head"><h2>Opening stock</h2><span>{plural(summary.withStock, 'product')} with a quantity</span></div>
              <div className="ux-card-body product-import-fields">
                <DateField id="import-date" label="Opening stock date *" value={date} onChange={setDate} max={sriLankaToday()} allowBlank help="The day you had these quantities." />
                {locations.length ? (
                  <SelectField id="import-place" label="Opening location *" value={place} onChange={setPlace} options={locations.map((l) => ({ value: l.id, label: l.name }))} placeholder="Choose a location" help="Where these items were." />
                ) : null}
              </div>
            </section>
          ) : null}
          <details className="ux-disclosure" open={missing.length > 0 || undefined}>
            <summary>Columns in your file<span>{matched} used</span></summary>
            <div className="product-import-columns">
              {IMPORT_FIELDS.map((f) => (
                <SelectField
                  key={f.key}
                  id={`import-col-${f.key}`}
                  label={'required' in f ? `${f.label} *` : f.label}
                  value={columns[f.key] == null ? '' : String(columns[f.key])}
                  onChange={(v) => setColumn(f.key, v)}
                  options={options}
                  disabled={busy}
                  error={(missing as string[]).includes(f.label) ? 'Choose the column.' : undefined}
                />
              ))}
            </div>
          </details>
          {rows.length ? (
            <section className="ux-card">
              <div className="ux-card-head"><h2>Products in the file</h2><span>{file?.name}</span></div>
              <PagedTable
                key={`${file?.name}-${JSON.stringify(columns)}`}
                className="table product-import-table"
                head={
                  <tr>
                    <th className="th-num">Row</th><th>Item code</th><th>Name</th>
                    <th className="th-num">Cost</th><th className="th-num">Price</th><th className="th-num">Opening qty</th><th className="th-num">Stock value</th><th>Result</th>
                  </tr>
                }
                rows={rows.map((r) => (
                  <tr key={r.row}>
                    <td className="num">{r.row}</td>
                    <td>{r.sku}</td>
                    <td>{r.name}<small className="product-import-sub">{[r.category, r.unit === 'each' ? '' : isKnownUnit(r.unit) ? productUnitLabel(r.unit) : `Unit: ${r.unit}`].filter(Boolean).join(' · ')}</small></td>
                    <td className="num">{money(r.unitCost)}</td>
                    <td className="num">{money(r.sellPrice)}</td>
                    <td className="num">{r.openingQty || ''}</td>
                    <td className="num">{r.openingQty ? money(r.value) : ''}</td>
                    <td><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>{r.problems.map((p) => <small key={p} className="product-import-sub">{p}</small>)}</td>
                  </tr>
                ))}
              />
            </section>
          ) : null}
        </div>
        <aside className="ux-guide" aria-label="What will be added">
          <h2>What will be added</h2>
          <dl className="ux-statement">
            <div><dt>New products </dt><dd>{summary.create}</dd></div>
            {summary.skip ? <div><dt>Already in BookOne, left alone </dt><dd>{summary.skip}</dd></div> : null}
            {summary.problems ? <div><dt>Need a fix </dt><dd>{summary.problems}</dd></div> : null}
            {preview.newCategories.length ? <div title={preview.newCategories.join(', ')}><dt>New categories </dt><dd>{preview.newCategories.length}</dd></div> : null}
            <div className="is-total"><dt>Opening stock </dt><dd>LKR {money(summary.stockValue)}</dd></div>
          </dl>
          {summary.problems ? <p>Correct the rows in your file, then choose it again. Nothing is saved yet.</p> : null}
          {!summary.problems && rows.length > 0 && !summary.create ? <p>Every product in this file is already in BookOne.</p> : null}
          {summary.noCost ? <p>{plural(summary.noCost, 'product')} with a quantity but no cost: the stock will have no value.</p> : null}
          {needsStock ? <p>The value is added to your stock and to owner equity. Leave stock out of Accounts → Opening balances.</p> : null}
          <div className="product-import-side">
            <Button variant="primary" type="submit" disabled={!ready || busy}>{summary.create ? `Import ${plural(summary.create, 'product')}` : 'Import'}</Button>
            <Button variant="secondary" type="button" disabled={busy} onClick={() => input.current?.click()}>Choose another file</Button>
            {picker}
          </div>
        </aside>
      </form>
    </div>
  );
}
