'use client';

import { useState } from 'react';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { day } from '@/components/support/use-write';
import type { ClientHealth } from '@/lib/support-health';

const SUBSCRIPTION: Record<string, string> = {
  trial: 'Trial',
  active: 'Paid',
  past_due: 'Bill is late',
  read_only: 'Read-only',
  paused: 'Paused',
  suspended: 'Closed',
  cancelled: 'Cancelled',
  complimentary: 'Complimentary',
  none: 'No plan',
};
const ACCESS: Record<string, string> = { full: 'Full', read_only: 'Read-only', suspended: 'Closed' };
const SETUP = [
  ['companyDetails', 'Company details'],
  ['openingBalances', 'Opening balances'],
  ['firstInvoice', 'First invoice'],
  ['bankReconciliation', 'Bank reconciliation'],
] as const;

/** Partner Hub → Clients → Client health (docs/PARTNER_PROGRAMME_DESIGN.md 10.5): who needs a call, from counts and dates only. */
export function ClientHealthList({ rows }: { rows: ClientHealth[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const shown = rows.find((r) => r.tenantId === open) ?? null;
  if (rows.length === 0) return null;
  const setupDone = (r: ClientHealth) => SETUP.filter(([k]) => r.setup[k]).length;
  return (
    <section className="ux-card" aria-label="Client health">
      <div className="ux-card-head">
        <h2>Client health</h2>
        <span>Counts and dates only, never what is in the books</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 16 }}>
        <PagedTable
          head={
            <tr>
              <th>Company</th>
              <th>Health</th>
              <th>Plan</th>
              <th className="td-num">Open tickets</th>
              <th aria-label="Actions" />
            </tr>
          }
          rows={rows.map((r) => (
            <tr key={r.tenantId}>
              <td className="asset-wrap">{r.name}</td>
              <td className="asset-wrap">
                <Badge tone={r.tone}>{r.label}</Badge>
                {r.reasons.length ? <div className="muted-line">{r.reasons.slice(0, 2).join(' · ')}{r.reasons.length > 2 ? ` · ${r.reasons.length - 2} more` : ''}</div> : null}
              </td>
              <td className="billing-nowrap">{SUBSCRIPTION[r.subscription] ?? r.subscription}</td>
              <td className="td-num">{r.tickets.open}</td>
              <td className="hub-row-actions">
                <Button variant="ghost" type="button" aria-expanded={open === r.tenantId} onClick={() => setOpen(open === r.tenantId ? null : r.tenantId)}>
                  {open === r.tenantId ? 'Close' : 'Details'}
                </Button>
              </td>
            </tr>
          ))}
        />
        {shown ? (
          <section aria-label={`Health of ${shown.name}`} className="stack" style={{ gap: 12 }}>
            <strong>{shown.name}</strong>
            {shown.reasons.length ? <p>{shown.reasons.join('. ')}.</p> : <p className="muted-line">Nothing needs you.</p>}
            <dl className="support-health">
              <div>
                <dt>Plan</dt>
                <dd>
                  {SUBSCRIPTION[shown.subscription] ?? shown.subscription}
                  {shown.subscription === 'active' ? `, ${shown.period === 'year' ? 'yearly' : 'monthly'}` : ''}
                </dd>
              </div>
              <div>
                <dt>{shown.trialEndsAt ? 'Trial ends' : 'Renews'}</dt>
                <dd>{day(shown.trialEndsAt ?? shown.renewsOn)}</dd>
              </div>
              <div>
                <dt>Add-ons</dt>
                <dd>{shown.addOns.join(', ') || 'None'}</dd>
              </div>
              <div>
                <dt>Use of the books</dt>
                <dd>{ACCESS[shown.access] ?? shown.access}</dd>
              </div>
              <div>
                <dt>AI credits used this month</dt>
                <dd>{shown.aiUsedPct === null ? '—' : `${shown.aiUsedPct} %`}</dd>
              </div>
              <div>
                <dt>People who worked, 7 and 30 days</dt>
                <dd>
                  {shown.people.week} and {shown.people.month}
                </dd>
              </div>
              <div>
                <dt>Documents, 7 and 30 days</dt>
                <dd>
                  {shown.documents.week} and {shown.documents.month}
                </dd>
              </div>
              <div>
                <dt>Checks failing</dt>
                <dd>
                  {shown.findings.critical + shown.findings.high + shown.findings.other === 0
                    ? 'None'
                    : [
                        shown.findings.critical ? `${shown.findings.critical} critical` : '',
                        shown.findings.high ? `${shown.findings.high} important` : '',
                        shown.findings.other ? `${shown.findings.other} minor` : '',
                      ]
                        .filter(Boolean)
                        .join(', ')}
                </dd>
              </div>
              <div>
                <dt>Tickets</dt>
                <dd>
                  {shown.tickets.open} open, {shown.tickets.late} late
                </dd>
              </div>
              <div className="is-wide">
                <dt>
                  Set-up, {setupDone(shown)} of {SETUP.length}
                </dt>
                <dd>
                  {SETUP.map(([k, label]) => (
                    <Badge key={k} tone={shown.setup[k] ? 'success' : 'neutral'}>
                      {label}: {shown.setup[k] ? 'done' : 'not yet'}
                    </Badge>
                  ))}
                </dd>
              </div>
            </dl>
          </section>
        ) : null}
      </div>
    </section>
  );
}
