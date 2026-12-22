'use client';

import { useState } from 'react';
import { EMERGENCY_STATUS, TICKET_PRIORITY } from '@bookone/partners';
import { askEmergencyAction, decideEmergencyAction, endEmergencyAction, openAsBookOneAction, removeHolidayAction, saveHolidayAction, saveSupportSettingsAction } from '@/app/actions/support';
import { day, dayTime, useSupportWrite } from '@/components/support/use-write';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';
import type { EmergencyRow } from '@/lib/emergency-access';
import { REVIEW_OUTCOME } from '@/components/support/quality-panel';
import type { QualityReview } from '@/lib/support-share';
import type { ServiceRow, SupportSettings } from '@/lib/support-tickets';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const reviewOf = (r: QualityReview | undefined) =>
  r ? (
    <>
      <Badge tone={REVIEW_OUTCOME[r.outcome].tone}>{REVIEW_OUTCOME[r.outcome].label}</Badge>
      <div className="muted-line">Since {day(r.effectiveFrom)}</div>
    </>
  ) : (
    '—'
  );

/** Control Room → Support → Service levels: first answers on time and ratings by partner, last 90 days (design 10.5). */
export function ServiceLevels({ rows, reviews }: { rows: ServiceRow[]; reviews: QualityReview[] }) {
  const last = new Map(reviews.map((r) => [r.partnerId, r]));
  return (
    <section className="ux-card" aria-label="Service levels">
      <div className="ux-card-head">
        <h2>Last 90 days</h2>
        <span>By who had to answer first</span>
      </div>
      <div className="ux-card-body">
        {rows.length === 0 ? (
          <p className="muted-line">No tickets yet.</p>
        ) : (
          <PagedTable
            head={
              <tr>
                <th>Partner</th>
                <th className="td-num">Tickets</th>
                <th className="td-num">Open</th>
                <th className="td-num">Late</th>
                <th className="td-num">First answer on time</th>
                <th className="td-num">Rated 4 or 5</th>
                <th>Note</th>
                <th>Last review</th>
              </tr>
            }
            rows={rows.map((r) => (
              <tr key={r.partnerId ?? 'bookone'}>
                <td className="asset-wrap">{r.name}</td>
                <td className="td-num">{r.tickets}</td>
                <td className="td-num">{r.open}</td>
                <td className="td-num">{r.overdue}</td>
                <td className="td-num">{r.onTimePct === null ? '—' : `${r.onTimePct}%`}</td>
                <td className="td-num">{r.csatPct === null ? '—' : `${r.csatPct}% of ${r.ratings}`}</td>
                <td>{r.warning ? <Badge tone="warning">{r.warning}</Badge> : null}</td>
                <td>{reviewOf(last.get(r.partnerId ?? ''))}</td>
              </tr>
            ))}
          />
        )}
      </div>
    </section>
  );
}

