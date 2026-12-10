import type { WithholdingScheduleView } from '@/app/actions/withholding';
import { formatLKR2 } from '@/components/module/list-page';

/** The month's IRD schedule: one row per supplier, totals last (Withholding tax → IRD schedule, and its print page). */
export function WhtScheduleTable({ schedule }: { schedule: WithholdingScheduleView }) {
  if (schedule.lines.length === 0) return <p className="ux-empty">No tax kept in {schedule.month}: nothing to declare for this month.</p>;
  return (
    <div className="table-wrap">
      <table className="table wht-table" data-testid="wht-schedule">
        <thead>
          <tr>
            <th>Supplier</th>
            <th>TIN</th>
            <th>NIC</th>
            <th>Nature of payment</th>
            <th className="num">Rate</th>
            <th className="num">Paid in the month</th>
            <th className="num">Tax kept</th>
            <th>Certificates</th>
          </tr>
        </thead>
        <tbody>
          {schedule.lines.map((l) => (
            <tr key={l.partyId}>
              <td className="wht-wrap">
                <strong>{l.supplier}</strong>
                {l.address ? <span className="wht-sub">{l.address}</span> : null}
              </td>
              <td>{l.tin ?? <span className="asset-muted">—</span>}</td>
              <td>{l.nic ?? <span className="asset-muted">—</span>}</td>
              <td className="wht-wrap">{l.kind ?? 'Payment'}</td>
              <td className="num">{l.ratePercent} %</td>
              <td className="num">{formatLKR2(l.paymentsInMonth)}</td>
              <td className="num">{formatLKR2(l.taxKept)}</td>
              <td className="wht-wrap">{l.certificates.join(', ')}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th colSpan={5}>
              Total · {schedule.total.suppliers} supplier{schedule.total.suppliers === 1 ? '' : 's'} · {schedule.total.certificates} certificate
              {schedule.total.certificates === 1 ? '' : 's'}
            </th>
            <th className="num">{formatLKR2(schedule.total.paymentsInMonth)}</th>
            <th className="num">{formatLKR2(schedule.total.taxKept)}</th>
            <th />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
