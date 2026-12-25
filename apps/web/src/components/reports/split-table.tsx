'use client';

import { useState } from 'react';
import type { SplitStatement } from '@bookone/accounting';
import { fmt } from '@/components/reports/statement-table';

/** Profit or loss with a column for each location, brand or department. A line opens to the accounts behind it. */
export function SplitTable({ statement, partLabel }: { statement: SplitStatement; partLabel: string }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return (
    <table className="fs-table sp-table" aria-label={`${statement.title}, ${partLabel}`}>
      <thead>
        <tr>
          <th scope="col">
            <span className="sr-only">Line</span>
          </th>
          {statement.columns.map((c) => (
            <th key={c.id ?? 'none'} scope="col" className="fs-num" title={c.label}>
              <em>{c.label}</em>
            </th>
          ))}
          <th scope="col" className="fs-num sp-total">
            Total
          </th>
        </tr>
      </thead>
      <tbody>
        {statement.lines.flatMap((l) => {
          const accounts = l.kind === 'line' ? (l.accounts ?? []) : [];
          const shown = open.has(l.key);
          return [
            <tr key={l.key} className={`fs-${l.kind}`}>
              <th scope="row">
                {accounts.length ? (
                  <button type="button" className="sp-toggle" aria-expanded={shown} onClick={() => toggle(l.key)}>
                    {l.label}
                  </button>
                ) : (
                  l.label
                )}
              </th>
              {l.amounts.map((a, i) => (
                <td key={statement.columns[i]!.id ?? 'none'} className="fs-num">
                  {fmt(a)}
                </td>
              ))}
              <td className="fs-num sp-total">{fmt(l.total)}</td>
            </tr>,
            ...(shown
              ? accounts.map((a) => (
                  <tr key={`${l.key}-${a.code}`} className="sp-account">
                    <th scope="row">
                      {/^\d/.test(a.code) ? `${a.code} · ` : ''}
                      {a.name}
                    </th>
                    {a.amounts.map((x, i) => (
                      <td key={statement.columns[i]!.id ?? 'none'} className="fs-num">
                        {fmt(x)}
                      </td>
                    ))}
                    <td className="fs-num sp-total">{fmt(a.total)}</td>
                  </tr>
                ))
              : []),
          ];
        })}
      </tbody>
    </table>
  );
}
