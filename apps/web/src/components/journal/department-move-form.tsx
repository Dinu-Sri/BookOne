'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { departmentAmounts, moveBetweenDepartments } from '@/app/actions/department-moves';
import { useDepartments } from '@/components/module/department-field';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { FormFooter, FormShell } from '@/components/ui/form-shell';
import { SelectField } from '@/components/ui/select-field';
import { AmountField, TextField } from '@/components/ui/text-field';
import { afterMove, MAX_MOVE_TARGETS, moveLines, type DepartmentAmount } from '@/lib/department-moves';
import { NO_DEPARTMENT } from '@/lib/department-words';
import { useOperationKey } from '@/lib/use-operation-key';

type Target = { id: number; department: string; amount: string };
const money = (cents: number) => (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function DepartmentMoveForm({
  accounts,
  locations,
  needsLocation,
  today,
}: {
  accounts: { id: string; code: string; name: string }[];
  locations: { id: string; name: string }[];
  needsLocation: boolean;
  today: string;
}) {
  const router = useRouter();
  const choices = useDepartments();
  const [operationKey] = useOperationKey();
  const [date, setDate] = useState(today);
  const [accountId, setAccountId] = useState('');
  const [locationId, setLocationId] = useState(needsLocation && locations.length === 1 ? locations[0]!.id : '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState<Target[]>([{ id: 1, department: '', amount: '' }]);
  const [reason, setReason] = useState('');
  const [now, setNow] = useState<DepartmentAmount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const month = date.slice(0, 7);

  useEffect(() => {
    setNow(null);
    if (!accountId || month.length !== 7 || (needsLocation && !locationId)) return;
    let current = true;
    departmentAmounts({ accountId, month, locationId: locationId || null })
      .then((rows) => current && setNow(rows))
      .catch(() => current && setError('Could not read the amounts of this account. Choose it again.'));
    return () => {
      current = false;
    };
  }, [accountId, month, locationId, needsLocation]);

  const options = [{ value: NO_DEPARTMENT, label: 'No department' }, ...(choices?.options ?? []).map((o) => ({ value: o.id, label: o.label }))];
  const label = (id: string) => options.find((o) => o.value === id)?.label ?? 'Archived department';
  const change = (id: number, patch: Partial<Target>) => setTo((all) => all.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const rows = now ? afterMove(now, from, to) : [];
  const left = rows.find((r) => r.department === from);
  const tooMuch = left && left.cents >= 0 && left.after < 0;
  const monthName = new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!accountId) return setError('Choose an account.');
    if (needsLocation && !locationId) return setError('Choose a location.');
    const checked = moveLines(from, to, 'debit');
    if (!checked.ok) return setError(checked.error);
    setError(null);
    setBusy(true);
    await withFormPending(async () => {
      const result = await moveBetweenDepartments({ operationKey, date, accountId, locationId: locationId || null, from, to: to.map(({ department, amount }) => ({ department, amount })), reason });
      if (!result.ok) {
        setBusy(false);
        return setError(result.error);
      }
      router.push(`/journal?period=${month}`);
      router.refresh();
    });
  }

  return (
    <FormShell
      backHref="/journal"
      backParent="Journal"
      title="Move between departments"
      size="wide"
      footer={
        <FormFooter>
          <Button type="button" onClick={() => router.push('/journal')}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="department-move" disabled={busy}>
            Move amount
          </Button>
        </FormFooter>
      }
    >
      <form id="department-move" className="journal-entry-form" onSubmit={submit}>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <p className="field-help">Puts income or a cost in the right department. The account, your profit and the entries you posted stay as they are.</p>
        <div className="move-head">
          <DateField id="move-date" label="Date" value={date} onChange={setDate} max={today} required />
          <SelectField id="move-account" label="Account" placeholder="Choose an account…" value={accountId} onChange={setAccountId} options={accounts.map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }))} searchable />
          {locations.length ? (
            <SelectField
              id="move-location"
              label="Location"
              placeholder="Choose a location…"
              value={locationId}
              onChange={setLocationId}
              options={[...(needsLocation ? [] : [{ value: '', label: 'Whole company' }]), ...locations.map((l) => ({ value: l.id, label: l.name }))]}
            />
          ) : null}
          <SelectField id="move-from" label="It is in" placeholder="Choose a department…" value={from} onChange={setFrom} options={options} />
          <TextField id="move-reason" label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Half the rent is for the workshop" required />
        </div>
        <div className="move-body">
          <div className="opening-editor move-targets">
            <div className="opening-line-head" aria-hidden>
              <span>Move to</span>
              <span className="num">Amount</span>
              <span />
            </div>
            {to.map((t, index) => (
              <div key={t.id} className="opening-line-grid">
                <SelectField id={`move-to-${t.id}`} label={`Move to, line ${index + 1}`} placeholder="Choose a department…" value={t.department} onChange={(department) => change(t.id, { department })} options={options.filter((o) => o.value !== from)} />
                <AmountField id={`move-amount-${t.id}`} label={`Amount, line ${index + 1}`} value={t.amount} onChange={(e) => change(t.id, { amount: e.target.value })} />
                <div className="opening-action">
                  <Button className="opening-remove" type="button" disabled={to.length === 1} aria-label={`Remove line ${index + 1}`} onClick={() => setTo((all) => all.filter((x) => x.id !== t.id))}>
                    Remove
                  </Button>
                </div>
              </div>
            ))}
            <div className="opening-editor-actions">
              <Button type="button" disabled={to.length >= MAX_MOVE_TARGETS} onClick={() => setTo((all) => [...all, { id: Math.max(...all.map((x) => x.id)) + 1, department: '', amount: '' }])}>
                Add department
              </Button>
            </div>
          </div>
          <section className="ux-card move-preview" aria-label="Before and after" aria-live="polite">
            <header className="ux-card-head">
              <h2>{accountId ? monthName : 'Before and after'}</h2>
            </header>
            {now && rows.length ? (
              <table className="table">
                <thead>
                  <tr>
                    <th>Department</th>
                    <th className="num">Now</th>
                    <th className="num">After</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.department} className={r.after === r.cents ? undefined : 'is-changed'}>
                      <td>{label(r.department)}</td>
                      <td className="num">{money(r.cents)}</td>
                      <td className="num">{money(r.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="field-help">{!accountId ? 'Choose an account to see what each department has.' : now ? 'Nothing on this account in this month.' : 'Reading the amounts…'}</p>
            )}
            {tooMuch ? <p className="field-help move-warning">This is more than {label(from)} has in {monthName}. Check the month and the amount.</p> : null}
          </section>
        </div>
      </form>
    </FormShell>
  );
}
