'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { resolveWebsitePayment, saveWebsiteCards } from '@/app/actions/websites';
import type { EditorSite } from '@/components/commerce/website-editor';
import { pushStatusToast } from '@/components/layout/status-toast';
import { formatLKR2 } from '@/components/module/list-page';
import { askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';

/** Card payments through the brand's own PayHere account (design 5.6, release R4), and the payments that need a person. */
export function CardPayments({ site, canWrite }: { site: EditorSite; canWrite: boolean }) {
  const router = useRouter();
  const { saved, channels, issues } = site.card;
  const [v, setV] = useState({ on: saved?.enabled ? '1' : '0', merchantId: saved?.merchantId ?? '', secret: '', mode: saved && !saved.sandbox ? 'live' : 'test', channelId: saved?.channelId ?? channels.find((c) => /payhere/i.test(c.name))?.id ?? '' });
  const [error, setError] = useState('');
  const locked = !canWrite || site.status === 'closed';
  const set = (part: Partial<typeof v>) => setV((x) => ({ ...x, ...part }));
  const on = v.on === '1';
  const host = site.hosts.find((h) => h.primary && h.status !== 'removed')?.host;

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    void withFormPending(async () => {
      const r = await saveWebsiteCards(site.id, { enabled: on, merchantId: v.merchantId, secret: v.secret, sandbox: v.mode !== 'live', channelId: v.channelId });
      if (!r.ok) return setError(r.error);
      set({ secret: '', channelId: r.channelId });
      pushStatusToast({ kind: 'success', message: on ? 'Card payments are on.' : 'Card payments are off.' });
      router.refresh();
    });
  }
  async function done(id: string, order: string) {
    const note = await askText({ title: `Mark the payment of ${order} done`, message: 'Do this after the money is given back in PayHere, or the chargeback is recorded.', label: 'What was done', confirmLabel: 'Mark done' });
    if (!note?.trim()) return;
    await withFormPending(async () => {
      const r = await resolveWebsitePayment(site.id, id, note);
      pushStatusToast(r.ok ? { kind: 'success', message: 'Marked done.' } : { kind: 'error', message: r.error });
      router.refresh();
    });
  }

  return (
    <>
      <form className="ux-card" onSubmit={save} aria-label="Card payments">
        <div className="ux-card-head">
          <h2>Card payments</h2>
          <span>{saved ? (saved.enabled ? (saved.sandbox ? 'On, test mode' : 'On') : 'Off') : 'Through your own PayHere merchant account'}</span>
        </div>
        <div className="ux-card-body site-grid">
          <SelectField id="card-on" label="Pay by card" value={v.on} onChange={(x) => set({ on: x })} options={[{ value: '1', label: 'On' }, { value: '0', label: 'Off' }]} disabled={locked} />
          {on || saved ? (
            <>
              <TextField id="card-merchant" label="Merchant ID" value={v.merchantId} onChange={(e) => set({ merchantId: e.target.value })} maxLength={20} inputMode="numeric" autoComplete="off" disabled={locked} required />
              <TextField
                id="card-secret"
                label="Merchant secret"
                type="password"
                value={v.secret}
                onChange={(e) => set({ secret: e.target.value })}
                maxLength={200}
                autoComplete="new-password"
                placeholder={saved ? `Saved, ends in ${saved.secretTail}` : undefined}
                help={`Made in PayHere → Integrations for ${host ?? 'this website’s address'}. Kept encrypted; nobody can read it back.`}
                disabled={locked}
                required={!saved}
              />
              <SelectField
                id="card-mode"
                label="Account"
                value={v.mode}
                onChange={(x) => set({ mode: x })}
                options={[
                  { value: 'test', label: 'Test (PayHere sandbox)' },
                  { value: 'live', label: 'Live, real money' },
                ]}
                help={v.mode === 'test' ? 'Test payments never reach the books.' : undefined}
                disabled={locked}
              />
              <SelectField
                id="card-channel"
                label="Card money waits in"
                value={v.channelId}
                onChange={(x) => set({ channelId: x })}
                options={[...channels.map((c) => ({ value: c.id, label: `${c.name} (${c.clearing})` })), { value: '', label: 'A new PayHere clearing account' }]}
                help="Until PayHere pays it to your bank. Enter that in Payouts."
                disabled={locked}
              />
            </>
          ) : null}
        </div>
        {error ? (
          <p className="field-error ux-card-body" role="alert">
            {error}
          </p>
        ) : null}
        {locked ? null : (
          <div className="ux-card-foot">
            <Button variant="secondary" type="submit" disabled={!on && !saved}>
              Save card payments
            </Button>
          </div>
        )}
      </form>

      {issues.length ? (
        <section className="ux-card" aria-label="Card payments to look at">
          <div className="ux-card-head">
            <h2>
              Card payments to look at <Badge tone="warning">{issues.length}</Badge>
            </h2>
            <Link href="/ecommerce/payouts">Payouts</Link>
          </div>
          <PagedTable
            className="table site-table"
            head={
              <tr>
                <th>Order</th>
                <th>What happened</th>
                <th>What to do</th>
                <th className="num">Amount</th>
                {locked ? null : <th aria-label="Actions" />}
              </tr>
            }
            rows={issues.map((i) => (
              <tr key={i.id}>
                <td>
                  <Link href={`/ecommerce/orders?connection=${encodeURIComponent(site.connection.id)}&q=${encodeURIComponent(i.order)}`}>{i.order}</Link>
                  <span className="site-sub">PayHere {i.ref}</span>
                </td>
                <td>{i.what}</td>
                <td>{i.fix}</td>
                <td className="num">{i.currency === 'LKR' ? formatLKR2(Number(i.amount)) : `${i.currency} ${i.amount}`}</td>
                {locked ? null : (
                  <td className="site-row-actions">
                    {i.kind === 'held' ? null : (
                      <Button variant="ghost" type="button" onClick={() => void done(i.id, i.order)}>
                        Mark done
                      </Button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          />
        </section>
      ) : null}
    </>
  );
}
