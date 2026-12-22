'use client';

import { useState } from 'react';
import { SUPPORT_LINK_STATUS } from '@bookone/partners';
import { answerLinkAction, chooseSupportPartnerAction, keepSupportPartnerAction, leaveLinkAction, withdrawLinkAction } from '@/app/actions/support';
import { day, useSupportWrite } from '@/components/support/use-write';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import type { DirectoryPartner, SupportLink } from '@/lib/support-links';

/** Company → Support partner (docs/PARTNER_PROGRAMME_DESIGN.md 10.2, 10.7): who helps this company, invitations, and choosing. */
export function SupportPartnerScreen({ links, directory, canWrite }: { links: SupportLink[]; directory: DirectoryPartner[]; canWrite: boolean }) {
  const { write, busy } = useSupportWrite();
  const [language, setLanguage] = useState('');
  const current = links.find((l) => l.status === 'active') ?? null;
  const planned = links.find((l) => l.status === 'scheduled') ?? null;
  const invitations = links.filter((l) => l.status === 'proposed' && l.proposedByKind === 'partner');
  const asked = links.filter((l) => l.status === 'proposed' && l.proposedByKind === 'company');
  const past = links.filter((l) => ['declined', 'withdrawn', 'lapsed', 'ended'].includes(l.status));
  const busyWith = new Set(links.filter((l) => ['proposed', 'scheduled', 'active'].includes(l.status)).map((l) => l.partnerId));
  const shown = directory.filter((p) => !language || p.languages.includes(language));

  async function choose(p: DirectoryPartner) {
    const ok = await askConfirm({
      title: `Ask ${p.name} to support you?`,
      message: current
        ? `It takes over from ${current.partnerName} at your next billing period, once it accepts.`
        : 'Once it accepts, your tickets go to it first. It sees your books only if you give it access.',
      confirmLabel: 'Ask',
    });
    if (ok) await write(chooseSupportPartnerAction, { partnerId: p.id, note: '' });
  }
  async function leave() {
    if (!current) return;
    const reason = await askText({
      title: `Stop with ${current.partnerName}?`,
      message: 'BookOne support answers your tickets after that. If you pay for a plan, it ends with this billing period. Access you gave it for support ends too.',
      label: 'Why',
      confirmLabel: 'Stop',
      tone: 'danger',
    });
    if (reason !== null) await write(leaveLinkAction, { linkId: current.id, reason });
  }

  return (
    <ScreenTabs
      label="Support partner"
      head={
        <div className="screen-head">
          <strong>Support partner</strong>
          <span className="muted-line">A BookOne partner near you that answers your questions first</span>
        </div>
      }
      tabs={[
        { id: 'now', label: 'Now', count: invitations.length || undefined, tone: invitations.length ? 'warning' : undefined },
        { id: 'find', label: 'Find a partner' },
        { id: 'past', label: 'Past', count: past.length || undefined },
      ]}
      panels={{
        now: (
          <div className="stack" style={{ gap: 16 }}>
            <section className="ux-card" aria-label="Who helps you">
              <div className="ux-card-head">
                <h2>{current ? current.partnerName : 'BookOne support'}</h2>
                <span>{current ? `Since ${day(current.startsOn)}` : 'You have no support partner, so BookOne answers your tickets'}</span>
              </div>
              {current ? (
                <div className="ux-card-body stack" style={{ gap: 12 }}>
                  <p>
                    {current.endsOn
                      ? `Stops on ${day(current.endsOn)}. ${planned ? `${planned.partnerName} starts that day.` : 'BookOne support answers your tickets after that.'}`
                      : 'Answers your tickets first and passes to BookOne what it cannot solve. It sees your books only while you give it access.'}
                  </p>
                  <p className="muted-line">
                    Without access it sees only this about your company: your BookOne plan and when it renews, whether your set-up is finished, how many people worked and how many documents were made lately, how much of
                    your AI credits is used, how many of BookOne&apos;s checks fail, and your open tickets. Never an amount, a name or a document.
                  </p>
                  {canWrite ? (
                    <div className="support-actions">
                      {current.endsOn ? (
                        <Button variant="secondary" type="button" disabled={busy} onClick={() => void write(keepSupportPartnerAction, {})}>
                          Keep {current.partnerName}
                        </Button>
                      ) : (
                        <Button variant="ghost" type="button" disabled={busy} onClick={() => void leave()}>
                          Stop
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
            {invitations.length + asked.length > 0 ? (
              <section className="ux-card" aria-label="Waiting for an answer">
                <div className="ux-card-head">
                  <h2>Waiting for an answer</h2>
                </div>
                <div className="ux-card-body">
                  <PagedTable
                    head={
                      <tr>
                        <th>Partner</th>
                        <th>Message</th>
                        <th>Since</th>
                        <th aria-label="Actions" />
                      </tr>
                    }
                    rows={[...invitations, ...asked].map((l) => (
                      <tr key={l.id}>
                        <td className="asset-wrap">
                          {l.partnerName}
                          <div className="muted-line">{l.proposedByKind === 'partner' ? 'Invites you' : 'You asked it'}</div>
                        </td>
                        <td className="asset-wrap">{l.note ?? '—'}</td>
                        <td className="billing-nowrap">{day(l.createdAt)}</td>
                        <td className="hub-row-actions">
                          {canWrite && l.proposedByKind === 'partner' ? (
                            <>
                              <Button
                                variant="secondary"
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void askConfirm({
                                    title: `Accept ${l.partnerName}?`,
                                    message: current ? `It takes over from ${current.partnerName} at your next billing period.` : 'Your tickets go to it first. It sees your books only if you give it access.',
                                    confirmLabel: 'Accept',
                                  }).then((ok) => (ok ? write(answerLinkAction, { linkId: l.id, accept: 'yes' }) : undefined))
                                }
                              >
                                Accept
                              </Button>
                              <Button variant="ghost" type="button" disabled={busy} onClick={() => void write(answerLinkAction, { linkId: l.id, accept: 'no' })}>
                                Decline
                              </Button>
                            </>
                          ) : null}
                          {canWrite && l.proposedByKind === 'company' ? (
                            <Button variant="ghost" type="button" disabled={busy} onClick={() => void write(withdrawLinkAction, { linkId: l.id })}>
                              Withdraw
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  />
                </div>
              </section>
            ) : null}
          </div>
        ),
        find: (
          <section className="ux-card" aria-label="Support partners">
            <div className="ux-card-head">
              <h2>Support partners</h2>
              <span>Checked by BookOne</span>
            </div>
            <div className="ux-card-body stack" style={{ gap: 12 }}>
              <div className="hub-grid">
                <SelectField id="sp-language" label="Speaks" value={language} onChange={setLanguage} options={[{ value: '', label: 'Any language' }, ...['English', 'Sinhala', 'Tamil'].map((l) => ({ value: l, label: l }))]} />
              </div>
              {shown.length === 0 ? (
                <p className="muted-line">No support partner is listed here yet. BookOne support answers your tickets.</p>
              ) : (
                <PagedTable
                  head={
                    <tr>
                      <th>Partner</th>
                      <th>Speaks</th>
                      <th>Knows</th>
                      <th>Rating</th>
                      <th aria-label="Actions" />
                    </tr>
                  }
                  rows={shown.map((p) => (
                    <tr key={p.id}>
                      <td className="asset-wrap">
                        {p.name} {p.district ? <span className="muted-line">· {p.district}</span> : null}
                        <div className="muted-line">{p.summary}</div>
                      </td>
                      <td className="asset-wrap">{p.languages.join(', ')}</td>
                      <td className="asset-wrap">{p.industries.join(', ') || '—'}</td>
                      <td className="billing-nowrap">{p.rating === null ? 'New' : `${p.rating} of 5 (${p.ratings})`}</td>
                      <td className="hub-row-actions">
                        {busyWith.has(p.id) ? (
                          <span className="muted-line">{p.id === current?.partnerId ? 'Your partner' : 'Waiting'}</span>
                        ) : canWrite ? (
                          <Button variant="secondary" type="button" disabled={busy} onClick={() => void choose(p)}>
                            Ask
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                />
              )}
            </div>
          </section>
        ),
        past: (
          <section className="ux-card" aria-label="Past support partners">
            <div className="ux-card-body">
              {past.length === 0 ? (
                <p className="muted-line">Nothing yet.</p>
              ) : (
                <PagedTable
                  head={
                    <tr>
                      <th>Partner</th>
                      <th>From</th>
                      <th>Status</th>
                      <th>Why</th>
                    </tr>
                  }
                  rows={past.map((l) => (
                    <tr key={l.id}>
                      <td className="asset-wrap">{l.partnerName}</td>
                      <td className="billing-nowrap">{day(l.startsOn ?? l.createdAt)}</td>
                      <td>
                        <Badge tone={SUPPORT_LINK_STATUS[l.status]?.tone ?? 'neutral'}>{SUPPORT_LINK_STATUS[l.status]?.label ?? l.status}</Badge>
                      </td>
                      <td className="asset-wrap">{l.endReason ?? '—'}</td>
                    </tr>
                  ))}
                />
              )}
            </div>
          </section>
        ),
      }}
    />
  );
}
