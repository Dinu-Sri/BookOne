'use client';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { FormBackLink } from '@/components/ui/form-shell';
import { SelectField } from '@/components/ui/select-field';
import { AmountField } from '@/components/ui/text-field';
import { withFormPending } from '@/components/ui/form-busy';
import { applyPartyAdvance, issuePartyAdvance } from '@/app/actions/advances';
import { applyKindLabel, kindLabel } from '@/lib/coa-labels';
import { useOperationKey } from '@/lib/use-operation-key';
import type { AdvanceKind } from '@bookone/accounting';

type AdvanceRow = {
  id: string;
  kind: AdvanceKind;
  partyId: string;
  partyName: string;
  issuedOn: string;
  issued: number;
  remaining: number;
  /** VAT received with the advance. */
  vat: number;
  status: string;
  version: number;
};

type PartyOption = { id: string; name: string; kind: string; isCustomer?: string; isVendor?: string };
type DocumentOption = {
  id: string;
  partyId: string;
  documentNumber: string;
  documentType: string;
  balanceDue: number;
};
type CashOption = { code: string; name: string };

export function AdvancesPanel({
  advances,
  parties,
  documents,
  cashAccounts,
  expenseAccounts,
  canWrite,
  vatRate,
}: {
  advances: AdvanceRow[];
  parties: PartyOption[];
  documents: DocumentOption[];
  cashAccounts: CashOption[];
  expenseAccounts: CashOption[];
  canWrite: boolean;
  /** The company's VAT rate; 0 when it is not registered. */
  vatRate: number;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<AdvanceKind>('customer');
  const [partyId, setPartyId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => sriLankaToday());
  const [cashCode, setCashCode] = useState(cashAccounts[0]?.code ?? '');
  const [withVat, setWithVat] = useState(vatRate > 0 ? 'yes' : 'no');
  const vatApplies = kind === 'customer' && vatRate > 0;
  const [applyId, setApplyId] = useState('');
  const [applyAmount, setApplyAmount] = useState('');
  const [applyKind, setApplyKind] = useState<'apply' | 'refund' | 'expense_settle' | 'return_cash'>('apply');
  const [applyDate, setApplyDate] = useState(() => sriLankaToday());
  const [expenseCode, setExpenseCode] = useState(expenseAccounts.some((a) => a.code === '6800') ? '6800' : (expenseAccounts[0]?.code ?? ''));
  const [applyCash, setApplyCash] = useState(cashAccounts[0]?.code ?? '');
  const [documentId, setDocumentId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [issueKey, renewIssueKey] = useOperationKey();
  const [applyKey, renewApplyKey] = useOperationKey();
  const [pending, start] = useTransition();

  const filteredParties = useMemo(
    () =>
      parties.filter((party) => {
        if (kind === 'customer') return party.kind === 'customer' || party.isCustomer === '1';
        if (kind === 'supplier') return party.kind === 'vendor' || party.isVendor === '1';
        return party.kind === 'staff';
      }),
    [kind, parties],
  );

  const selectedAdvance = advances.find((row) => row.id === applyId);
  const movesMoney = applyKind === 'refund' || applyKind === 'return_cash';

  useEffect(() => {
    if (!filteredParties.some((p) => p.id === partyId)) {
      setPartyId('');
    }
  }, [filteredParties, partyId]);

  useEffect(() => {
    if (selectedAdvance?.kind === 'staff' && (applyKind === 'apply' || applyKind === 'refund')) {
      setApplyKind('expense_settle');
    }
    if (selectedAdvance && selectedAdvance.kind !== 'staff' && (applyKind === 'expense_settle' || applyKind === 'return_cash')) {
      setApplyKind('apply');
    }
  }, [selectedAdvance?.kind, applyKind, selectedAdvance]);

  useEffect(() => {
    setDocumentId('');
  }, [applyId]);

  const eligibleDocuments = useMemo(() => {
    if (!selectedAdvance) return [];
    return documents.filter((doc) => {
      if (doc.partyId !== selectedAdvance.partyId) return false;
      if (selectedAdvance.kind === 'customer') {
        return doc.documentType === 'sales_invoice' || doc.documentType === 'pos_sale' || doc.documentType === 'customer_invoice';
      }
      if (selectedAdvance.kind === 'supplier') {
        return (
          doc.documentType === 'purchase' ||
          doc.documentType === 'import_purchase' ||
          doc.documentType === 'vendor_bill' ||
          doc.documentType === 'cash_purchase'
        );
      }
      return false;
    });
  }, [documents, selectedAdvance]);

  function issue(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const result = await issuePartyAdvance({
          kind,
          partyId,
          amount: Number(amount),
          date,
          cashCode,
          taxable: vatApplies && withVat === 'yes',
          idempotencyKey: issueKey,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setMessage(`${kindLabel(kind)} recorded. Remaining ${result.data.remaining.toFixed(2)}.`);
        renewIssueKey();
        setAmount('');
        router.refresh();
      });
    });
  }

  function apply(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const current = advances.find((row) => row.id === applyId);
        const result = await applyPartyAdvance({
          advanceId: applyId,
          amount: Number(applyAmount),
          kind: applyKind,
          documentId: applyKind === 'apply' ? documentId || undefined : undefined,
          date: applyDate,
          expenseCode: applyKind === 'expense_settle' ? expenseCode : undefined,
          cashCode: movesMoney ? applyCash : undefined,
          expectedVersion: current?.version ?? 1,
          operationKey: applyKey,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setMessage(`${applyKindLabel(applyKind)} posted. Remaining ${result.data.remaining.toFixed(2)}.`);
        renewApplyKey();
        setApplyAmount('');
        router.refresh();
      });
    });
  }

  const partyEmpty =
    kind === 'customer'
      ? 'No customer parties in this company. Add a customer before issuing an advance.'
      : kind === 'supplier'
        ? 'No supplier parties in this company. Add a vendor before issuing an advance.'
        : 'No staff parties in this company. Add a staff person before issuing an advance.';

  const openAdvancesTable = (
    <Card>
      <div className="card-header">
        <div>
          <h2 className="card-title">Open advances</h2>
        </div>
      </div>
      <div className="card-body" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Kind</th>
                <th>Party</th>
                <th className="th-num">Issued</th>
                <th className="th-num">Remaining</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {advances.length === 0 ? (
                <tr>
                  <td colSpan={6}>No advances yet. Issue one above when someone pays or is paid ahead.</td>
                </tr>
              ) : (
                advances.map((row) => (
                  <tr key={row.id}>
                    <td>{row.issuedOn}</td>
                    <td>{kindLabel(row.kind)}</td>
                    <td>{row.partyName}</td>
                    <td className="td-num">{row.issued.toFixed(2)}</td>
                    <td className="td-num">{row.remaining.toFixed(2)}</td>
                    <td>{row.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );

  return (
    <div className="workspace party-workspace">
      <div className="party-form-top" style={{ marginBottom: 12, borderRadius: 'var(--radius-lg)' }}>
        <FormBackLink href="/accounts" parent="Accounts" />
        <span className="form-shell-title">Advances</span>
      </div>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="form-success" role="status">
          {message}
        </p>
      ) : null}
      <div className="adv-stack">
        {canWrite ? (
          <Card>
            <div className="card-header">
              <div>
                <h2 className="card-title">Issue an advance</h2>
                <p className="card-subtitle">
                  Money a customer pays before an invoice is held for them until you apply it. Money you pay a supplier or
                  staff member ahead counts as owed to you until it is settled.
                  {vatRate > 0 ? ' VAT on a customer advance is due when the money arrives, and moves to the invoice when you apply it.' : ' No VAT is added.'}
                </p>
              </div>
            </div>
            <div className="card-body">
              <form onSubmit={issue} className="party-tab-grid">
                <SelectField
                  id="adv-kind"
                  label="Kind"
                  value={kind}
                  onChange={(v) => setKind(v as AdvanceKind)}
                  options={[
                    { value: 'customer', label: 'Customer advance' },
                    { value: 'supplier', label: 'Supplier advance' },
                    { value: 'staff', label: 'Staff advance' },
                  ]}
                />
                <SelectField
                  id="adv-party"
                  label="Party"
                  value={partyId}
                  onChange={setPartyId}
                  options={filteredParties.map((party) => ({ value: party.id, label: party.name }))}
                  emptyReason={partyEmpty}
                  required
                />
                <AmountField id="adv-amount" label="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <DateField id="adv-date" label="Date" value={date} onChange={setDate} required />
                {vatApplies ? (
                  <SelectField
                    id="adv-vat"
                    label="VAT"
                    value={withVat}
                    onChange={setWithVat}
                    options={[
                      { value: 'yes', label: `The amount includes VAT at ${vatRate} %` },
                      { value: 'no', label: 'No VAT on this advance' },
                    ]}
                    help={
                      withVat === 'yes' && Number(amount) > 0
                        ? `VAT ${(Number(amount) - Number(amount) / (1 + vatRate / 100)).toFixed(2)} of the amount goes to output VAT now.`
                        : 'Ask your accountant if you are not sure.'
                    }
                  />
                ) : null}
                <SelectField
                  id="adv-cash"
                  label="Cash or bank"
                  className="field-full"
                  value={cashCode}
                  onChange={setCashCode}
                  options={cashAccounts.map((row) => ({ value: row.code, label: `${row.code} · ${row.name}` }))}
                  emptyReason="No spendable cash or bank accounts are available."
                  help="The cash or bank account the money goes into or out of."
                />
                <div className="field field-full">
                  <Button
                    variant="primary"
                    type="submit"
                    disabled={pending || filteredParties.length === 0 || cashAccounts.length === 0}
                  >
                    Issue advance
                  </Button>
                </div>
              </form>
            </div>
          </Card>
        ) : (
          <p>You can view advances. Issuing or applying needs payment or simple-entry write access.</p>
        )}
        {openAdvancesTable}
        {canWrite ? (
          <Card>
            <div className="card-header">
              <div>
                <h2 className="card-title">Allocate or settle</h2>
                <p className="card-subtitle">
                  Use an advance against an invoice or bill, or settle a staff advance with their receipts or the cash they return.
                </p>
              </div>
            </div>
            <div className="card-body">
              {advances.length === 0 ? (
                <p className="adv-empty">No open advances to allocate. Issue an advance first.</p>
              ) : (
                <form onSubmit={apply} className="party-tab-grid">
                  <SelectField
                    id="adv-open"
                    label="Open advance"
                    className="field-full"
                    value={applyId}
                    onChange={setApplyId}
                    options={advances.map((row) => ({
                      value: row.id,
                      label: `${row.partyName} · ${kindLabel(row.kind)} · remaining ${row.remaining.toFixed(2)}`,
                    }))}
                    emptyReason="No open advances to allocate."
                  />
                  {selectedAdvance ? (
                    <>
                      <p className="adv-context field-full">
                        {selectedAdvance.partyName} · remaining {selectedAdvance.remaining.toFixed(2)}
                      </p>
                      <SelectField
                        id="adv-apply-kind"
                        label="Action"
                        value={applyKind}
                        onChange={(v) => setApplyKind(v as typeof applyKind)}
                        options={
                          selectedAdvance.kind === 'staff'
                            ? [
                                { value: 'expense_settle', label: 'Staff expense settlement' },
                                { value: 'return_cash', label: 'Unused cash returned' },
                              ]
                            : [
                                { value: 'apply', label: 'Apply to invoice or bill' },
                                { value: 'refund', label: 'Refund unused' },
                              ]
                        }
                      />
                      {applyKind === 'apply' ? (
                        <SelectField
                          id="adv-doc"
                          label="Invoice or bill"
                          className="field-full"
                          value={documentId}
                          onChange={setDocumentId}
                          options={eligibleDocuments.map((doc) => ({
                            value: doc.id,
                            label: `${doc.documentNumber} · due ${doc.balanceDue.toFixed(2)}`,
                          }))}
                          emptyReason="No eligible open invoice or bill for this party. Staff advances cannot apply to documents."
                        />
                      ) : null}
                      <DateField id="adv-apply-date" label="Date" value={applyDate} onChange={setApplyDate} required />
                      {applyKind === 'expense_settle' ? (
                        <SelectField
                          id="adv-apply-expense"
                          label="Expense account"
                          value={expenseCode}
                          onChange={setExpenseCode}
                          options={expenseAccounts.map((row) => ({ value: row.code, label: `${row.name} (${row.code})` }))}
                          help="What the staff member spent the money on."
                        />
                      ) : null}
                      {movesMoney ? (
                        <SelectField
                          id="adv-apply-cash"
                          label={applyKind === 'refund' && selectedAdvance.kind === 'customer' ? 'Paid from' : 'Received in'}
                          value={applyCash}
                          onChange={setApplyCash}
                          options={cashAccounts.map((row) => ({ value: row.code, label: `${row.name} (${row.code})` }))}
                          emptyReason="No spendable cash or bank accounts are available."
                        />
                      ) : null}
                      <AmountField
                        id="adv-apply-amt"
                        label="Amount"
                        value={applyAmount}
                        onChange={(e) => setApplyAmount(e.target.value)}
                      />
                      <div className="field field-full">
                        <Button type="submit" disabled={pending}>
                          Post allocation
                        </Button>
                      </div>
                    </>
                  ) : null}
                </form>
              )}
            </div>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
