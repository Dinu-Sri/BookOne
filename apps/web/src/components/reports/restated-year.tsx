import type { reconcileLayouts } from '@bookone/accounting';
import { fmt } from '@/components/reports/statement-table';

/** Last year in both layouts, line by line, and the accounts that changed line (SLFRS 18's first year). */
export function RestatedYear({ restated, year }: { restated: ReturnType<typeof reconcileLayouts>; year: string }) {
  const before = new Map(restated.before.lines.map((l) => [l.key, l]));
  const after = new Map(restated.after.lines.map((l) => [l.key, l]));
  // The new order, with each line only the old layout had after the line it followed there.
  const keys = restated.after.lines.map((l) => l.key);
  restated.before.lines.forEach((l, i) => {
    if (!after.has(l.key)) keys.splice(keys.indexOf(restated.before.lines[i - 1]?.key ?? '') + 1, 0, l.key);
  });
  const cell = (n: number | undefined) => (n === undefined ? '–' : fmt(n));
  return (
    <div className="rs-year">
      <table className="fs-table rs-table">
        <caption>{year}: LKAS 1 and SLFRS 18</caption>
        <thead>
          <tr>
            <th>Line</th>
            <th className="fs-num">As before</th>
            <th className="fs-num">Restated</th>
          </tr>
        </thead>
        <tbody>
          {keys
            .filter((k) => (before.get(k)?.amount ?? 0) !== 0 || (after.get(k)?.amount ?? 0) !== 0)
            .map((k) => {
              const line = after.get(k) ?? before.get(k)!;
              return (
                <tr key={k} className={line.kind === 'line' ? undefined : 'fs-subtotal'}>
                  <td>{line.label}</td>
                  <td className="fs-num">{cell(before.get(k)?.amount)}</td>
                  <td className="fs-num">{cell(after.get(k)?.amount)}</td>
                </tr>
              );
            })}
        </tbody>
      </table>
      {restated.changes.length ? (
        <table className="fs-table rs-table">
          <caption>Accounts that moved to another line</caption>
          <thead>
            <tr>
              <th>Account</th>
              <th>From</th>
              <th>To</th>
              <th className="fs-num">Adds to profit</th>
            </tr>
          </thead>
          <tbody>
            {restated.changes.map((c) => (
              <tr key={c.code}>
                <td>
                  {c.code} · {c.name}
                </td>
                <td>{c.from}</td>
                <td>{c.to}</td>
                <td className="fs-num">{fmt(c.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
