'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { adjustLoyaltyPoints, getExpiryPreview, runLoyaltyExpiry, saveLoyaltySettings } from '@/app/actions/loyalty';
import { formatLKR2 } from '@/components/module/list-page';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { Pager } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { useOperationKey } from '@/lib/use-operation-key';

/** Sales → Loyalty points (docs/LOYALTY_POINTS_DESIGN.md section 6). */

export type LoyaltySettingsView = {
  enabled: boolean;
  earnUnit: number;
  pointsPerUnit: number;
  pointValue: number;
  earnBase: 'total_incl_vat' | 'net_excl_vat';
  earnOnExempt: boolean;
  earnOnPointsPaid: boolean;
  allocation: 'face_value' | 'relative_ssp';
  breakageRateBp: number;
  expiryMonths: number | null;
  minRedeemPoints: number;
  vatOnPoints: 'full_price' | 'cash_only';
  liabilityAccountCode: string;
  deferralAccountCode: string;
};

type Account = { code: string; name: string; type: string };

const PAGE = 10;
const yesNo = [
  { value: '1', label: 'Yes' },
  { value: '0', label: 'No' },
];

function Message({ error }: { error: string | null }) {
  return error ? (
    <p className="field-error loyalty-msg" role="alert">
      {error}
    </p>
  ) : null;
}

const num = (raw: string) => Number(raw.replace(/,/g, '').trim());

