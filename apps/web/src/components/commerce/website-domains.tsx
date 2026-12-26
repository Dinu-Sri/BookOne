'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { addWebsiteDomain, websiteDomainAction } from '@/app/actions/websites';
import type { EditorSite } from '@/components/commerce/website-editor';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { TextField } from '@/components/ui/text-field';

type Host = EditorSite['hosts'][number];

function CopyCell({ label, value }: { label: string; value: string }) {
  return (
    <td>
      <span className="site-copy">
        <code>{value}</code>
        <Button
          variant="ghost"
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() =>
            void navigator.clipboard.writeText(value).then(
              () => pushStatusToast({ kind: 'success', message: `${label} copied.` }),
              () => pushStatusToast({ kind: 'error', message: 'Could not copy. Select the text and copy it.' }),
            )
          }
        >
          Copy
        </Button>
      </span>
    </td>
  );
}

function badge(h: Host, live: boolean) {
  if (h.status === 'pending') return <Badge tone="warning">Waiting for DNS</Badge>;
  if (h.status === 'failed') return <Badge tone="danger">Not working</Badge>;
  return live ? <Badge tone="success">Open</Badge> : <Badge tone="neutral">Opens when published</Badge>;
}

/** The website's addresses: BookOne's own and the brand's (design 5.2, release R3). `on` is false while this server has no own domains. */
export function DomainsPanel({ site, target, on, canWrite }: { site: EditorSite; target: string; on: boolean; canWrite: boolean }) {
  const router = useRouter();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const shown = site.hosts.filter((h) => h.status !== 'removed');
  const open = canWrite && site.status !== 'closed';
  const waiting = shown.filter((h) => h.kind === 'custom' && h.status !== 'active');

  function add(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    void withFormPending(async () => {
      const r = await addWebsiteDomain(site.id, typed);
      if (!r.ok) return setError(r.error);
      setTyped('');
      pushStatusToast({ kind: 'success', message: `${r.host} added. Now add its DNS records.` });
      router.refresh();
    });
  }
  async function act(h: Host, action: 'check' | 'main' | 'remove') {
    if (action === 'remove' && !(await askConfirm({ title: `Remove ${h.host}?`, message: 'The shop stops opening at this address. Its BookOne address keeps working.', confirmLabel: 'Remove address', tone: 'danger' }))) return;
    await withFormPending(async () => {
      const r = await websiteDomainAction(site.id, h.id, action);
      pushStatusToast(r.ok ? { kind: 'success', message: r.message } : { kind: 'error', message: r.error });
      router.refresh();
    });
  }

  return (
    <>
      <section className="ux-card" aria-label="Domains">
        <div className="ux-card-head">
          <h2>Addresses</h2>
          <span>Every address opens the same shop; shoppers and search engines are led to the main one</span>
        </div>
        <div className="ux-card-body">
          {shown.length === 0 ? (
            <p className="ux-empty">This website is closed, so its address was released.</p>
          ) : (
            <div className="table-wrap">
              <table className="table site-table">
                <thead>
                  <tr>
                    <th>Address</th>
                    <th>Kind</th>
                    <th>Status</th>
                    {open ? <th aria-label="Actions" /> : null}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((h) => (
                    <tr key={h.id}>
                      <td className="site-host">
                        <strong>{h.host}</strong>
                        {h.primary ? <span className="site-sub">Main address</span> : null}
                      </td>
                      <td>{h.kind === 'subdomain' ? 'BookOne address' : 'Own address'}</td>
                      <td>{badge(h, site.status === 'live')}</td>
                      {open ? (
                        <td className="site-row-actions">
                          {!h.primary && h.status === 'active' ? (
                            <Button variant="ghost" type="button" onClick={() => void act(h, 'main')}>
                              Make main address
                            </Button>
                          ) : null}
                          {h.kind === 'custom' ? (
                            <Button variant="ghost" type="button" onClick={() => void act(h, 'remove')}>
                              Remove
                            </Button>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {waiting.map((h) => (
        <section className="ux-card" key={h.id} aria-label={`DNS records of ${h.host}`}>
          <div className="ux-card-head">
            <h2>Connect {h.host}</h2>
            <span>Add these records where the domain’s DNS is managed</span>
          </div>
          <div className="ux-card-body">
            <div className="table-wrap">
              <table className="table site-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Name</th>
                    <th>Value</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>CNAME</td>
                    <CopyCell label="Name" value={h.host} />
                    <CopyCell label="Value" value={target} />
                  </tr>
                  {h.verify ? (
                    <tr>
                      <td>TXT</td>
                      <CopyCell label="Name" value={h.verify.name} />
                      <CopyCell label="Value" value={h.verify.value} />
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="site-muted" role="status">
              {h.note ?? 'BookOne looks every few minutes.'} {h.checkedAt ? `Last checked ${new Date(h.checkedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' })}.` : ''}
            </p>
            {open ? (
              <div className="site-links">
                <Button variant="secondary" type="button" onClick={() => void act(h, 'check')}>
                  Check now
                </Button>
              </div>
            ) : null}
          </div>
        </section>
      ))}

      {open ? (
        <section className="ux-card" aria-label="Add your own address">
          <div className="ux-card-head">
            <h2>Your own address</h2>
            <span>Sell at an address of your own domain, such as www.yourbrand.lk</span>
          </div>
          <div className="ux-card-body">
            {on ? (
              <form onSubmit={add} className="site-domain-form">
                <TextField id="own-domain" label="Address" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={300} placeholder="www.yourbrand.lk" error={error || undefined} autoCapitalize="none" autoComplete="off" spellCheck={false} />
                <Button variant="primary" type="submit" disabled={!typed.trim()}>
                  Add address
                </Button>
              </form>
            ) : (
              <p className="ux-empty">Own addresses are not switched on for this server yet. The BookOne address keeps working.</p>
            )}
          </div>
        </section>
      ) : null}
    </>
  );
}
