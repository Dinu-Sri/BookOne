'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { cancelCheque, depositCheque, dishonourCheque, recordCheque, recordCustomerDebitNote } from '@/app/actions/cheques';
import { formatLKR2 } from '@/components/module/list-page';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { AmountField, TextField } from '@/components/ui/text-field';
import { useOperationKey } from '@/lib/use-operation-key';

/** Sales → Cheques forms (docs/CHEQUE_MANAGEMENT_DESIGN.md). Every write runs under withFormPending. */

export type OpenItem = { id: string; documentNumber: string; documentType: string; partyId: string; issueDate: string; balanceDue: number };
type Named = { code: string; name: string };

export const DISHONOUR_REASONS = [
  'Insufficient funds',
  'Account closed',
  'Signature differs',
  'Payment stopped by the customer',
  'Cheque out of date',
  'Words and figures differ',
  'Other',
] as const;

const money = (text: string) => Math.round(Number(text.replace(/,/g, '')) * 100) / 100;
const itemWord = (type: string) => (type === 'returned_cheque' ? 'Returned cheque' : type === 'customer_debit_note' ? 'Debit note' : 'Invoice');

function useWrite() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (work: () => Promise<{ ok: boolean; error?: string } | void>) => {
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await work();
        if (r && !r.ok) setError(r.error ?? 'Nothing was saved.');
      });
    });
  };
  return { router, pending, error, run };
}

export function RecordChequeForm({ customers, openItems, today }: { customers: { id: string; name: string }[]; openItems: OpenItem[]; today: string }) {
  const { router, pending, error, run } = useWrite();
  const [operationKey] = useOperationKey();
  const [partyId, setPartyId] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [branch, setBranch] = useState('');
  const [chequeDate, setChequeDate] = useState(today);
  const [receivedOn, setReceivedOn] = useState(today);
  const [amount, setAmount] = useState('');
  const [forDocumentId, setForDocumentId] = useState('');
  const [note, setNote] = useState('');
  const invoices = openItems.filter((o) => o.partyId === partyId);
  const postDated = chequeDate > today;

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const r = await recordCheque({
        partyId, chequeNumber, bankName, branch, chequeDate, receivedOn, amount: money(amount), forDocumentId: forDocumentId || null, note, operationKey,
      });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: `Cheque ${chequeNumber} recorded in the register.` });
        router.push(`/sales/cheques/${r.id}`);
      }
      return r;
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="Record cheque">
      <div className="ux-card-head">
        <h2>Cheque details</h2>
        <span>As written on the cheque</span>
      </div>
      <div className="ux-card-body ux-form-grid cheque-grid">
        <SelectField
          id="cheque-customer"
          label="Customer"
          value={partyId}
          onChange={(v) => {
            setPartyId(v);
            setForDocumentId('');
          }}
          options={customers.map((c) => ({ value: c.id, label: c.name }))}
          searchable
          required
          emptyReason="Add the customer first under Parties → Customers."
        />
        <TextField id="cheque-number" label="Cheque number" value={chequeNumber} onChange={(e) => setChequeNumber(e.target.value)} maxLength={30} required />
        <TextField id="cheque-bank" label="Bank" value={bankName} onChange={(e) => setBankName(e.target.value)} maxLength={120} required help="The customer's bank, e.g. People's Bank." />
        <TextField id="cheque-branch" label="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} maxLength={120} />
        <DateField
          id="cheque-date"
          label="Date on the cheque"
          value={chequeDate}
          onChange={setChequeDate}
          required
          help={postDated ? 'Post-dated: nothing is posted until you deposit it on or after this date.' : 'The cheque can go to the bank now.'}
        />
        <AmountField id="cheque-amount" label="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        <DateField id="cheque-received" label="Received on" value={receivedOn} onChange={setReceivedOn} required />
        <SelectField
          id="cheque-for"
          label="For invoice (optional)"
          value={forDocumentId}
          onChange={setForDocumentId}
          options={invoices.map((i) => ({ value: i.id, label: `${i.documentNumber} · ${formatLKR2(i.balanceDue)} open` }))}
          placeholder={partyId ? 'Not for one invoice' : 'Choose the customer first'}
          disabled={!partyId}
          emptyReason="This customer has nothing open."
        />
        <TextField id="cheque-note" label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="cheque-wide" />
      </div>
      {error ? (
        <p className="field-error cheque-msg" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Link href="/sales/cheques" className="pdh-quiet">
          Cancel
        </Link>
        <Button type="submit" disabled={pending || !partyId || !chequeNumber.trim() || !bankName.trim() || !(money(amount) > 0)}>
          Record cheque
        </Button>
      </div>
    </form>
  );
}

