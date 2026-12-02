'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { CompanyHealth } from '@/lib/coreguard-health';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { SelectField } from '@/components/ui/select-field';
import { SearchField } from '@/components/ui/text-field';
import { STATUS_ORDER, findingCounts, statusWord } from '@/lib/coreguard-labels';
import { shortDateTime } from '@/lib/platform-labels';

const PAGE_SIZE = 10;

/** Every company's status, worst first. */
export function CoreguardCompanies({ rows }: { rows: CompanyHealth[] }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => (status === 'all' || r.status === status) && r.name.toLowerCase().includes(q))
      .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
  }, [rows, query, status]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  return (
    <section className="ux-card" aria-label="Companies">
      <div className="ux-card-head">
        <h2>Companies</h2>
        <span>{rows.length} in total</span>
      </div>
      {rows.length > PAGE_SIZE ? (
        <div className="ux-card-body">
          <div className="cr-filters is-single">
            <SearchField
              id="cg-search"
              label="Search companies"
              value={query}
              onChange={(v) => {
                setQuery(v);
                setPage(1);
              }}
              placeholder="Search by name"
              className="cr-search"
            />
            <SelectField
              id="cg-status"
              label="Status"
              value={status}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
              options={[{ value: 'all', label: 'Any status' }, ...STATUS_ORDER.map((s) => ({ value: s, label: statusWord(s).label }))]}
            />
          </div>
        </div>
      ) : null}
      {shown.length === 0 ? (
        <div className="ux-empty cr-empty">
          <h2>No companies found</h2>
          <p>{rows.length ? 'Try a different name, or choose any status.' : 'Companies appear here after they are created.'}</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table cg-table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Status</th>
                <th>Last complete check</th>
                <th>Open findings</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const word = statusWord(row.status);
                return (
                  <tr key={row.id}>
                    <td>
                      <Link className="cr-name" href={`/control-room/health-check/companies/${row.id}`}>
                        {row.name}
                      </Link>
                    </td>
                    <td>
                      <span title={word.meaning}>
                        <Badge tone={word.tone}>{word.label}</Badge>
                      </span>
                    </td>
                    <td className="cr-when">{row.lastCompleteAt ? shortDateTime(row.lastCompleteAt) : 'Never'}</td>
                    <td>{findingCounts(row)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 ? (
        <div className="cr-pager">
          <span>
            {filtered.length} companies · page {current} of {pages}
          </span>
          <div className="cluster" style={{ gap: 8 }}>
            <Button disabled={current <= 1} onClick={() => setPage(current - 1)}>
              Previous
            </Button>
            <Button disabled={current >= pages} onClick={() => setPage(current + 1)}>
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
