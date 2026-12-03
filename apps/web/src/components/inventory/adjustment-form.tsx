'use client';

import { useState } from 'react';
import Link from 'next/link';
import { createStockDocFromForm } from '@/app/actions/inventory';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { IdempotencyField } from '@/components/ui/form-busy';
import { FormBackLink } from '@/components/ui/form-shell';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';

const LINES = [0, 1, 2];

/** Puts a stock difference (count, damage, waste) in the books. */
export function AdjustmentForm({
  today,
  products,
  locations,
  expenseAccounts,
}: {
  today: string;
  products: { id: string; sku: string; name: string; qtyOnHand: number }[];
  locations: { id: string; name: string }[];
  expenseAccounts: { code: string; name: string }[];
}) {
  const [date, setDate] = useState(today);
  const [location, setLocation] = useState(locations.length === 1 ? locations[0]!.id : '');
  const [account, setAccount] = useState(expenseAccounts.some((a) => a.code === '6800') ? '6800' : (expenseAccounts[0]?.code ?? ''));
  const [picked, setPicked] = useState<string[]>([products[0]?.id ?? '', '', '']);

  return (
    <div className="party-form-shell">
      <div className="party-form-top">
        <FormBackLink href="/inventory/adjustments" parent="Adjustments" />
        <span className="form-shell-title">Stock adjustment</span>
      </div>
      <form action={createStockDocFromForm} className="party-form-body">
        <IdempotencyField />
        <input type="hidden" name="docType" value="adjustment" />
        <input type="hidden" name="lineCount" value={LINES.length} />
        <div className="party-tab-grid">
          <DateField id="adj-date" name="docDate" label="Date" value={date} onChange={setDate} required />
          <TextField id="adj-reason" name="reason" label="Reason" placeholder="Stock count, damage, waste" required />
          {locations.length > 0 ? (
            <SelectField
              id="adj-location"
              name="fromLocationId"
              label="Location"
              value={location}
              onChange={setLocation}
              options={locations.map((l) => ({ value: l.id, label: l.name }))}
              help="Where the goods are counted."
            />
          ) : null}
          <SelectField
            id="adj-account"
            name="accountCode"
            label="Expense account"
            value={account}
            onChange={setAccount}
            options={expenseAccounts.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }))}
            help="Where the cost of missing goods is shown in your reports."
            required
          />
          {LINES.map((i) => (
            <div key={i} className="field-full party-tab-grid">
              <SelectField
                id={`adj-product-${i}`}
                name={`line_${i}_productId`}
                label={`Product ${i + 1}`}
                value={picked[i]!}
                onChange={(v) => setPicked((now) => now.map((p, n) => (n === i ? v : p)))}
                options={[{ value: '', label: 'None' }, ...products.map((p) => ({ value: p.id, label: `${p.sku} — ${p.name} (${p.qtyOnHand} in stock)` }))]}
              />
              <TextField
                id={`adj-qty-${i}`}
                name={`line_${i}_quantity`}
                label="Change in quantity"
                inputMode="decimal"
                placeholder="-1 for missing, 2 for found"
              />
            </div>
          ))}
          <TextField id="adj-notes" name="notes" label="Notes" className="field-full" />
        </div>
        <div className="party-form-footer">
          <Link href="/inventory/adjustments">
            <Button variant="secondary" type="button">
              Cancel
            </Button>
          </Link>
          <Button variant="primary" type="submit">
            Post adjustment
          </Button>
        </div>
      </form>
    </div>
  );
}