export function DepositChequeForm({
  cheque,
  bankAccounts,
  openItems,
  today,
}: {
  cheque: { id: string; version: number; amount: number; partyId: string; chequeDate: string; forDocumentId: string | null; chequeNumber: string };
  bankAccounts: Named[];
  openItems: OpenItem[];
  today: string;
}) {
  const { router, pending, error, run } = useWrite();
  const [operationKey] = useOperationKey();
  const [date, setDate] = useState(today < cheque.chequeDate ? cheque.chequeDate : today);
  const [accountCode, setAccountCode] = useState(bankAccounts.find((a) => a.code === '1100')?.code ?? bankAccounts[0]?.code ?? '');
  const items = useMemo(() => openItems.filter((o) => o.partyId === cheque.partyId), [openItems, cheque.partyId]);
  // Pre-fill: the invoice the cheque was for first, then the oldest open items, up to the cheque amount.
  const [amounts, setAmounts] = useState<Record<string, string>>(() => {
    const order = [...items].sort((a, b) => (a.id === cheque.forDocumentId ? -1 : b.id === cheque.forDocumentId ? 1 : a.issueDate.localeCompare(b.issueDate)));
    let left = Math.round(cheque.amount * 100);
    const out: Record<string, string> = {};
    for (const o of order) {
      const take = Math.min(left, Math.round(o.balanceDue * 100));
      if (take > 0) out[o.id] = (take / 100).toFixed(2);
      left -= take;
    }
    return out;
  });
  const chosen = Math.round(Object.values(amounts).reduce((t, v) => t + (money(v) || 0), 0) * 100) / 100;
  const tooEarly = date < cheque.chequeDate;
  // After the deposit the page takes a moment to come back; until then the form must not look as if nothing happened.
  const [deposited, setDeposited] = useState(false);

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const r = await depositCheque({
        chequeId: cheque.id,
        expectedVersion: cheque.version,
        date,
        accountCode,
        allocations: Object.entries(amounts).map(([documentId, v]) => ({ documentId, amount: money(v) || 0 })).filter((a) => a.amount > 0),
        operationKey,
      });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: `Cheque ${cheque.chequeNumber} deposited and the receipt recorded.` });
        setDeposited(true);
        router.refresh();
      }
      return r;
    });
  }

  if (deposited) {
    return (
      <div className="ux-card" role="status" aria-label="Deposit cheque">
        <div className="ux-card-head">
          <h2>Deposited</h2>
          <span>Updating this page…</span>
        </div>
        <div className="ux-card-body">
          <p>Cheque {cheque.chequeNumber} is deposited and the receipt is recorded.</p>
        </div>
      </div>
    );
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="Deposit cheque">
      <div className="ux-card-head">
        <h2>Deposit</h2>
        <span>Records the receipt and settles what it pays</span>
      </div>
      <div className="ux-card-body ux-form-grid cheque-grid">
        <SelectField
          id="deposit-account"
          label="Bank account"
          value={accountCode}
          onChange={setAccountCode}
          options={bankAccounts.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }))}
          required
          emptyReason="Add a bank account under Accounts first."
        />
        <DateField
          id="deposit-date"
          label="Deposit date"
          value={date}
          onChange={setDate}
          required
          error={tooEarly ? `The cheque is dated ${cheque.chequeDate}. The bank does not pay it before then.` : undefined}
        />
      </div>
      {items.length ? (
        <div className="table-wrap">
          <table className="table cheque-table" aria-label="What the cheque pays">
            <thead>
              <tr>
                <th>Item</th>
                <th>Date</th>
                <th className="num">Open</th>
                <th className="num">This cheque pays</th>
              </tr>
            </thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id}>
                  <td>
                    {itemWord(o.documentType)} {o.documentNumber}
                  </td>
                  <td>{o.issueDate}</td>
                  <td className="num">{formatLKR2(o.balanceDue)}</td>
                  <td className="num">
                    <AmountField
                      id={`pay-${o.id}`}
                      label={`Pays on ${o.documentNumber}`}
                      className="cheque-pay-field"
                      value={amounts[o.id] ?? ''}
                      onChange={(e) => setAmounts((m) => ({ ...m, [o.id]: e.target.value }))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ux-empty">This customer has nothing open to pay. Record the invoice first, then deposit the cheque.</p>
      )}
      <dl className="ux-statement cheque-statement">
        <div>
          <dt>Cheque </dt>
          <dd>{formatLKR2(cheque.amount)}</dd>
        </div>
        <div>
          <dt>Chosen to pay </dt>
          <dd>{formatLKR2(chosen)}</dd>
        </div>
        <div className="is-total">
          <dt>Left to choose </dt>
          <dd>
            {formatLKR2(Math.round((cheque.amount - chosen) * 100) / 100)}
            {Math.round(cheque.amount * 100) === Math.round(chosen * 100) ? ' ✓' : ''}
          </dd>
        </div>
      </dl>
      {error ? (
        <p className="field-error cheque-msg" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Button type="submit" disabled={pending || tooEarly || !accountCode || Math.round(cheque.amount * 100) !== Math.round(chosen * 100)}>
          Deposit cheque
        </Button>
      </div>
    </form>
  );
}