export function LoyaltySettingsForm({
  settings,
  accounts,
  canWrite,
  accountsFixed,
}: {
  settings: LoyaltySettingsView;
  accounts: Account[];
  canWrite: boolean;
  accountsFixed: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({
    enabled: settings.enabled ? '1' : '0',
    earnUnit: String(settings.earnUnit),
    pointsPerUnit: String(settings.pointsPerUnit),
    pointValue: settings.pointValue.toFixed(2),
    earnBase: settings.earnBase,
    earnOnExempt: settings.earnOnExempt ? '1' : '0',
    earnOnPointsPaid: settings.earnOnPointsPaid ? '1' : '0',
    allocation: settings.allocation,
    breakage: String(settings.breakageRateBp / 100),
    expiry: settings.expiryMonths === null ? 'never' : String(settings.expiryMonths),
    minRedeem: String(settings.minRedeemPoints),
    vatOnPoints: settings.vatOnPoints,
    liability: settings.liabilityAccountCode,
    deferral: settings.deferralAccountCode,
  });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const no = 'Only the owner or accountant changes loyalty settings.';
  const accountOptions = (type: string, fallback: string, words: string) => {
    const list = accounts.filter((a) => a.type === type).map((a) => ({ value: a.code, label: `${a.code} ${a.name}` }));
    return list.some((o) => o.value === fallback) ? list : [{ value: fallback, label: `${fallback} ${words} (made when first used)` }, ...list];
  };

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await saveLoyaltySettings({
          enabled: f.enabled === '1',
          earnUnit: num(f.earnUnit),
          pointsPerUnit: Math.round(num(f.pointsPerUnit)),
          pointValue: num(f.pointValue),
          earnBase: f.earnBase,
          earnOnExempt: f.earnOnExempt === '1',
          earnOnPointsPaid: f.earnOnPointsPaid === '1',
          allocation: f.allocation,
          breakageRateBp: f.allocation === 'relative_ssp' ? Math.round(num(f.breakage) * 100) : 0,
          expiryMonths: f.expiry === 'never' ? null : Number(f.expiry),
          minRedeemPoints: Math.round(num(f.minRedeem)),
          vatOnPoints: f.vatOnPoints,
          liabilityAccountCode: f.liability,
          deferralAccountCode: f.deferral,
        });
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: 'Loyalty settings saved. They apply to sales from now on.' });
        router.refresh();
      });
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="Loyalty settings">
      <div className="ux-card-head">
        <h2>Settings</h2>
        <span>Apply to sales from when they are saved · nothing already posted changes</span>
      </div>
      <div className="ux-card-body ux-form-grid loyalty-grid">
        <SelectField id="lp-enabled" label="Loyalty points" value={f.enabled} onChange={set('enabled')} options={[{ value: '1', label: 'On' }, { value: '0', label: 'Off' }]} disabled={!canWrite} disabledReason={no} />
        <TextField id="lp-unit" label="Earn for every (LKR)" inputMode="decimal" value={f.earnUnit} onChange={(e) => set('earnUnit')(e.target.value)} disabled={!canWrite} help="A whole amount earns points; the rest is lost." />
        <TextField id="lp-ppu" label="Points earned" inputMode="numeric" value={f.pointsPerUnit} onChange={(e) => set('pointsPerUnit')(e.target.value)} disabled={!canWrite} />
        <TextField id="lp-value" label="One point pays (LKR)" inputMode="decimal" value={f.pointValue} onChange={(e) => set('pointValue')(e.target.value)} disabled={!canWrite} />
        <SelectField
          id="lp-base"
          label="Points are earned on"
          value={f.earnBase}
          onChange={set('earnBase') as (v: string) => void}
          options={[
            { value: 'total_incl_vat', label: 'The bill with VAT (recommended)' },
            { value: 'net_excl_vat', label: 'The bill without VAT' },
          ]}
          disabled={!canWrite}
          disabledReason={no}
        />
        <SelectField id="lp-exempt" label="Exempt goods earn points" value={f.earnOnExempt} onChange={set('earnOnExempt')} options={yesNo} disabled={!canWrite} disabledReason={no} />
        <SelectField
          id="lp-paid"
          label="The part paid with points earns points"
          value={f.earnOnPointsPaid}
          onChange={set('earnOnPointsPaid')}
          options={[
            { value: '0', label: 'No (recommended)' },
            { value: '1', label: 'Yes' },
          ]}
          disabled={!canWrite}
          disabledReason={no}
        />
        <SelectField
          id="lp-expiry"
          label="Points expire"
          value={f.expiry}
          onChange={set('expiry')}
          options={[
            { value: '6', label: '6 months after earning' },
            { value: '12', label: '12 months after earning (recommended)' },
            { value: '24', label: '24 months after earning' },
            { value: 'never', label: 'Never' },
            ...(['6', '12', '24', 'never'].includes(f.expiry) ? [] : [{ value: f.expiry, label: `${f.expiry} months after earning` }]),
          ]}
          disabled={!canWrite}
          disabledReason={no}
        />
        <TextField id="lp-min" label="Points pay from (points)" inputMode="numeric" value={f.minRedeem} onChange={(e) => set('minRedeem')(e.target.value)} disabled={!canWrite} help="0 lets any points pay." />
        <SelectField
          id="lp-allocation"
          label="Part of the sale set aside for points"
          value={f.allocation}
          onChange={set('allocation') as (v: string) => void}
          options={[
            { value: 'face_value', label: 'Face value: points × point value (recommended)' },
            { value: 'relative_ssp', label: 'Relative stand-alone price (SLFRS 15)' },
          ]}
          help="Your accountant chooses. Face value is simpler; the relative price splits the sale between the goods and the points."
          disabled={!canWrite}
          disabledReason={no}
        />
        {f.allocation === 'relative_ssp' ? (
          <TextField
            id="lp-breakage"
            label="Points expected never to be used (%)"
            inputMode="decimal"
            value={f.breakage}
            onChange={(e) => set('breakage')(e.target.value)}
            disabled={!canWrite}
            help="Set yearly from history: points expired ÷ points earned over 24 months. Keep 0 for the first year."
          />
        ) : null}
        <SelectField
          id="lp-vat"
          label="VAT when points pay"
          value={f.vatOnPoints}
          onChange={set('vatOnPoints') as (v: string) => void}
          options={[
            { value: 'full_price', label: 'VAT on the full price (recommended)' },
            { value: 'cash_only', label: 'VAT on the part paid in money only' },
          ]}
          help="Ask your accountant which one the IRD expects for your business."
          disabled={!canWrite}
          disabledReason={no}
        />
        <SelectField
          id="lp-liability"
          label="Points liability account"
          value={f.liability}
          onChange={set('liability')}
          options={accountOptions('liability', '2430', 'Loyalty points liability')}
          disabled={!canWrite || accountsFixed}
          disabledReason={accountsFixed ? 'Fixed once points have been earned, so the points keep matching the account.' : no}
          searchable
        />
        <SelectField
          id="lp-deferral"
          label="Deferred points revenue account"
          value={f.deferral}
          onChange={set('deferral')}
          options={accountOptions('revenue', '4070', 'Loyalty points deferred (revenue)')}
          disabled={!canWrite || accountsFixed}
          disabledReason={accountsFixed ? 'Fixed once points have been earned, so the points keep matching the account.' : no}
          searchable
        />
      </div>
      <Message error={error} />
      {canWrite ? (
        <div className="ux-card-foot">
          <Button type="submit" variant="primary" disabled={pending}>
            Save settings
          </Button>
        </div>
      ) : null}
    </form>
  );
}