/** Emergency access (design 8.6): ask, a second operator decides, open the books read-only, end it. */
export function EmergencyPanel({ rows, companies, me }: { rows: EmergencyRow[]; companies: { value: string; label: string }[]; me: string }) {
  const { write, busy } = useSupportWrite();
  const blank = { tenantId: '', reason: '', callerName: '', callerPhone: '', verifiedHow: '', hours: '4' };
  const [v, setV] = useState(blank);
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  async function decide(r: EmergencyRow, decision: 'approve' | 'decline' | 'cancel') {
    if (decision === 'approve') {
      const ok = await askConfirm({
        title: `Open ${r.tenantName}'s books?`,
        message: `${r.requestedByName} can look, not change anything, for ${r.hours} hours. The company's owners and admins are told now and at every sign-in until they say they saw it.`,
        confirmLabel: 'Approve',
        tone: 'warning',
      });
      if (ok) await write(decideEmergencyAction, { requestId: r.id, decision, note: '' });
      return;
    }
    const note = await askText({ title: decision === 'decline' ? 'Decline this request?' : 'Cancel your request?', label: 'Why', confirmLabel: decision === 'decline' ? 'Decline' : 'Cancel request', cancelLabel: 'Back' });
    if (note !== null) await write(decideEmergencyAction, { requestId: r.id, decision, note });
  }
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="ux-card" aria-label="Emergency requests">
        <div className="ux-card-head">
          <h2>Requests</h2>
          <span>Two operators, read only, 24 hours at most</span>
        </div>
        <div className="ux-card-body">
          {rows.length === 0 ? (
            <p className="muted-line">Never used.</p>
          ) : (
            <PagedTable
              head={
                <tr>
                  <th>Company</th>
                  <th>Why</th>
                  <th>Caller</th>
                  <th>Asked</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              }
              rows={rows.map((r) => (
                <tr key={r.id}>
                  <td className="asset-wrap">{r.tenantName}</td>
                  <td className="asset-wrap">{r.reason}</td>
                  <td className="asset-wrap">
                    {r.caller}
                    <div className="muted-line">{r.verifiedHow}</div>
                  </td>
                  <td className="asset-wrap">
                    {dayTime(r.createdAt)}
                    <div className="muted-line">
                      {r.requestedByName}, {r.hours} hours
                    </div>
                  </td>
                  <td className="asset-wrap">
                    <Badge tone={EMERGENCY_STATUS[r.status]?.tone ?? 'neutral'}>{EMERGENCY_STATUS[r.status]?.label ?? r.status}</Badge>
                    {r.decidedByName ? <div className="muted-line">{r.decidedByName}</div> : null}
                    {r.status === 'approved' ? <div className="muted-line">{r.live ? `Until ${dayTime(r.endsAt)}` : 'Ended'}</div> : null}
                  </td>
                  <td className="hub-row-actions">
                    {r.status === 'requested' && r.requestedBy !== me ? (
                      <>
                        <Button variant="secondary" type="button" disabled={busy} onClick={() => void decide(r, 'approve')}>
                          Approve
                        </Button>
                        <Button variant="ghost" type="button" disabled={busy} onClick={() => void decide(r, 'decline')}>
                          Decline
                        </Button>
                      </>
                    ) : null}
                    {r.status === 'requested' && r.requestedBy === me ? (
                      <Button variant="ghost" type="button" disabled={busy} onClick={() => void decide(r, 'cancel')}>
                        Cancel
                      </Button>
                    ) : null}
                    {r.live && r.requestedBy === me ? (
                      <Button variant="secondary" type="button" disabled={busy} onClick={() => void write(openAsBookOneAction, { grantId: r.grantId ?? '' })}>
                        Open books
                      </Button>
                    ) : null}
                    {r.live ? (
                      <Button variant="ghost" type="button" disabled={busy} onClick={() => void write(endEmergencyAction, { requestId: r.id })}>
                        End
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            />
          )}
        </div>
      </section>
      <form
        className="ux-card support-form"
        aria-label="Ask for emergency access"
        onSubmit={(e) => {
          e.preventDefault();
          void write(askEmergencyAction, v, () => setV(blank));
        }}
      >
        <div className="ux-card-head">
          <h2>Ask for emergency access</h2>
          <span>Only when nobody at the company can sign in to approve</span>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <div className="hub-grid">
            <SelectField id="em-company" label="Company" value={v.tenantId} onChange={(x) => setV({ ...v, tenantId: x })} options={companies} searchable placeholder="Choose the company" />
            <SelectField id="em-hours" label="For" value={v.hours} onChange={(x) => setV({ ...v, hours: x })} options={['1', '4', '8', '24'].map((h) => ({ value: h, label: h === '1' ? '1 hour' : `${h} hours` }))} />
            <TextField id="em-caller" label="Who called" value={v.callerName} onChange={set('callerName')} maxLength={200} />
            <TextField id="em-phone" label="Phone number" inputMode="tel" value={v.callerPhone} onChange={set('callerPhone')} maxLength={30} />
          </div>
          <TextField id="em-verified" label="How you checked who called" value={v.verifiedHow} onChange={set('verifiedHow')} maxLength={500} help="For example: called back on the number in Company Details, and they named the last invoice." />
          <TextAreaField id="em-reason" label="Why nobody at the company can approve it" value={v.reason} onChange={set('reason')} rows={3} maxLength={1000} help="The company reads this." />
          <div className="support-actions">
            <Button variant="primary" type="submit" disabled={busy || !v.tenantId || v.reason.trim().length < 10 || v.verifiedHow.trim().length < 10}>
              Ask a second operator
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}

/** Support hours, the times by priority (in working hours) and the holiday calendar (design 10.4). */
export function HoursPanel({ settings: s }: { settings: SupportSettings }) {
  const { write, busy } = useSupportWrite();
  const [v, setV] = useState<Record<string, string>>({
    dayStart: s.dayStart,
    dayEnd: s.dayEnd,
    closeDays: String(s.closeDays),
    reopenDays: String(s.reopenDays),
    proposalDays: String(s.proposalDays),
    ...Object.fromEntries(Object.entries(s.targets).flatMap(([p, t]) => [[`${p}First`, String(t.first / 60)], [`${p}Fix`, String(t.fix / 60)]])),
  });
  const [workdays, setWorkdays] = useState(s.workdays);
  const [holiday, setHoliday] = useState({ day: '', name: '' });
  const text = (id: string, label: string, help?: string) => (
    <TextField id={`h-${id}`} label={label} value={v[id] ?? ''} onChange={(e) => setV({ ...v, [id]: e.target.value })} inputMode="decimal" help={help} />
  );
  return (
    <div className="stack" style={{ gap: 16 }}>
      <form
        className="ux-card support-form"
        aria-label="Support hours"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData();
          for (const [k, x] of Object.entries(v)) fd.set(k, x);
          for (const d of workdays) fd.append('workdays', String(d));
          void write(saveSupportSettingsAction, fd);
        }}
      >
        <div className="ux-card-head">
          <h2>Support hours</h2>
          <span>Sri Lanka time. New tickets use them; open tickets keep their times</span>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <div className="support-times">
            {text('dayStart', 'From')}
            {text('dayEnd', 'To')}
          </div>
          <div className="support-checks" role="group" aria-label="Working days">
            {DAYS.map((name, i) => (
              <label key={name}>
                <input type="checkbox" checked={workdays.includes(i + 1)} onChange={(e) => setWorkdays(e.target.checked ? [...workdays, i + 1] : workdays.filter((x) => x !== i + 1))} /> {name}
              </label>
            ))}
          </div>
          {(['urgent', 'high', 'normal', 'low'] as const).map((p) => (
            <div key={p} className="support-times">
              {text(`${p}First`, `${TICKET_PRIORITY[p]!.label}: first answer`, 'Working hours')}
              {text(`${p}Fix`, `${TICKET_PRIORITY[p]!.label}: fixed`, 'Working hours')}
            </div>
          ))}
          <div className="support-times">
            {text('closeDays', 'Close resolved after', 'Days')}
            {text('reopenDays', 'Can open again for', 'Days')}
            {text('proposalDays', 'Invitations lapse after', 'Days')}
          </div>
          <div className="support-actions">
            <Button variant="primary" type="submit" disabled={busy}>
              Save
            </Button>
          </div>
        </div>
      </form>
      <section className="ux-card support-form" aria-label="Holidays">
        <div className="ux-card-head">
          <h2>Holidays</h2>
          <span>No support hours run on these days. Check them against the gazette each year</span>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          <form
            className="hub-upload"
            aria-label="Add a holiday"
            onSubmit={(e) => {
              e.preventDefault();
              void write(saveHolidayAction, holiday, () => setHoliday({ day: '', name: '' }));
            }}
          >
            <DateField id="holiday-day" label="Day" value={holiday.day} onChange={(d) => setHoliday({ ...holiday, day: d })} allowBlank />
            <TextField id="holiday-name" label="Holiday" value={holiday.name} onChange={(e) => setHoliday({ ...holiday, name: e.target.value })} maxLength={120} />
            <Button variant="secondary" type="submit" disabled={busy || !holiday.day || holiday.name.trim().length < 2}>
              Add
            </Button>
          </form>
          <PagedTable
            head={
              <tr>
                <th>Day</th>
                <th>Holiday</th>
                <th aria-label="Actions" />
              </tr>
            }
            rows={s.holidays.map((h) => (
              <tr key={h.day}>
                <td className="billing-nowrap">{day(h.day)}</td>
                <td className="asset-wrap">{h.name}</td>
                <td className="hub-row-actions">
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => void askConfirm({ title: `Remove ${h.name}?`, message: 'Support hours run on that day for new tickets.', confirmLabel: 'Remove', tone: 'danger' }).then((ok) => (ok ? write(removeHolidayAction, { day: h.day }) : undefined))}
                  >
                    Remove
                  </Button>
                </td>
              </tr>
            ))}
          />
        </div>
      </section>
    </div>
  );
}
