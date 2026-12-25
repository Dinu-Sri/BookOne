'use client';

import Link from 'next/link';
import { orderStatus, orderTurn, type ServiceSide } from '@bookone/partners';
import { day } from '@/components/support/use-write';
import { Badge } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { formatPriceText } from '@/lib/billing-words';
import type { OrderRow } from '@/lib/service-orders';

export const ORDER_BASE: Record<ServiceSide, string> = { customer: '/services/orders', provider: '/hub/services/orders', bookone: '/control-room/marketplace/orders' };

/** Orders of the services marketplace, for the side that reads them. */
export function OrderTable({ rows, side, none }: { rows: OrderRow[]; side: ServiceSide; none: string }) {
  if (rows.length === 0) return <p className="muted-line">{none}</p>;
  return (
    <PagedTable
      head={
        <tr>
          <th>Order</th>
          <th>{side === 'customer' ? 'Provider' : 'Company'}</th>
          <th>Placed</th>
          <th className="th-num">Total</th>
          <th>Status</th>
        </tr>
      }
      rows={rows.map((o) => {
        const status = orderStatus(o.status, side);
        return (
          <tr key={o.id}>
            <td className="asset-wrap">
              <Link href={`${ORDER_BASE[side]}/${o.id}`}>
                {o.number} {o.title}
              </Link>
              <div className="muted-line">{o.category}</div>
            </td>
            <td className="asset-wrap">
              {side === 'customer' ? o.provider : o.company}
              {side === 'bookone' ? <div className="muted-line">{o.provider}</div> : null}
            </td>
            <td className="billing-nowrap">{day(o.placedAt)}</td>
            <td className="td-num billing-nowrap">{o.total ? formatPriceText(o.total) : '—'}</td>
            <td>
              <Badge tone={status.tone}>{status.label}</Badge>
              {o.dispute ? <div className="support-late">Dispute</div> : o.cancelAsked && orderTurn(o.status) ? <div className="muted-line">Cancel asked</div> : null}
            </td>
          </tr>
        );
      })}
    />
  );
}
