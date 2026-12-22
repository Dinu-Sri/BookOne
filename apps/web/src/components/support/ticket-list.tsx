'use client';

import Link from 'next/link';
import { TICKET_CATEGORY, TICKET_PRIORITY, ticketStatus } from '@bookone/partners';
import { Badge } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { dayTime } from '@/components/support/use-write';
import type { TicketRow } from '@/lib/support-tickets';

export type TicketSide = 'company' | 'partner' | 'bookone';

/** The time a ticket is held to: the first answer while nobody answered, then the fix. */
export function DueText({ t }: { t: Pick<TicketRow, 'dueAt' | 'dueKind' | 'overdue'> }) {
  if (!t.dueAt) return <span className="muted-line">—</span>;
  return (
    <span className={t.overdue ? 'support-late' : undefined}>
      {t.dueKind === 'first' ? 'Answer' : 'Fix'} {t.overdue ? 'was due' : 'by'} {dayTime(t.dueAt)}
    </span>
  );
}

export function TicketTable({ rows, side, base }: { rows: TicketRow[]; side: TicketSide; base: string }) {
  return (
    <PagedTable
      head={
        <tr>
          <th>Ticket</th>
          <th>{side === 'company' ? 'Helped by' : 'Company'}</th>
          <th>Priority</th>
          <th>Next</th>
          <th>Status</th>
        </tr>
      }
      rows={rows.map((t) => {
        const status = ticketStatus(t.status, side);
        return (
          <tr key={t.id}>
            <td className="asset-wrap">
              <Link href={`${base}/${t.id}`}>
                {t.number} {t.subject}
              </Link>
              <div className="muted-line">
                {TICKET_CATEGORY[t.category] ?? t.category} · {dayTime(t.createdAt)}
              </div>
            </td>
            <td className="asset-wrap">
              {side === 'company' ? (t.handler === 'bookone' ? 'BookOne' : t.partnerName) : t.tenantName}
              {side === 'bookone' ? <div className="muted-line">{t.partnerName ?? 'No support partner'}</div> : null}
            </td>
            <td>
              <Badge tone={TICKET_PRIORITY[t.priority]?.tone ?? 'neutral'}>{TICKET_PRIORITY[t.priority]?.label ?? t.priority}</Badge>
            </td>
            <td className="billing-nowrap">
              <DueText t={t} />
            </td>
            <td>
              <Badge tone={status.tone}>{status.label}</Badge>
            </td>
          </tr>
        );
      })}
    />
  );
}