type PreviewRow = { partyId: string; name: string; points: number; value: number; lots: number };

export function ExpirePointsForm({ today, canWrite, expiryOn }: { today: string; canWrite: boolean; expiryOn: boolean }) {
  const router = useRouter();
  const [asOf, setAsOf] = useState(today);
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [operationKey, renewKey] = useOperationKey();

  useEffect(() => {
    let live = true;
    setRows(null);
    setPage(1);
    void getExpiryPreview(asOf).then((r) => {
      if (live) setRows(r);
    });
    return () => {
      live = false;
    };
  }, [asOf]);

  const points = rows?.reduce((t, r) => t + r.points, 0) ?? 0;
  const value = rows?.reduce((t, r) => t + r.value, 0) ?? 0;

  async function run() {
    setError(null);
    const yes = await askConfirm({
      title: 'Expire points?',
      message: `${points.toLocaleString('en-LK')} points (${formatLKR2(value)}) of ${rows?.length ?? 0} ${rows?.length === 1 ? 'customer' : 'customers'} expire on ${asOf}. The money moves from the points liability to revenue. This cannot be undone.`,
      confirmLabel: 'Expire points',
    });
    if (!yes) return;
    start(() => {
      void withFormPending(async () => {
        const r = await runLoyaltyExpiry({ asOf, operationKey });
        renewKey();
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: r.points ? `${r.points.toLocaleString('en-LK')} points of ${r.customers} ${r.customers === 1 ? 'customer' : 'customers'} expired.` : 'No points were due.' });
        router.refresh();
        setRows(await getExpiryPreview(asOf));
      });
    });
  }

  return (
    <section className="ux-card" aria-label="Expire points">
      <div className="ux-card-head">
        <h2>Expire points</h2>
        <span>{expiryOn ? 'Run once a month; points due up to the date expire, oldest first' : 'Points never expire under the settings'}</span>
      </div>
      <div className="ux-card-body ux-form-grid loyalty-grid">
        <DateField id="lp-asof" label="Expire points due up to" value={asOf} onChange={setAsOf} max={today} />
      </div>
      {rows === null ? (
        <p className="ux-empty">Looking for points due…</p>
      ) : rows.length === 0 ? (
        <p className="ux-empty">No points are due on or before {new Date(`${asOf}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table loyalty-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th className="num">Points</th>
                  <th className="num">Value</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice((page - 1) * PAGE, page * PAGE).map((r) => (
                  <tr key={r.partyId}>
                    <td className="loyalty-wrap">{r.name}</td>
                    <td className="num" data-label="Points">{r.points.toLocaleString('en-LK')}</td>
                    <td className="num" data-label="Value">{formatLKR2(r.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager total={rows.length} page={page} setPage={setPage} />
        </>
      )}
      <Message error={error} />
      {canWrite && rows && rows.length > 0 ? (
        <div className="ux-card-foot">
          <Button type="button" variant="primary" disabled={pending} onClick={() => void run()}>
            Expire {points.toLocaleString('en-LK')} points
          </Button>
        </div>
      ) : null}
    </section>
  );
}

type CustomerRow = { partyId: string; name: string; points: number; value: number; nextExpiry: string | null; lastActivity: string | null };

export function LoyaltyCustomers({ rows, pointValue }: { rows: CustomerRow[]; pointValue: number }) {
  const [q, setQ] = useState('');
  const [show, setShow] = useState('with');
  const [sort, setSort] = useState('points');
  const [page, setPage] = useState(1);
  const list = useMemo(() => {
    const words = q.trim().toLowerCase();
    return rows
      .filter((r) => (show === 'with' ? r.points !== 0 : show === 'owing' ? r.points < 0 : true))
      .filter((r) => !words || r.name.toLowerCase().includes(words))
      .sort((a, b) =>
        sort === 'name' ? a.name.localeCompare(b.name) : sort === 'expiry' ? (a.nextExpiry ?? '9999').localeCompare(b.nextExpiry ?? '9999') : b.points - a.points,
      );
  }, [rows, q, show, sort]);
  const safe = Math.min(page, Math.max(1, Math.ceil(list.length / PAGE)));

  return (
    <section className="ux-card" aria-label="Customers">
      <div className="ux-card-head">
        <h2>Customers with points</h2>
        <span>One point pays {formatLKR2(pointValue)}</span>
      </div>
      <div className="party-toolbar has-filters loyalty-toolbar">
        <div className="party-search-form">
          <input
            className="input party-search"
            value={q}
            onChange={(e) => (setQ(e.target.value), setPage(1))}
            placeholder="Search customer…"
            aria-label="Search customers with points"
            autoComplete="off"
          />
        </div>
        <SelectField
          id="lp-show"
          label="Show"
          className="party-toolbar-filter"
          value={show}
          onChange={(v) => (setShow(v), setPage(1))}
          options={[
            { value: 'with', label: 'With points' },
            { value: 'owing', label: 'Owing points' },
            { value: 'all', label: 'Everyone with history' },
          ]}
        />
        <SelectField
          id="lp-sort"
          label="Sort by"
          className="party-toolbar-filter"
          value={sort}
          onChange={setSort}
          options={[
            { value: 'points', label: 'Most points' },
            { value: 'expiry', label: 'Expiring first' },
            { value: 'name', label: 'Name' },
          ]}
        />
      </div>
      {list.length === 0 ? (
        <p className="ux-empty">{rows.length === 0 ? 'No customer has earned points yet. Points are earned on POS sales with a named customer.' : 'No customer matches.'}</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table loyalty-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th className="num">Points</th>
                  <th className="num">Worth</th>
                  <th>Next expiry</th>
                  <th>Last activity</th>
                </tr>
              </thead>
              <tbody>
                {list.slice((safe - 1) * PAGE, safe * PAGE).map((r) => (
                  <tr key={r.partyId}>
                    <td className="loyalty-wrap">
                      <Link href={`/parties/customers/${r.partyId}/edit#points`}>{r.name}</Link>
                    </td>
                    <td className="num" data-label="Points">
                      {r.points < 0 ? <Badge tone="warning">Owes {(-r.points).toLocaleString('en-LK')}</Badge> : r.points.toLocaleString('en-LK')}
                    </td>
                    <td className="num" data-label="Worth">{formatLKR2(Math.max(0, r.points) * pointValue)}</td>
                    <td className="loyalty-nowrap" data-label="Next expiry">{r.nextExpiry ?? '—'}</td>
                    <td className="loyalty-nowrap" data-label="Last activity">{r.lastActivity ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager total={list.length} page={safe} setPage={setPage} />
        </>
      )}
    </section>
  );
}

const KIND: Record<string, string> = {
  earn: 'Earned',
  redeem: 'Spent',
  return_clawback: 'Taken back (return)',
  return_restore: 'Given back (return)',
  expire: 'Expired',
  adjust: 'Adjusted',
};

type HistoryRow = { id: string; date: string; kind: string; points: number; value: number; documentNumber: string | null; expiresOn: string | null; reason: string | null };

/** The customer's Points tab: balance, next expiry, history 10 rows a page, and a correction with a reason. */
export function CustomerPointsPanel({
  partyId,
  data,
  canAdjust,
  today,
}: {
  partyId: string;
  data: { enabled: boolean; points: number; value: number; nextExpiry: string | null; history: HistoryRow[] };
  canAdjust: boolean;
  today: string;
}) {
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [operationKey, renewKey] = useOperationKey();

  function adjust(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = Number(points.replace(/,/g, '').trim());
    if (!Number.isInteger(n) || n === 0) return setError('Enter whole points: 10 adds, -10 takes away.');
    start(() => {
      void withFormPending(async () => {
        const r = await adjustLoyaltyPoints({ partyId, points: n, reason, date, operationKey });
        renewKey();
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: n > 0 ? `${n.toLocaleString('en-LK')} points added.` : `${(-n).toLocaleString('en-LK')} points taken away.` });
        setPoints('');
        setReason('');
        router.refresh();
      });
    });
  }

  return (
    <div className="loyalty-points-tab">
      <dl className="ux-statement loyalty-balance">
        <div>
          <dt>Points</dt>
          <dd>{data.points < 0 ? <Badge tone="warning">Owes {(-data.points).toLocaleString('en-LK')} points</Badge> : data.points.toLocaleString('en-LK')}</dd>
        </div>
        <div>
          <dt>Worth at the till</dt>
          <dd>{formatLKR2(Math.max(0, data.value))}</dd>
        </div>
        <div>
          <dt>Next expiry</dt>
          <dd>{data.nextExpiry ?? '—'}</dd>
        </div>
      </dl>
      {data.history.length === 0 ? (
        <p className="ux-empty">{data.enabled ? 'No points yet. Points are earned on POS sales to this customer.' : 'Loyalty points are off. Turn them on in Sales → Loyalty points → Settings.'}</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table loyalty-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>What</th>
                  <th>Bill</th>
                  <th className="num">Points</th>
                  <th className="num loyalty-opt">Value</th>
                </tr>
              </thead>
              <tbody>
                {data.history.slice((page - 1) * PAGE, page * PAGE).map((h) => (
                  <tr key={h.id}>
                    <td className="loyalty-nowrap">{h.date}</td>
                    <td className="loyalty-wrap" data-label="What">
                      {KIND[h.kind] ?? h.kind}
                      {h.reason ? <span className="asset-sub">{h.reason}</span> : null}
                      {h.expiresOn && h.points > 0 ? <span className="asset-sub">Expires {h.expiresOn}</span> : null}
                    </td>
                    <td data-label="Bill">{h.documentNumber ?? '—'}</td>
                    <td className="num" data-label="Points">{h.points > 0 ? `+${h.points}` : h.points}</td>
                    <td className="num loyalty-opt" data-label="Value">{formatLKR2(h.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager total={data.history.length} page={page} setPage={setPage} />
        </>
      )}
      {canAdjust ? (
        <form className="ux-card loyalty-adjust" onSubmit={adjust} aria-label="Correct points">
          <div className="ux-card-head">
            <h2>Correct points</h2>
            <span>Adds at face value, or takes away the oldest points first · posts an entry</span>
          </div>
          <div className="ux-card-body ux-form-grid loyalty-grid">
            <TextField id="lp-adj-points" label="Points (+ adds, - takes away)" inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)} required />
            <DateField id="lp-adj-date" label="Date" value={date} onChange={setDate} max={today} />
            <TextField id="lp-adj-reason" label="Why" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required placeholder="For example: missed at the till on bill B-0104" />
          </div>
          <Message error={error} />
          <div className="ux-card-foot">
            <Button type="submit" variant="secondary" disabled={pending}>
              Save correction
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
