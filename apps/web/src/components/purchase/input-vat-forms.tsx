'use client';

import { useRouter } from 'next/navigation';
import { useTransition, useState } from 'react';
import { postInputVatTrueUp } from '@/app/actions/input-vat';
import { formatLKR2 } from '@/components/module/list-page';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import Link from 'next/link';
import { useOperationKey } from '@/lib/use-operation-key';

type Plan = {
  yearStart: string;
  yearEnd: string;
  taxableSupplies: number;
  totalSupplies: number;
  commonVat: number;
  claimed: number;
  entitlement: number;
  adjustment: number;
};

/**
 * Purchase → Input VAT → Year-end adjustment (design sections 3 and 6): the year's common VAT corrected to its actual share of
 * taxable sales. The figures are a statement; the server works them out again and refuses a difference.
 */
export function TrueUpForm({ plan, accountCode, yearEnded, posted }: { plan: Plan; accountCode: string; yearEnded: boolean; posted: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [operationKey] = useOperationKey();
  const [error, setError] = useState<string | null>(null);
  const ratio = plan.totalSupplies > 0 ? (plan.taxableSupplies / plan.totalSupplies) * 100 : null;
  const up = plan.adjustment > 0;
  const blocked = posted
    ? 'This year already has an adjustment. Undo its entry on the Journal to post it again.'
    : !yearEnded
      ? `The year ends on ${plan.yearEnd}. Post the adjustment on or after that day, before its last month is locked.`
      : plan.totalSupplies <= 0
        ? 'The year has no sales, so there is no ratio to adjust to.'
        : null;

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const ok = await askConfirm({
          title: `Post the year-end adjustment of ${formatLKR2(Math.abs(plan.adjustment))}?`,
          message: up
            ? `Input VAT goes up by ${formatLKR2(plan.adjustment)} and account ${accountCode} goes down. Dated ${plan.yearEnd}.`
            : plan.adjustment < 0
              ? `Input VAT goes down by ${formatLKR2(-plan.adjustment)} and account ${accountCode} takes it as a cost. Dated ${plan.yearEnd}.`
              : 'Nothing to post: the year claimed exactly its share. The adjustment is recorded as done.',
          confirmLabel: 'Post adjustment',
        });
        if (!ok) return;
        const r = await postInputVatTrueUp({ yearStart: plan.yearStart, yearEnd: plan.yearEnd, adjustment: plan.adjustment, operationKey });
        if (!r.ok) {
          setError(r.error);
          return;
        }
        pushStatusToast({ kind: 'success', message: `Year-end adjustment posted: ${formatLKR2(r.adjustment)}.` });
        router.refresh();
      });
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="Year-end adjustment">
      <div className="ux-card-head">
        <h2>Year-end adjustment · {plan.yearStart} to {plan.yearEnd}</h2>
        <span>Dated the last day of the year</span>
      </div>
      <dl className="ux-statement ivat-statement">
        <div>
          <dt>Taxable sales in the year</dt>
          <dd>{formatLKR2(plan.taxableSupplies)}</dd>
        </div>
        <div>
          <dt>All sales in the year</dt>
          <dd>{formatLKR2(plan.totalSupplies)}</dd>
        </div>
        <div>
          <dt>Actual share</dt>
          <dd>{ratio == null ? '—' : `${ratio.toFixed(2)} %`}</dd>
        </div>
        <div>
          <dt>VAT on shared costs</dt>
          <dd>{formatLKR2(plan.commonVat)}</dd>
        </div>
        <div>
          <dt>Claimed during the year</dt>
          <dd>{formatLKR2(plan.claimed)}</dd>
        </div>
        <div>
          <dt>May be claimed at the actual share</dt>
          <dd>{formatLKR2(plan.entitlement)}</dd>
        </div>
        <div className="is-total">
          <dt>{up ? 'Claim more' : plan.adjustment < 0 ? 'Give back' : 'Adjustment'}</dt>
          <dd>{formatLKR2(Math.abs(plan.adjustment))}</dd>
        </div>
      </dl>
      {blocked ? (
        <p className="field-help ivat-msg" role="note">
          {blocked}
        </p>
      ) : null}
      {error ? (
        <p className="field-error ivat-msg" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Button type="submit" variant="primary" disabled={pending || Boolean(blocked)}>
          Post adjustment
        </Button>
      </div>
    </form>
  );
}

