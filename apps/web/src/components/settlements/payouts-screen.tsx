'use client';

import Link from 'next/link';
import { useState } from 'react';
import { recordChargeback, saveSettlementChannel } from '@/app/actions/settlements';
import { pushStatusToast } from '@/components/layout/status-toast';
import { formatLKR2 } from '@/components/module/list-page';
import { day } from '@/components/support/use-write';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import { AmountField, TextField } from '@/components/ui/text-field';
import type { ChannelState, Payout, SettlementChannel } from '@/lib/settlements';
import { useOperationKey } from '@/lib/use-operation-key';
import { useRouter } from 'next/navigation';

export const PAYOUT_STATUS: Record<Payout['status'] | 'banked', { label: string; tone: 'success' | 'warning' | 'neutral' | 'info' }> = {
  draft: { label: 'Draft', tone: 'warning' },
  posted: { label: 'Posted', tone: 'info' },
  banked: { label: 'In the bank', tone: 'success' },
  reversed: { label: 'Undone', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};
export const payoutStatus = (p: Pick<Payout, 'status' | 'banked'>) => PAYOUT_STATUS[p.status === 'posted' && p.banked ? 'banked' : p.status];
export type AccountChoice = { code: string; name: string };

/** E-commerce → Payouts: what gateways and couriers still owe, the payouts they made, and how each one is set up. */
export function PayoutsScreen({ states, payouts, choices, canWrite, canSetUp, today }: { states: ChannelState[]; payouts: Payout[]; choices: { clearing: AccountChoice[]; fee: AccountChoice[]; bank: AccountChoice[] }; canWrite: boolean; canSetUp: boolean; today: string }) {
  const overdue = states.reduce((n, s) => n + s.overdue, 0);
  const active = states.filter((s) => s.channel.active);
  return (
    <ScreenTabs
      label="Payouts"
      tabs={[
        { id: 'awaiting', label: 'Awaiting', count: overdue, tone: 'warning' },
        { id: 'payouts', label: 'Payouts' },
        { id: 'channels', label: 'Channels' },
      ]}
      actions={
        canWrite && active.length ? (
          <Link href="/ecommerce/payouts/new">
            <Button variant="primary" type="button">
              New payout
            </Button>
          </Link>
        ) : null
      }
      panels={{
        awaiting: <Awaiting states={states} canWrite={canWrite} today={today} />,
        payouts: <Payouts payouts={payouts} states={states} />,
        channels: <Channels states={states} choices={choices} canSetUp={canSetUp} today={today} />,
      }}
    />
  );
}

function Awaiting({ states, canWrite, today }: { states: ChannelState[]; canWrite: boolean; today: string }) {
  const [taken, setTaken] = useState<SettlementChannel | null>(null);
  if (taken) return <ChargebackForm channel={taken} today={today} close={() => setTaken(null)} />;
  if (!states.length)
    return (
      <div className="ux-card ux-empty">
        <h2>No gateway or courier yet</h2>
        <p>Add one in the Channels tab. Then BookOne shows which paid orders the gateway or courier still owes you.</p>
      </div>
    );
  return (
    <section className="ux-card" aria-label="Awaiting">
      <PagedTable
        className="table stl-table"
        head={
          <tr>
            <th>Gateway or courier</th>
            <th className="num">Owed to you</th>
            <th className="num">Orders</th>
            <th>Oldest</th>
            <th>
              <span className="sr-only">Action</span>
            </th>
          </tr>
        }
        rows={states.map((s) => (
          <tr key={s.channel.id}>
            <td>
              <strong>{s.channel.name}</strong>
              <div className="pay-sub">
                {s.channel.clearing.name} ({s.channel.clearing.code})
              </div>
            </td>
            <td className="num">{formatLKR2(s.owed / 100)}</td>
            <td className="num">{s.items}</td>
            <td>
              {day(s.oldest)}
              {s.overdue ? (
                <div>
                  <Badge tone="warning">{s.overdue} late</Badge>
                </div>
              ) : null}
            </td>
            <td className="stl-row-actions">
              {canWrite && s.channel.active && s.channel.kind === 'gateway' ? (
                <Button variant="ghost" type="button" onClick={() => setTaken(s.channel)}>
                  Record chargeback
                </Button>
              ) : null}
              {canWrite && s.channel.active && s.items ? (
                <Link className="button secondary" href={`/ecommerce/payouts/new?channel=${s.channel.id}`}>
                  Enter payout
                </Link>
              ) : null}
            </td>
          </tr>
        ))}
      />
    </section>
  );
}

/** The customer's bank took a card payment back. The customer owes it again; it comes off the gateway's next payout. */
function ChargebackForm({ channel, today, close }: { channel: SettlementChannel; today: string; close: () => void }) {
  const router = useRouter();
  const [operationKey, renewKey] = useOperationKey();
  const [v, setV] = useState({ order: '', amount: '', date: today, reason: '' });
  const [error, setError] = useState('');
  const set = (part: Partial<typeof v>) => setV((x) => ({ ...x, ...part }));

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    void withFormPending(async () => {
      const r = await recordChargeback({ channelId: channel.id, order: v.order, amount: Number(v.amount.replace(/,/g, '') || 0), date: v.date, reason: v.reason, operationKey });
      if (!r.ok) {
        renewKey();
        return setError(r.error);
      }
      pushStatusToast({ kind: 'success', message: `Chargeback recorded as debit note ${r.documentNumber}.` });
      close();
      router.refresh();
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="Record chargeback">
      <div className="ux-card-head">
        <h2>Chargeback of {channel.name}</h2>
      </div>
      <div className="ux-card-body ux-form-grid pay-grid">
        <TextField id="cb-order" label="Order or invoice number" value={v.order} onChange={(e) => set({ order: e.target.value })} maxLength={80} required />
        <AmountField id="cb-amount" label="Amount taken back" value={v.amount} onChange={(e) => set({ amount: e.target.value })} required />
        <DateField id="cb-date" label="Taken back on" value={v.date} onChange={(date) => set({ date })} max={today} required />
        <TextField id="cb-reason" label="Reason" value={v.reason} onChange={(e) => set({ reason: e.target.value })} maxLength={200} help="The customer owes this amount again until you receive it or write it off." />
      </div>
      {error ? (
        <p className="field-error ux-card-body" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Button variant="secondary" type="button" onClick={close}>
          Cancel
        </Button>
        <Button variant="primary" type="submit">
          Record chargeback
        </Button>
      </div>
    </form>
  );
}

function Payouts({ payouts, states }: { payouts: Payout[]; states: ChannelState[] }) {
  const [q, setQ] = useState('');
  const [channel, setChannel] = useState('');
  const [status, setStatus] = useState('');
  const rows = payouts.filter((p) => (!channel || p.channelId === channel) && (!status || payoutStatus(p) === PAYOUT_STATUS[status as Payout['status']]) && (!q.trim() || `${p.reference} ${p.channelName}`.toLowerCase().includes(q.trim().toLowerCase())));
  if (!payouts.length)
    return (
      <div className="ux-card ux-empty">
        <h2>No payouts yet</h2>
        <p>When a gateway or courier pays you, enter the payout with its orders and its fee. BookOne then posts all of it as one entry.</p>
      </div>
    );
  return (
    <section className="ux-card" aria-label="Payouts">
      <div className="stl-filters">
        <TextField id="stl-search" label="Search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Payout number" />
        <SelectField id="stl-channel" label="Gateway or courier" value={channel} onChange={setChannel} options={[{ value: '', label: 'All' }, ...states.map((s) => ({ value: s.channel.id, label: s.channel.name }))]} />
        <SelectField id="stl-status" label="Status" value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, ...Object.entries(PAYOUT_STATUS).map(([value, s]) => ({ value, label: s.label }))]} />
      </div>
      <PagedTable
        key={`${q}|${channel}|${status}`}
        className="table stl-table"
        head={
          <tr>
            <th>Payout</th>
            <th>Received on</th>
            <th className="num">Orders</th>
            <th className="num">Fee</th>
            <th className="num">Bank received</th>
            <th>Status</th>
          </tr>
        }
        rows={rows.map((p) => (
          <tr key={p.id}>
            <td>
              <Link href={`/ecommerce/payouts/${p.id}`}>
                <strong>{p.reference}</strong>
              </Link>
              <div className="pay-sub">{p.channelName}</div>
            </td>
            <td>{day(p.settledOn)}</td>
            <td className="num">{formatLKR2((p.charges + p.cod - p.refunds - p.chargebacks) / 100)}</td>
            <td className="num">{formatLKR2((p.feeNet + p.feeVat) / 100)}</td>
            <td className="num">{formatLKR2(p.net / 100)}</td>
            <td>
              <Badge tone={payoutStatus(p).tone}>{payoutStatus(p).label}</Badge>
            </td>
          </tr>
        ))}
      />
    </section>
  );
}

function Channels({ states, choices, canSetUp, today }: { states: ChannelState[]; choices: Parameters<typeof PayoutsScreen>[0]['choices']; canSetUp: boolean; today: string }) {
  const [editing, setEditing] = useState<string | null>(null);
  if (editing !== null) return <ChannelForm channel={states.find((s) => s.channel.id === editing)?.channel ?? null} used={states.map((s) => s.channel.clearing.code)} choices={choices} today={today} close={() => setEditing(null)} />;
  return (
    <section className="ux-card" aria-label="Channels">
      <div className="ux-card-head">
        <h2>Gateways and couriers</h2>
        {canSetUp ? (
          <Button variant="secondary" type="button" onClick={() => setEditing('')}>
            Add channel
          </Button>
        ) : null}
      </div>
      <div className="ux-rows">
        {states.map(({ channel: c }) => (
          <div className="ux-row" key={c.id}>
            <div className="ux-row-text">
              <strong>{c.name}</strong>
              <span>
                {c.kind === 'courier' ? 'Courier, cash on delivery' : 'Payment gateway'} · {c.clearing.name} ({c.clearing.code}) · fee to {c.fee.name} · late after {c.overdueDays} days
              </span>
            </div>
            <div className="ux-row-side">
              {c.active ? null : <Badge>Off</Badge>}
              {canSetUp ? (
                <Button variant="secondary" type="button" onClick={() => setEditing(c.id)}>
                  Change
                </Button>
              ) : null}
            </div>
          </div>
        ))}
        {states.length ? null : <p className="ux-muted">Each gateway or courier needs its own clearing account, from 1201 to 1299.</p>}
      </div>
    </section>
  );
}

const DEFAULT_FEE = { gateway: '6600', courier: '6450' } as const;

function ChannelForm({ channel, used, choices, today, close }: { channel: SettlementChannel | null; used: string[]; choices: Parameters<typeof PayoutsScreen>[0]['choices']; today: string; close: () => void }) {
  const router = useRouter();
  const has = (code: string) => (choices.fee.some((a) => a.code === code) ? code : '');
  const [v, setV] = useState({
    kind: channel?.kind ?? ('gateway' as 'gateway' | 'courier'),
    name: channel?.name ?? '',
    clearingCode: channel?.clearing.code ?? '',
    feeCode: channel?.fee.code ?? has(DEFAULT_FEE.gateway),
    bankCode: channel?.bankCode ?? '',
    feeRate: channel?.feeRateBp == null ? '' : String(channel.feeRateBp / 100),
    feeVat: String((channel?.feeVatBp ?? 0) / 100),
    overdueDays: String(channel?.overdueDays ?? 7),
    startsOn: channel?.startsOn ?? today,
    active: channel?.active === false ? 'no' : 'yes',
  });
  const [error, setError] = useState('');
  const set = (part: Partial<typeof v>) => setV((x) => ({ ...x, ...part }));
  const list = (rows: AccountChoice[]) => rows.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }));
  const free = choices.clearing.filter((a) => a.code === channel?.clearing.code || !used.includes(a.code));

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    void withFormPending(async () => {
      const r = await saveSettlementChannel({
        id: channel?.id ?? null, kind: v.kind, name: v.name, clearingCode: v.clearingCode, feeCode: v.feeCode, bankCode: v.bankCode || null,
        feeRate: v.feeRate.trim() ? Number(v.feeRate) : null, feeVat: Number(v.feeVat || 0), overdueDays: Number(v.overdueDays), startsOn: v.startsOn, active: v.active === 'yes',
      });
      if (!r.ok) return setError(r.error);
      pushStatusToast({ kind: 'success', message: `${v.name.trim()} saved.` });
      close();
      router.refresh();
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label={channel ? `Change ${channel.name}` : 'Add channel'}>
      <div className="ux-card-head">
        <h2>{channel ? channel.name : 'Add a gateway or courier'}</h2>
      </div>
      <div className="ux-card-body ux-form-grid pay-grid">
        <SelectField id="ch-kind" label="Kind" value={v.kind} disabled={Boolean(channel)} disabledReason="The kind stays as it was added." onChange={(kind) => set({ kind: kind as 'gateway' | 'courier', feeCode: has(DEFAULT_FEE[kind as 'gateway' | 'courier']) || v.feeCode })} options={[{ value: 'gateway', label: 'Payment gateway' }, { value: 'courier', label: 'Courier, cash on delivery' }]} required />
        <TextField id="ch-name" label="Name" value={v.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} placeholder={v.kind === 'gateway' ? 'PayHere' : 'Domex'} required />
        <SelectField id="ch-clearing" label="Clearing account" value={v.clearingCode} onChange={(clearingCode) => set({ clearingCode })} options={list(free)} help="Paid orders wait here until the payout. One account for each gateway or courier." emptyReason="Add an account from 1201 to 1299 in Chart of accounts first." required />
        <SelectField id="ch-bank" label="Payouts go to" value={v.bankCode} onChange={(bankCode) => set({ bankCode })} options={list(choices.bank)} />
        <SelectField id="ch-fee" label="Fee goes to" value={v.feeCode} onChange={(feeCode) => set({ feeCode })} options={list(choices.fee)} required />
        <TextField id="ch-rate" label="Usual fee (%)" inputMode="decimal" value={v.feeRate} onChange={(e) => set({ feeRate: e.target.value })} help="Leave empty when the fee differs. BookOne warns when a payout is far from it." />
        <TextField id="ch-vat" label="VAT on the fee (%)" inputMode="decimal" value={v.feeVat} onChange={(e) => set({ feeVat: e.target.value })} help="Only if you get a tax invoice for the fee and can claim the VAT." />
        <TextField id="ch-days" label="Late after (days)" inputMode="numeric" value={v.overdueDays} onChange={(e) => set({ overdueDays: e.target.value })} required />
        <DateField id="ch-start" label="Orders from" value={v.startsOn} onChange={(startsOn) => set({ startsOn })} help="Older orders on the clearing account are not listed." required />
        <SelectField id="ch-active" label="In use" value={v.active} onChange={(active) => set({ active })} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
      </div>
      {error ? (
        <p className="field-error ux-card-body" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Button variant="secondary" type="button" onClick={close}>
          Cancel
        </Button>
        <Button variant="primary" type="submit">
          Save channel
        </Button>
      </div>
    </form>
  );
}
