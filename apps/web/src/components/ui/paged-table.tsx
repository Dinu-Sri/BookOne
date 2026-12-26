'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/bookone-ui';

const PAGE_SIZE = 10;

/**
 * A server-built table shown 10 rows a page (LIST_TABLE_UX_GUIDE §F) so long schedules do not scroll the screen.
 * `startAt` opens the page holding that row (for example the next month to come).
 */
export function PagedTable({ head, rows, startAt = 0, className = 'table asset-table', extra, empty }: { head: ReactNode; rows: ReactNode[]; startAt?: number; className?: string; extra?: ReactNode; /** Said in the table when a filter finds nothing. */ empty?: string }) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const [page, setPage] = useState(Math.min(pages, Math.floor(Math.max(0, startAt) / PAGE_SIZE) + 1));
  const safe = Math.min(page, pages);
  return (
    <>
      <div className="table-wrap">
        <table className={className}>
          <thead>{head}</thead>
          <tbody>
            {rows.length || !empty ? (
              rows.slice((safe - 1) * PAGE_SIZE, safe * PAGE_SIZE)
            ) : (
              <tr>
                <td colSpan={99}>{empty}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager total={rows.length} page={safe} setPage={setPage} extra={extra} />
    </>
  );
}

/** The standard list pager (LIST_TABLE_UX_GUIDE §F): "{n} total · page X of Y", Previous and Next. */
export function Pager({ total, page, setPage, extra }: { total: number; page: number; setPage: (p: number) => void; extra?: ReactNode }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="party-pagination">
      <span>
        {total} total
        {total > PAGE_SIZE ? ` · page ${page} of ${pages}` : ''}
        {extra}
      </span>
      {total > PAGE_SIZE ? (
        <div className="party-pagination-actions">
          <Button variant="secondary" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button variant="secondary" type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}