export function ReturnedChequeForm({
  cheque,
  incomeAccounts,
  today,
}: {
  cheque: { id: string; version: number; chequeNumber: string; amount: number; depositedOn: string | null };
  incomeAccounts: Named[];
  today: string;
}) {
  const { router, pending, error, run } = useWrite();
  const [operationKey] = useOperationKey();
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState<string>(DISHONOUR_REASONS[0]);
  const [other, setOther] = useState('');
  const [fee, setFee] = useState('');
  const [recharge, setRecharge] = useState('yes');
  const [income, setIncome] = useState(incomeAccounts.find((a) => a.code === '4300')?.code ?? incomeAccounts[0]?.code ?? '');
  const feeAmount = money(fee) || 0;

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const ok = await askConfirm({
        title: `Mark cheque ${cheque.chequeNumber} as returned?`,
        message: `The customer will owe ${formatLKR2(cheque.amount)} again as a returned cheque, and the amount leaves the bank account. This cannot be undone here.`,
        confirmLabel: 'Mark as returned',
      });
      if (!ok) return;
      const r = await dishonourCheque({
        chequeId: cheque.id,
        expectedVersion: cheque.version,
        date,
        reason: reason === 'Other' ? other : reason,
        bankFee: feeAmount || undefined,
        rechargeFee: feeAmount && recharge === 'yes' ? { incomeAccountCode: income } : null,
        operationKey,
      });
      if (r.ok) {
        pushStatusToast({
          kind: 'success',
          message: `Cheque ${cheque.chequeNumber} marked as returned: ${r.returnedDocumentNumber}${r.debitNoteNumber ? ` and ${r.debitNoteNumber}` : ''}.`,
        });
        router.refresh();
      }
      return r;
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="Cheque returned by the bank">
      <div className="ux-card-head">
        <h2>Returned by the bank</h2>
        <span>Only if the bank sent this cheque back</span>
      </div>
      <div className="ux-card-body ux-form-grid cheque-grid">
        <DateField id="returned-date" label="Returned on" value={date} onChange={setDate} required help={cheque.depositedOn ? `Deposited on ${cheque.depositedOn}.` : undefined} />
        <SelectField id="returned-reason" label="Reason" value={reason} onChange={setReason} options={DISHONOUR_REASONS.map((r) => ({ value: r, label: r }))} required />
        {reason === 'Other' ? <TextField id="returned-other" label="Reason in words" value={other} onChange={(e) => setOther(e.target.value)} maxLength={200} required /> : null}
        <AmountField id="returned-fee" label="Bank fee (optional)" value={fee} onChange={(e) => setFee(e.target.value)} help="What the bank charged for the returned cheque." />
        {feeAmount > 0 ? (
          <SelectField
            id="returned-recharge"
            label="Charge the fee to the customer"
            value={recharge}
            onChange={setRecharge}
            options={[
              { value: 'yes', label: 'Yes, as a debit note' },
              { value: 'no', label: 'No, the business pays it' },
            ]}
          />
        ) : null}
        {feeAmount > 0 && recharge === 'yes' ? (
          <SelectField
            id="returned-income"
            label="Income account for the charge"
            value={income}
            onChange={setIncome}
            options={incomeAccounts.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }))}
            required
          />
        ) : null}
      </div>
      {error ? (
        <p className="field-error cheque-msg" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Button type="submit" variant="secondary" disabled={pending || (reason === 'Other' && !other.trim())}>
          Mark as returned
        </Button>
      </div>
    </form>
  );
}

