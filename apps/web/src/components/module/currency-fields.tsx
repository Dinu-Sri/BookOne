'use client';

import { useState } from 'react';
import { FOREIGN_CURRENCIES, rateProblem } from '@bookone/accounting';
import type { FxFormInfo } from '@/app/actions/foreign-currency';
import type { DocLineState } from '@/components/module/document-lines-editor';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';

const num = (v: string) => Number(String(v).replace(/[^0-9.]/g, '')) || 0;

export type DocumentCurrency = {
  code: string;
  /** LKR for one unit; '' until a valid rate is typed. '1' for LKR. */
  rate: string;
  /** A price kept in LKR (from the product list), in the document's currency. Empty while there is no rate. */
  price: (lkr: number) => string;
};

/**
 * The currency of an invoice or bill (docs/FOREIGN_CURRENCY_DESIGN.md section 5). When the currency changes, the prices already on the
 * lines are converted once; a rate changed later leaves typed prices alone.
 */
export function useDocumentCurrency(info: FxFormInfo, lines: DocLineState[], setLines: (lines: DocLineState[]) => void, draft?: { currency: string; rate: string } | null) {
  const [code, setCode] = useState(draft?.currency ?? 'LKR');
  const [typed, setTyped] = useState(draft?.rate ?? '');
  const [basis, setBasis] = useState({ code: draft?.currency ?? 'LKR', rate: draft ? num(draft.rate) : 1 });
  const valid = code === 'LKR' || !rateProblem(typed);
  const rate = code === 'LKR' ? '1' : valid ? typed.trim() : '';
  const convert = (toCode: string, toRate: number) => {
    if (toCode === basis.code || !toRate) return;
    if (lines.length) setLines(lines.map((l) => ({ ...l, unitPrice: num(l.unitPrice) ? String(Number(((num(l.unitPrice) * basis.rate) / toRate).toFixed(toCode === 'LKR' ? 2 : 4))) : l.unitPrice })));
    setBasis({ code: toCode, rate: toRate });
  };
  const currency: DocumentCurrency = { code, rate, price: (lkr) => (code === 'LKR' ? String(lkr) : rate && lkr ? String(Number((lkr / num(rate)).toFixed(4))) : '') };
  const field = info ? (
    <>
      <SelectField
        id="doc-currency"
        name="currency"
        label="Currency"
        value={code}
        onChange={(next) => {
          const last = next === 'LKR' ? '' : (info.rates[next] ?? '');
          setCode(next);
          setTyped(last);
          convert(next, next === 'LKR' ? 1 : num(last));
        }}
        options={[{ value: 'LKR', label: 'LKR' }, ...FOREIGN_CURRENCIES.map((c) => ({ value: c, label: c }))]}
      />
      {code === 'LKR' ? null : (
        <TextField
          id="doc-rate"
          name="fxRate"
          label={`LKR for 1 ${code}`}
          inputMode="decimal"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => !rateProblem(typed) && convert(code, num(typed))}
          error={typed && !valid ? 'Up to 6 decimals.' : undefined}
          placeholder={code === 'USD' ? '302.50' : '0.00'}
          required
        />
      )}
    </>
  ) : null;
  return { currency, field };
}

/** The LKR total under a total in another currency. */
export function BookTotalRow({ currency, total }: { currency: DocumentCurrency; total: number }) {
  if (currency.code === 'LKR' || !currency.rate) return null;
  const lkr = Math.round(total * num(currency.rate) * 100) / 100;
  return (
    <div className="doc-totals-row">
      <span>In LKR at {currency.rate}</span>
      <strong>LKR {lkr.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
    </div>
  );
}
