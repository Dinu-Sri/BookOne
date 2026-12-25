'use client';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { FormFooter, FormShell } from '@/components/ui/form-shell';
import { SelectField } from '@/components/ui/select-field';
import { AmountField } from '@/components/ui/text-field';
import { withFormPending } from '@/components/ui/form-busy';
import { useOperationKey } from '@/lib/use-operation-key';
import { postOpeningBalances, previewOpening } from '@/app/actions/opening-balances';

type Line = { id: string; accountCode: string; partyId: string; debit: string; credit: string };

function newId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `line-${Date.now()}-${Math.random()}`;
}

function parseAmount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (!/^-?\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  return Number(trimmed);
}

export function CoaOpening({
  accounts,
  parties,
}: {
  accounts: Array<{ code: string; name: string; isGroup?: string | null; needsParty: boolean }>;
  parties: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const posting = accounts.filter((row) => row.isGroup !== '1');
  const needsParty = new Set(posting.filter((row) => row.needsParty).map((row) => row.code));
  const [date, setDate] = useState(() => sriLankaToday());
  const [lines, setLines] = useState<Line[]>([{ id: newId(), accountCode: posting[0]?.code ?? '', partyId: '', debit: '', credit: '' }]);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [operationKey] = useOperationKey();
  const [pending, start] = useTransition();

  const accountOptions = posting.map((account) => ({
    value: account.code,
    label: `${account.code} · ${account.name}`,
  }));

  function payloadKey() {
    return JSON.stringify({ date, lines: lines.map((line) => ({ accountCode: line.accountCode, partyId: line.partyId, debit: line.debit, credit: line.credit })) });
  }

  function parsed() {
    return lines.map((line) => ({
      accountCode: line.accountCode,
      ...(needsParty.has(line.accountCode) && line.partyId ? { partyId: line.partyId } : {}),
      debit: parseAmount(line.debit) ?? Number.NaN,
      credit: parseAmount(line.credit) ?? Number.NaN,
    }));
  }

  const totals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const line of lines) {
      debit += parseAmount(line.debit) ?? 0;
      credit += parseAmount(line.credit) ?? 0;
    }
    return { debit, credit, diff: Math.round((debit - credit) * 100) / 100 };
  }, [lines]);

  const stale = Boolean(previewKey && previewKey !== payloadKey());
  const postReason = !previewKey
    ? 'Preview this exact date and these lines before posting.'
    : stale
      ? 'Lines or date changed. Preview again before posting.'
      : null;

  function runPreview() {
    setError(null);
    const invalid = parsed().find((line) => Number.isNaN(line.debit) || Number.isNaN(line.credit));
    if (invalid) {
      setError('Enter amounts as numbers with up to two decimal places. Blank is zero.');
      return;
    }
    start(() => {
      void (async () => {
        const result = await previewOpening({ effectiveDate: date, lines: parsed() });
        if (!result.ok) {
          setError(result.error);
          setPreviewText(null);
          setPreviewKey(null);
          return;
        }
        setPreviewKey(payloadKey());
        setPreviewText(
          `Balanced preview: debits ${result.data.debitTotal.toFixed(2)} / credits ${result.data.creditTotal.toFixed(2)}. One posting will be created.`,
        );
      })();
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (stale || !previewKey) {
      setError('Preview this exact date and these lines before posting.');
      return;
    }
    start(() => {
      void withFormPending(async () => {
        const preview = await previewOpening({ effectiveDate: date, lines: parsed() });
        if (!preview.ok) {
          setError(preview.error);
          return;
        }
        const result = await postOpeningBalances({ effectiveDate: date, lines: parsed(), operationKey });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        router.push('/accounts');
        router.refresh();
      });
    });
  }

  return (
    <FormShell
      backHref="/accounts"
      backParent="Accounts"
      title="Opening balances"
      size="wide"
      footer={
        <FormFooter>
          {postReason ? (
            <p className="field-help" id="open-post-reason">
              {postReason}
            </p>
          ) : null}
          <Button type="button" onClick={() => router.push('/accounts')}>
            Cancel
          </Button>
          <Button type="button" onClick={runPreview} disabled={pending}>
            Preview
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="coa-opening"
            disabled={pending || !previewKey || stale}
            aria-describedby={postReason ? 'open-post-reason' : undefined}
          >
            Post opening
          </Button>
        </FormFooter>
      }
    >
      <form id="coa-opening" onSubmit={submit}>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {stale ? (
          <p className="form-error" role="status">
            Lines or date changed. Preview again before posting.
          </p>
        ) : null}
        <p className="field-help" style={{ marginBottom: 12 }}>
          Enter what each account held on the day you start using BookOne. Debits and credits must be equal, then
          Preview and Post.
        </p>
        <p className="field-help" style={{ marginBottom: 12 }}>
          <strong>Bank example:</strong> your statement shows Rs 250,000 on 1 October. Line 1: your bank account,
          Debit 250,000. Line 2: 3000 · Owner Equity, Credit 250,000. Use the same date as your first bank statement.
        </p>
        <DateField id="open-date" label="Effective date" value={date} onChange={setDate} required className="opening-date" />
        <div className="opening-editor">
          <div className="opening-line-head" aria-hidden>
            <span>Account</span>
            <span className="num">Debit</span>
            <span className="num">Credit</span>
            <span />
          </div>
          {lines.map((line, index) => (
            <div key={line.id} className="opening-line-grid" data-line={index + 1}>
              <div className="opening-account">
                <SelectField
                  id={`open-code-${line.id}`}
                  label={`Account, line ${index + 1}`}
                  value={line.accountCode}
                  onChange={(accountCode) => setLines((cur) => cur.map((row) => (row.id === line.id ? { ...row, accountCode } : row)))}
                  options={accountOptions}
                  emptyReason="No posting accounts are available."
                />
                {needsParty.has(line.accountCode) ? (
                  <SelectField
                    id={`open-party-${line.id}`}
                    label={`Customer, supplier or staff member, line ${index + 1}`}
                    placeholder="Choose whose balance this is…"
                    value={line.partyId}
                    onChange={(partyId) => setLines((cur) => cur.map((row) => (row.id === line.id ? { ...row, partyId } : row)))}
                    options={parties.map((party) => ({ value: party.id, label: party.name }))}
                    emptyReason="Add the customer, supplier or staff member first."
                    searchable
                  />
                ) : null}
              </div>
              <AmountField
                id={`open-dr-${line.id}`}
                label={`Debit, line ${index + 1}`}
                value={line.debit}
                onChange={(e) => setLines((cur) => cur.map((row) => (row.id === line.id ? { ...row, debit: e.target.value } : row)))}
              />
              <AmountField
                id={`open-cr-${line.id}`}
                label={`Credit, line ${index + 1}`}
                value={line.credit}
                onChange={(e) => setLines((cur) => cur.map((row) => (row.id === line.id ? { ...row, credit: e.target.value } : row)))}
              />
              <div className="opening-action">
                <Button
                  id={`open-remove-${line.id}`}
                  className="opening-remove"
                  type="button"
                  disabled={lines.length <= 1}
                  aria-label={`Remove line ${index + 1}`}
                  onClick={() => setLines((cur) => cur.filter((row) => row.id !== line.id))}
                >
                  Remove
                </Button>
              </div>
            </div>
          ))}
          <div className="opening-review">
            <span>Totals</span>
            <span className="num">Debits {totals.debit.toFixed(2)}</span>
            <span className="num">Credits {totals.credit.toFixed(2)}</span>
            <span>Diff {totals.diff.toFixed(2)}</span>
          </div>
          {previewText && !stale ? (
            <p className="form-success" role="status">
              {previewText}
            </p>
          ) : null}
          <div className="opening-editor-actions">
            <Button
              type="button"
              onClick={() =>
                setLines((cur) => [...cur, { id: newId(), accountCode: posting[0]?.code ?? '', partyId: '', debit: '', credit: '' }])
              }
            >
              Add line
            </Button>
          </div>
        </div>
      </form>
    </FormShell>
  );
}
