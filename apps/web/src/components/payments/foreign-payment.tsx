'use client';

import { useState } from 'react';
import { rateProblem, settleForeign, type ForeignSettlement, type ForeignSide } from '@bookone/accounting';
import { AllocationAmountField } from '@/components/payments/allocation-amount-field';
import { foreignMoney as money } from '@/lib/document-currency';
import { formatLKR2 } from '@/components/module/list-page';

/** What a foreign invoice or bill still owes, in its own currency; `last` is the newest rate saved. */
export type FxOpen = { currency: string; open: number; rate: string; last: string | null };
type Row = { id: string; balanceDue: number; fx?: FxOpen };
type Allocation = { documentId: string; amount: number; fx?: { amount: number; rate: string; cash?: number } };

const cents = (v: string | number) => Math.round((Number(String(v).replace(/[^0-9.]/g, '')) || 0) * 100);

/** The rate, or the LKR the bank moved, of each foreign invoice or bill in a payment. */
export function useForeignPayments(rows: Row[], side: ForeignSide) {
  const [typed, setTyped] = useState<Record<string, { rate?: string; cash?: string }>>({});
  const byId = new Map(rows.map((r) => [r.id, r]));
  const rateOf = (r: Row) => typed[r.id]?.rate ?? r.fx!.last ?? '';

  function settle(r: Row, amount: number): ForeignSettlement | null {
    const cash = cents(typed[r.id]?.cash ?? '');
    const foreign = Math.round(amount * 100);
    if (!foreign || foreign > Math.round(r.fx!.open * 100) || (!cash && rateProblem(rateOf(r)))) return null;
    try {
      return settleForeign(side, { foreign: Math.round(r.fx!.open * 100), carrying: Math.round(r.balanceDue * 100) }, { foreign, rate: cash ? '1' : rateOf(r).trim(), cash: cash || undefined });
    } catch {
      return null;
    }
  }

  /** Amounts typed in another currency become what the server needs; `total` is the LKR that moves. */
  function build(valid: { documentId: string; amount: number }[]): { allocations: Allocation[]; total: number; problem: string | null } {
    let total = 0;
    let problem: string | null = null;
    const allocations = valid.flatMap((a): Allocation[] => {
      const r = byId.get(a.documentId);
      if (!r?.fx) {
        total += Math.round(a.amount * 100);
        return [a];
      }
      const s = settle(r, a.amount);
      if (!s) {
        problem = `Enter the ${r.fx.currency} rate, or the LKR the bank moved.`;
        return [];
      }
      total += s.cash;
      const cash = cents(typed[r.id]?.cash ?? '');
      return [{ documentId: a.documentId, amount: s.cleared / 100, fx: { amount: a.amount, rate: cash ? '1' : rateOf(r).trim(), ...(cash ? { cash: cash / 100 } : {}) } }];
    });
    return { allocations, total: total / 100, problem };
  }

  function cell(r: Row & { fx: FxOpen }, props: { id: string; label: string; value: string; selected: boolean; onChange: (v: string) => void }) {
    const s = settle(r, cents(props.value) / 100);
    const cash = typed[r.id]?.cash ?? '';
    const set = (patch: { rate?: string; cash?: string }) => setTyped((t) => ({ ...t, [r.id]: { ...t[r.id], ...patch } }));
    return (
      <div className="fx-pay">
        <label>
          <span>{r.fx.currency}</span>
          <AllocationAmountField {...props} balanceDue={r.fx.open} />
        </label>
        {props.selected ? (
          <>
            <label>
              <span>Rate</span>
              <input className="input" inputMode="decimal" aria-label={`Rate, ${props.label}`} value={cash ? '' : rateOf(r)} placeholder={cash && cents(props.value) ? (cents(cash) / cents(props.value)).toFixed(4) : r.fx.rate} onChange={(e) => set({ rate: e.target.value, cash: '' })} />
            </label>
            <label>
              <span>LKR in the bank</span>
              <input className="input" inputMode="decimal" aria-label={`LKR in the bank, ${props.label}`} value={cash} placeholder={s && !cash ? (s.cash / 100).toFixed(2) : ''} onChange={(e) => set({ cash: e.target.value })} />
            </label>
            {s ? <p className={s.gain < 0 ? 'fx-loss' : undefined}>{s.gain === 0 ? 'No exchange difference' : `Exchange ${s.gain > 0 ? 'gain' : 'loss'} ${formatLKR2(Math.abs(s.gain) / 100)}`}</p> : null}
          </>
        ) : null}
      </div>
    );
  }
  return { build, cell };
}

export function ForeignBalance({ row }: { row: Row }) {
  if (!row.fx) return <>{formatLKR2(row.balanceDue)}</>;
  return (
    <>
      {money(row.fx.currency, row.fx.open)}
      <div className="pay-sub">
        {formatLKR2(row.balanceDue)} at {row.fx.rate}
      </div>
    </>
  );
}
