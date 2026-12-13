'use client';

import { SelectField } from '@/components/ui/select-field';
import type { InputVatFormInfo } from '@/app/actions/input-vat';

export type InputVatUse = '' | 'taxable' | 'exempt' | 'common';

const OPTIONS = [
  { value: 'taxable', label: 'Taxable sales', description: 'Claim all the VAT.' },
  { value: 'exempt', label: 'Exempt sales', description: 'Claim none; add it to the cost.' },
  { value: 'common', label: 'Both', description: 'Claim the taxable share; add the rest to the cost.' },
];

const money = (v: number) => v.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** a × num / den half up to the cent, as the server does (input-vat-apportionment.ts). */
function share(vat: number, num: string, den: string): number {
  const v = BigInt(Math.round(vat * 100));
  const n = BigInt(num);
  const d = BigInt(den);
  if (d <= 0n) return 0;
  return Number((2n * v * n + d) / (2n * d)) / 100;
}

/**
 * Input VAT apportionment on a purchase form (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md section 6). Shown only when the company has
 * VAT on shared costs turned on and the bill claims VAT. Required: nothing is defaulted. With "Both", one statement line says
 * what is claimed; the server works it out again at posting from the same ratio.
 */
export function InputVatUseField({
  info,
  value,
  onChange,
  vatAmount,
  costLabel,
}: {
  info: InputVatFormInfo;
  value: InputVatUse;
  onChange: (v: InputVatUse) => void;
  vatAmount: number;
  costLabel: string;
}) {
  let statement: string | null = null;
  let problem: string | null = null;
  if (value === 'common') {
    if (info.ratio) {
      const claim = share(vatAmount, info.ratio.num, info.ratio.den);
      statement = `Claim ${money(claim)} of ${money(vatAmount)} (${info.ratio.label}). ${money(Math.round((vatAmount - claim) * 100) / 100)} is added to ${costLabel}.`;
    } else problem = info.ratioProblem;
  } else if (value === 'exempt') {
    statement = `No VAT is claimed. ${money(vatAmount)} is added to ${costLabel}.`;
  }
  return (
    <div className="input-vat-use">
      <input type="hidden" name="inputVatAsked" value="1" />
      <SelectField
        id="input-vat-use"
        name="inputVatUse"
        label="VAT on this bill is for"
        required
        value={value}
        onChange={(v) => onChange(v as InputVatUse)}
        options={OPTIONS}
        placeholder="Choose…"
        help="Stock items are always taxable for now."
        error={problem ?? undefined}
      />
      {statement ? (
        <p className="input-vat-use-statement" role="status">
          {statement}
        </p>
      ) : null}
    </div>
  );
}