export function CancelChequeForm({ cheque, today }: { cheque: { id: string; version: number; chequeNumber: string }; today: string }) {
  const { router, pending, error, run } = useWrite();
  const [reason, setReason] = useState('');
  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const ok = await askConfirm({
        title: `Cancel cheque ${cheque.chequeNumber}?`,
        message: 'Use this when the cheque was given back or replaced before it went to the bank. It stays in the register as cancelled.',
        confirmLabel: 'Cancel cheque',
      });
      if (!ok) return;
      const r = await cancelCheque({ chequeId: cheque.id, expectedVersion: cheque.version, date: today, reason });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: `Cheque ${cheque.chequeNumber} cancelled.` });
        router.refresh();
      }
      return r;
    });
  }
  return (
    <details className="ux-disclosure">
      <summary>Cancel this cheque</summary>
      <form className="ux-form-grid cheque-grid" onSubmit={save} aria-label="Cancel cheque">
        <TextField id="cancel-reason" label="Why" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} required help='For example "Given back to the customer".' />
        <div className="cheque-inline-action">
          <Button type="submit" variant="secondary" disabled={pending || !reason.trim()}>
            Cancel cheque
          </Button>
        </div>
      </form>
      {error ? (
        <p className="field-error cheque-msg" role="alert">
          {error}
        </p>
      ) : null}
    </details>
  );
}

export function DebitNoteForm({ customers, incomeAccounts, today }: { customers: { id: string; name: string }[]; incomeAccounts: Named[]; today: string }) {
  const { router, pending, error, run } = useWrite();
  const [operationKey] = useOperationKey();
  const [partyId, setPartyId] = useState('');
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState('');
  const [income, setIncome] = useState(incomeAccounts.find((a) => a.code === '4300')?.code ?? incomeAccounts[0]?.code ?? '');
  const [reason, setReason] = useState('');

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const r = await recordCustomerDebitNote({ partyId, date, amount: money(amount), incomeAccountCode: income, reason, operationKey });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: `Debit note ${r.documentNumber} recorded.` });
        router.push(`/sales/debit-notes/${r.documentId}`);
      }
      return r;
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="New debit note">
      <div className="ux-card-head">
        <h2>Charge</h2>
        <span>No VAT is added</span>
      </div>
      <div className="ux-card-body ux-form-grid cheque-grid">
        <SelectField id="dn-customer" label="Customer" value={partyId} onChange={setPartyId} options={customers.map((c) => ({ value: c.id, label: c.name }))} searchable required />
        <DateField id="dn-date" label="Date" value={date} onChange={setDate} required />
        <AmountField id="dn-amount" label="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        <SelectField
          id="dn-income"
          label="Income account"
          value={income}
          onChange={setIncome}
          options={incomeAccounts.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }))}
          required
        />
        <TextField id="dn-reason" label="What the charge is for" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} required className="cheque-wide" />
      </div>
      {error ? (
        <p className="field-error cheque-msg" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Link href="/sales/debit-notes" className="pdh-quiet">
          Cancel
        </Link>
        <Button type="submit" disabled={pending || !partyId || !(money(amount) > 0) || !reason.trim() || !income}>
          Record debit note
        </Button>
      </div>
    </form>
  );
}
