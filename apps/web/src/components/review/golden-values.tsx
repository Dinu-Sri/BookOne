import { Fragment, type ReactNode } from 'react';
import { lkr } from '@/components/review/review-shell';

/** Shows an event's inputs and computed values in plain rows. Amounts in the answer keys are in cents. */
const MONEY = /(amount|price|total|vat|cost|cogs|fee|charge|paid|net|gross|deposit|balance|value|levy|discount|rebate|freight|cash|bank)/i;
const ACRONYMS: Record<string, string> = { Vat: 'VAT', Cogs: 'COGS', Bp: 'bp', Id: 'ID', Ar: 'AR', Ap: 'AP', Tdl: 'TDL', Pos: 'POS', Grn: 'GRN' };
const label = (k: string) =>
  k
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/\b[A-Z][a-z]+\b/g, (w) => ACRONYMS[w] ?? w);

function scalar(key: string, v: unknown): ReactNode {
  if (v == null || v === '') return '—';
  if (typeof v === 'number' && Number.isInteger(v) && MONEY.test(key)) return lkr(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ');
  if (typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${label(k)}: ${typeof x === 'object' && x !== null ? JSON.stringify(x) : typeof x === 'number' && Number.isInteger(x) && MONEY.test(k) ? lkr(x) : String(x)}`)
      .join(' · ');
  }
  return String(v);
}

function Table({ rows }: { rows: Record<string, unknown>[] }) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return (
    <div className="table-wrap">
      <table className="table" style={{ minWidth: 0 }}>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c} className={rows.some((r) => typeof r[c] === 'number') ? 'review-num' : undefined}>
                {label(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {cols.map((c) => (
                <td key={c} className={typeof r[c] === 'number' ? 'review-num' : undefined}>
                  {scalar(c, r[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GoldenValues({ data }: { data: Record<string, unknown> }) {
  const entries = Object.entries(data);
  if (!entries.length) return <p className="ux-muted">None.</p>;
  const flat = entries.filter(([, v]) => !Array.isArray(v) || !v.every((x) => x && typeof x === 'object'));
  const lists = entries.filter(([, v]) => Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x === 'object'));
  return (
    <>
      {flat.length ? (
        <dl className="ux-statement">
          {flat.map(([k, v]) => (
            <div key={k}>
              <dt>{label(k)}</dt>
              <dd>{Array.isArray(v) ? v.map(String).join(', ') : scalar(k, v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {lists.map(([k, v]) => (
        <Fragment key={k}>
          <strong style={{ fontSize: 13 }}>{label(k)}</strong>
          <Table rows={v as Record<string, unknown>[]} />
        </Fragment>
      ))}
    </>
  );
}

export { Table as GoldenTable };