type DocRow = {
  id: string;
  documentId: string;
  documentNumber: string;
  documentType: string;
  issueDate: string;
  partyName: string;
  month: string;
  use: 'exempt' | 'common';
  basis: string;
  num: string;
  den: string;
  vat: number;
  claimable: number;
  blocked: number;
  reversed: boolean;
};

const BASIS: Record<string, string> = {
  month_to_date: "Month's sales so far",
  fixed: 'Provisional ratio',
  fallback_fixed: 'Provisional (no sales yet)',
  de_minimis: 'Below the claim-all amount',
  source_document: 'As the original bill',
  none: 'Exempt use',
};

function ratioText(r: DocRow): string {
  if (r.use === 'exempt') return '0 %';
  const num = Number(r.num);
  const den = Number(r.den);
  return den > 0 ? `${((num / den) * 100).toFixed(2)} %` : '—';
}

/** Documents tab: each apportioned purchase, 10 a page, filtered by month and use (LIST_TABLE_UX_GUIDE). */
export function InputVatDocuments({ rows }: { rows: DocRow[] }) {
  const [month, setMonth] = useState('');
  const [use, setUse] = useState('');
  const months = [...new Set(rows.map((r) => r.month))];
  const shown = rows.filter((r) => (!month || r.month === month) && (!use || r.use === use));
  const href = (r: DocRow) => (r.documentType === 'cash_purchase' ? `/purchase/expenses/${r.documentId}` : r.documentType === 'purchase_return' ? `/purchase/returns` : `/purchase/purchases/${r.documentId}`);
  return (
    <section className="ux-card" aria-label="Documents">
      <div className="ux-card-head">
        <h2>Purchases with VAT not all claimed</h2>
        <span>Taxable-use purchases claim all their VAT and are not listed</span>
      </div>
      <div className="ux-card-body ux-filter-row">
        <SelectField
          id="ivat-month"
          label="Month"
          value={month}
          onChange={setMonth}
          options={[{ value: '', label: 'All months' }, ...months.map((m) => ({ value: m, label: m }))]}
        />
        <SelectField
          id="ivat-use"
          label="Use"
          value={use}
          onChange={setUse}
          options={[
            { value: '', label: 'Exempt and shared' },
            { value: 'common', label: 'Shared (both)' },
            { value: 'exempt', label: 'Exempt sales' },
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <p className="ux-empty">No purchases here yet.</p>
      ) : (
        <PagedTable
          className="table ivat-table"
          head={
            <tr>
              <th>Document</th>
              <th>Date</th>
              <th>Supplier</th>
              <th>Use</th>
              <th>Ratio</th>
              <th className="num">VAT</th>
              <th className="num">Claimed</th>
              <th className="num">Added to cost</th>
            </tr>
          }
          rows={shown.map((r) => (
            <tr key={r.id} className={r.reversed ? 'is-muted' : undefined}>
              <td>
                <Link href={href(r)}>{r.documentNumber || 'Document'}</Link>
                {r.reversed ? (
                  <>
                    {' '}
                    <Badge tone="neutral">Undone</Badge>
                  </>
                ) : null}
              </td>
              <td>{r.issueDate}</td>
              <td className="ivat-wrap">{r.partyName}</td>
              <td>{r.use === 'common' ? 'Shared' : 'Exempt'}</td>
              <td title={BASIS[r.basis] ?? r.basis}>{ratioText(r)}</td>
              <td className="num">{formatLKR2(r.vat)}</td>
              <td className="num">{formatLKR2(r.claimable)}</td>
              <td className="num">{formatLKR2(r.blocked)}</td>
            </tr>
          ))}
        />
      )}
    </section>
  );
}
