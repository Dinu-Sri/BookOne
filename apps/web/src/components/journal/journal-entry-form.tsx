'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { postJournalEntry } from '@/app/actions/general-journal';
import { DepartmentField, useDepartments } from '@/components/module/department-field';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { FormFooter, FormShell } from '@/components/ui/form-shell';
import { SelectField } from '@/components/ui/select-field';
import { AmountField, TextField } from '@/components/ui/text-field';
import { centsText, journalPostingLines, journalTotals, MAX_JOURNAL_LINES } from '@/lib/general-journal';
import { useOperationKey } from '@/lib/use-operation-key';

type Line = { id: number; accountId: string; debit: string; credit: string; department: string };

const money = (cents: bigint) => Number(centsText(cents)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function JournalEntryForm({
  accounts,
  brands,
  today,
}: {
  accounts: { id: string; code: string; name: string; hasDepartment: boolean }[];
  brands: { id: string; name: string }[];
  today: string;
}) {
  const router = useRouter();
  const [operationKey] = useOperationKey();
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [brandId, setBrandId] = useState('');
  const [lines, setLines] = useState<Line[]>([
    { id: 1, accountId: '', debit: '', credit: '', department: '' },
    { id: 2, accountId: '', debit: '', credit: '', department: '' },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const change = (id: number, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const totals = journalTotals(lines);
  const gap = totals.debit - totals.credit;
  const tracksDepartments = useDepartments() !== null;
  const hasDepartment = new Set(accounts.filter((a) => a.hasDepartment).map((a) => a.id));
  const options = accounts.map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const checked = journalPostingLines(lines);
    if (!checked.ok) return setError(checked.error);
    setError(null);
    setBusy(true);
    await withFormPending(async () => {
      const result = await postJournalEntry({
        operationKey,
        date,
        reason,
        reference,
        brandId: brandId || null,
        lines: lines.map(({ accountId, debit, credit, department }) => ({ accountId, debit, credit, department: hasDepartment.has(accountId) ? department : '' })),
      });
      if (!result.ok) {
        setBusy(false);
        return setError(result.error);
      }
      router.push(`/journal?period=${date.slice(0, 7)}`);
      router.refresh();
    });
  }

  return (
    <FormShell
      backHref="/journal"
      backParent="Journal"
      title="New journal entry"
      size="wide"
      footer={
        <FormFooter>
          <Button type="button" onClick={() => router.push('/journal')}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="journal-entry" disabled={busy}>
            Post entry
          </Button>
        </FormFooter>
      }
    >
      <form id="journal-entry" className="journal-entry-form" onSubmit={submit}>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <p className="field-help">
          For adjustments such as accruals and corrections. Money, stock, customers, suppliers and VAT have their own screens, so their accounts are
          not in the list.
        </p>
        <div className="journal-entry-head">
          <DateField id="journal-date" label="Date" value={date} onChange={setDate} max={today} required />
          <TextField id="journal-reason" label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Electricity for March, bill not received" required />
          <TextField id="journal-reference" label="Reference" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} placeholder="Optional" />
          {brands.length > 1 ? (
            <SelectField
              id="journal-brand"
              label="Brand"
              value={brandId}
              onChange={setBrandId}
              options={[{ value: '', label: 'Whole company' }, ...brands.map((b) => ({ value: b.id, label: b.name }))]}
            />
          ) : null}
        </div>
        <div className={`opening-editor${tracksDepartments ? ' has-department' : ''}`}>
          <div className="opening-line-head" aria-hidden>
            <span>Account</span>
            {tracksDepartments ? <span>Department</span> : null}
            <span className="num">Debit</span>
            <span className="num">Credit</span>
            <span />
          </div>
          {lines.map((line, index) => (
            <div key={line.id} className="opening-line-grid" data-line={index + 1}>
              <SelectField
                id={`journal-account-${line.id}`}
                label={`Account, line ${index + 1}`}
                placeholder="Choose an account…"
                value={line.accountId}
                onChange={(accountId) => change(line.id, { accountId })}
                options={options}
                searchable
              />
              {tracksDepartments ? (
                hasDepartment.has(line.accountId) ? (
                  <DepartmentField id={`journal-department-${line.id}`} label={`Department, line ${index + 1}`} value={line.department} onChange={(department) => change(line.id, { department })} />
                ) : (
                  <span className="journal-no-department">{line.accountId ? 'Not for this account' : ''}</span>
                )
              ) : null}
              <AmountField id={`journal-dr-${line.id}`} label={`Debit, line ${index + 1}`} value={line.debit} onChange={(e) => change(line.id, { debit: e.target.value })} />
              <AmountField id={`journal-cr-${line.id}`} label={`Credit, line ${index + 1}`} value={line.credit} onChange={(e) => change(line.id, { credit: e.target.value })} />
              <div className="opening-action">
                <Button
                  className="opening-remove"
                  type="button"
                  disabled={lines.length <= 2}
                  aria-label={`Remove line ${index + 1}`}
                  onClick={() => setLines((all) => all.filter((l) => l.id !== line.id))}
                >
                  Remove
                </Button>
              </div>
            </div>
          ))}
          <div className="opening-review" role="status">
            <span>{gap === 0n ? 'Total' : `Total, ${money(gap < 0n ? -gap : gap)} more ${gap > 0n ? 'debit' : 'credit'}`}</span>
            {tracksDepartments ? <span /> : null}
            <span className="num">{money(totals.debit)}</span>
            <span className="num">{money(totals.credit)}</span>
            <span />
          </div>
          <div className="opening-editor-actions">
            <Button
              type="button"
              disabled={lines.length >= MAX_JOURNAL_LINES}
              onClick={() => setLines((all) => [...all, { id: Math.max(...all.map((l) => l.id)) + 1, accountId: '', debit: '', credit: '', department: '' }])}
            >
              Add line
            </Button>
          </div>
        </div>
      </form>
    </FormShell>
  );
}
