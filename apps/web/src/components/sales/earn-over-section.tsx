'use client';

import { useMemo } from 'react';
import { addMonths, lastDeferralMonth, MAX_DEFERRAL_MONTHS } from '@bookone/accounting';
import type { DocLineState } from '@/components/module/document-lines-editor';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';

export type EarnState = { on: boolean; first: string; months: string; method: 'by_month' | 'by_day' };
type Product = { id: string; productType?: string; earnOverMonths?: number | null };

const label = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** What a line starts with: what the person chose, else what its product says, else earned at once. */
function earnOf(line: DocLineState, product: Product | undefined, issueMonth: string, method: EarnState['method']): EarnState {
  return line.earn ?? { on: Boolean(product?.earnOverMonths), first: issueMonth, months: String(product?.earnOverMonths ?? 12), method };
}

/**
 * Services billed now and earned month by month (docs/DEFERRED_REVENUE_DESIGN.md). Closed until a line uses it, and absent when an invoice
 * has only goods. The hidden fields carry the choice of every service line.
 */
export function EarnOverSection({ lines, products, issueDate, method, onChange }: { lines: DocLineState[]; products: Product[]; issueDate: string; method: EarnState['method']; onChange: (lines: DocLineState[]) => void }) {
  const issueMonth = /^\d{4}-\d{2}/.test(issueDate) ? issueDate.slice(0, 7) : '';
  const months = useMemo(() => (issueMonth ? Array.from({ length: 37 }, (_, i) => addMonths(issueMonth, i - 12)) : []), [issueMonth]);
  const byId = new Map(products.map((p) => [p.id, p]));
  const services = lines.flatMap((line, i) => {
    const product = byId.get(line.productId);
    if (['physical', 'stocked'].includes(product?.productType ?? line.productClass ?? 'service')) return [];
    return [{ line, i, earn: earnOf(line, product, issueMonth, method) }];
  });
  if (!services.length || !issueMonth) return null;
  const set = (key: string, earn: EarnState) => onChange(lines.map((l) => (l.key === key ? { ...l, earn } : l)));
  const on = services.filter((s) => s.earn.on).length;
  return (
    <>
      {services.map(({ i, earn }) => (
        <span key={i} hidden>
          <input type="hidden" name={`line_${i}_earnAsked`} value="1" />
          <input type="hidden" name={`line_${i}_earnOver`} value={earn.on ? '1' : '0'} />
          <input type="hidden" name={`line_${i}_earnFirst`} value={earn.first} />
          <input type="hidden" name={`line_${i}_earnMonths`} value={earn.months} />
          <input type="hidden" name={`line_${i}_earnMethod`} value={earn.method} />
        </span>
      ))}
      <details className="ux-disclosure earn-over" open={on > 0 || undefined}>
        <summary>Income earned over time{on ? ` (${on})` : ''}</summary>
        <p className="party-hint">For a service billed now and given over months, such as a year of support. VAT is still due now.</p>
        {services.map(({ line, i, earn }) => {
          const count = Number(earn.months);
          const ok = Number.isInteger(count) && count >= 2 && count <= MAX_DEFERRAL_MONTHS;
          return (
            <div className="earn-over-line" key={line.key}>
              <label className="set-switch-label" htmlFor={`earn-${i}`}>
                <span className="ux-switch">
                  <input id={`earn-${i}`} type="checkbox" role="switch" checked={earn.on} onChange={(e) => set(line.key, { ...earn, on: e.target.checked })} />
                  <span aria-hidden />
                </span>
                {line.description || `Line ${i + 1}`}
              </label>
              {earn.on ? (
                <>
                  <SelectField id={`earn-first-${i}`} label="From" value={earn.first} onChange={(first) => set(line.key, { ...earn, first })} options={months.map((m) => ({ value: m, label: label(m) }))} />
                  <TextField id={`earn-months-${i}`} label="Months" inputMode="numeric" value={earn.months} onChange={(e) => set(line.key, { ...earn, months: e.target.value })} error={ok ? undefined : `2 to ${MAX_DEFERRAL_MONTHS}`} />
                  <SelectField id={`earn-method-${i}`} label="Spread" value={earn.method} onChange={(v) => set(line.key, { ...earn, method: v as EarnState['method'] })} options={[{ value: 'by_month', label: 'Equal months' }, { value: 'by_day', label: 'By days' }]} />
                  <span className="earn-over-end">{ok ? `to ${label(lastDeferralMonth({ firstMonth: earn.first, months: count }))}` : ''}</span>
                </>
              ) : null}
            </div>
          );
        })}
      </details>
    </>
  );
}
