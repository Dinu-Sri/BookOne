'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import {
  dispatchRentalLine,
  extendRentalHire,
  releaseFleetBay,
  returnRentalLine,
  type FleetBayRow,
  type RentalJobLine,
} from '@/app/actions/rental-bookings';
import {
  applyRentalDepositToInvoice,
  collectRentalDeposit,
  invoiceHireCharges,
  openInvoicesForHireOrder,
  refundRentalDeposit,
} from '@/app/actions/rental-money';
import { pushStatusToast } from '@/components/layout/status-toast';
import { StatusBadge } from '@/components/module/list-page';
import { Button, Card } from '@/components/ui/bookone-ui';
import { SelectField } from '@/components/ui/select-field';
import { AmountField } from '@/components/ui/text-field';
import { withFormPending } from '@/components/ui/form-busy';
import { useOperationKey } from '@/lib/use-operation-key';
import { INVOICE_TIMING_LABELS, MAX_RETURN_PHOTOS, type InvoiceTiming } from '@/lib/rental-core';

function outstanding(row: RentalJobLine) {
  if (row.status === 'reserved' || row.status === 'hold') return row.qty - row.dispatchedQty;
  return row.dispatchedQty - row.returnedQty - row.damagedQty - row.missingQty;
}

function money(n: number) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function RentalOpsPanel({
  rows,
  title = 'Hire dispatch / return',
  compact = false,
}: {
  rows: RentalJobLine[];
  title?: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [operationKey, renewOperationKey] = useOperationKey();
  const [openId, setOpenId] = useState<string | null>(null);
  const [goodQty, setGoodQty] = useState('0');
  const [dirtyQty, setDirtyQty] = useState('0');
  const [goodDestination, setGoodDestination] = useState<'warehouse' | 'wash'>('warehouse');
  const [damagedQty, setDamagedQty] = useState('0');
  const [missingQty, setMissingQty] = useState('0');
  const [damageCharge, setDamageCharge] = useState('0');
  const [lateFee, setLateFee] = useState('0');
  const [applyDeposit, setApplyDeposit] = useState(true);
  const [depositAmt, setDepositAmt] = useState('');
  const [refundAmt, setRefundAmt] = useState('');
  const [useFor, setUseFor] = useState<{ documentId: string; invoices: { id: string; documentNumber: string; balanceDue: number }[] } | null>(null);
  const [useInvoiceId, setUseInvoiceId] = useState('');
  const [useAmt, setUseAmt] = useState('');
  const [paymentAccountCode, setPaymentAccountCode] = useState('1000');
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [extendTo, setExtendTo] = useState('');
  const [extraHire, setExtraHire] = useState('');
  const [extendOverlap, setExtendOverlap] = useState(false);
  const [extendReason, setExtendReason] = useState('');

  const jobs = useMemo(() => {
    const map = new Map<string, RentalJobLine>();
    for (const row of rows) {
      if (!map.has(row.documentId)) map.set(row.documentId, row);
    }
    return [...map.values()];
  }, [rows]);

  function openReturn(row: RentalJobLine) {
    const left = Math.max(0, outstanding(row));
    setOpenId(row.id);
    setGoodQty(String(left));
    setDirtyQty('0');
    setGoodDestination(row.defaultTurnaroundHours > 0 ? 'wash' : 'warehouse');
    setDamagedQty('0');
    setMissingQty('0');
    setDamageCharge('0');
    setLateFee('0');
    setApplyDeposit(false);
    setPhotoFiles([]);
  }

  function runDispatch(id: string) {
    startTransition(async () => {
      const res = await dispatchRentalLine(id, operationKey);
      if (!res.ok) {
        pushStatusToast({ kind: 'error', message: res.error ?? 'Dispatch failed' });
        return;
      }
      pushStatusToast({ kind: 'success', message: 'Dispatched to On rent' });
      renewOperationKey();
      router.refresh();
    });
  }

  function runReturn(row: RentalJobLine) {
    startTransition(async () => {
      const res = await returnRentalLine({
        bookingLineId: row.id,
        goodQty: Number(goodQty) || 0,
        dirtyQty: Number(dirtyQty) || 0,
        damagedQty: Number(damagedQty) || 0,
        missingQty: Number(missingQty) || 0,
        goodDestination,
        photos: photoFiles,
        operationKey,
      });
      if (!res.ok) {
        pushStatusToast({ kind: 'error', message: res.error ?? 'Return failed' });
        return;
      }
      pushStatusToast({ kind: 'success', message: 'Return recorded' });
      renewOperationKey();
      setOpenId(null);
      setPhotoFiles([]);
      router.refresh();
    });
  }

  function runExtend(job: RentalJobLine) {
    if (!extendTo) {
      pushStatusToast({ kind: 'error', message: 'Pick a new hire-to date.' });
      return;
    }
    startTransition(async () => {
      const res = await extendRentalHire({
        documentId: job.documentId,
        hireTo: extendTo,
        confirmOverlap: extendOverlap,
        overlapOverrideReason: extendReason || null,
      });
      if (!res.ok) {
        pushStatusToast({ kind: 'error', message: res.error ?? 'Could not extend hire' });
        return;
      }
      pushStatusToast({
        kind: 'success',
        message: `Hire extended to ${res.hireTo}. Invoice extra hire separately if agreed.`,
      });
      setExtendTo('');
      setExtendOverlap(false);
      setExtendReason('');
      router.refresh();
    });
  }

  function runCollect(documentId: string) {
    const amount = money(Number(depositAmt) || 0);
    if (amount <= 0) {
      pushStatusToast({ kind: 'error', message: 'Enter a deposit amount.' });
      return;
    }
    startTransition(async () => {
      const res = await collectRentalDeposit({
        documentId,
        amount,
        paymentAccountCode,
        operationKey,
      });
      if (!res.ok) {
        pushStatusToast({ kind: 'error', message: res.error ?? 'Deposit failed' });
        return;
      }
      pushStatusToast({ kind: 'success', message: 'Deposit collected to 2400' });
      renewOperationKey();
      setDepositAmt('');
      router.refresh();
    });
  }

  function runRefund(documentId: string, open: number) {
    const amount = money(Number(refundAmt) || open);
    startTransition(async () => {
      const res = await refundRentalDeposit({
        documentId,
        amount,
        paymentAccountCode,
        operationKey,
      });
      if (!res.ok) {
        pushStatusToast({ kind: 'error', message: res.error ?? 'Refund failed' });
        return;
      }
      pushStatusToast({ kind: 'success', message: 'Deposit refunded' });
      renewOperationKey();
      setRefundAmt('');
      router.refresh();
    });
  }

  function openUseDeposit(documentId: string) {
    startTransition(async () => {
      const invoices = await openInvoicesForHireOrder(documentId);
      setUseFor({ documentId, invoices });
      setUseInvoiceId(invoices[0]?.id ?? '');
      setUseAmt('');
    });
  }

  function runUseDeposit(open: number) {
    if (!useFor || !useInvoiceId) return;
    const invoice = useFor.invoices.find((i) => i.id === useInvoiceId);
    const amount = money(Number(useAmt) || Math.min(open, invoice?.balanceDue ?? 0));
    const { documentId } = useFor;
    startTransition(() => {
      void withFormPending(async () => {
        const res = await applyRentalDepositToInvoice({ documentId, invoiceId: useInvoiceId, amount, operationKey });
        if (!res.ok) {
          pushStatusToast({ kind: 'error', message: res.error ?? 'Could not use the deposit' });
          return;
        }
        pushStatusToast({ kind: 'success', message: `Deposit used for ${invoice?.documentNumber ?? 'the invoice'}` });
        renewOperationKey();
        setUseFor(null);
        router.refresh();
      });
    });
  }

  function runInvoiceCharges(documentId: string) {
    const charge = money(Number(damageCharge) || 0);
    const fee = money(Number(lateFee) || 0);
    const extra = money(Number(extraHire) || 0);
    if (charge + fee + extra <= 0) {
      pushStatusToast({
        kind: 'error',
        message: 'Enter an agreed damage, late-fee, or extra hire amount. Dirty returns do not create a charge.',
      });
      return;
    }
    startTransition(async () => {
      const inv = await invoiceHireCharges({
        documentId,
        damageCharge: charge,
        lateFee: fee,
        extraHire: extra,
        applyDeposit,
        operationKey,
      });
      if (!inv.ok) {
        pushStatusToast({ kind: 'error', message: inv.error ?? 'Could not invoice hire charges' });
        return;
      }
      pushStatusToast({ kind: 'success', message: 'Hire charges invoiced' });
      renewOperationKey();
      setDamageCharge('0');
      setLateFee('0');
      setExtraHire('');
      setApplyDeposit(false);
      router.refresh();
    });
  }

  if (rows.length === 0) {
    return compact ? null : (
      <Card>
        <div className="card-body">
          <h2 className="card-title">{title}</h2>
          <p style={{ color: 'var(--ink-muted)', margin: 0 }}>No reserved or on-rent hire lines.</p>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <div className="card-body" style={{ padding: 0 }}>
        <div style={{ padding: '14px 16px 0' }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            {title}
          </h2>
          <p style={{ color: 'var(--ink-muted)', fontSize: 13, margin: '6px 0 12px' }}>
            Dispatch moves fleet to On rent. Return splits good / dirty / damaged / missing. Dirty kit goes
            to wash with no charge. Agreed damage, late-fee, or extra-hire amounts are invoiced separately.
            Deposits sit on 2400 until refunded or applied to those invoices.
          </p>
        </div>

        {jobs.map((job) => (
          <div
            key={job.documentId}
            style={{
              margin: '0 16px 12px',
              padding: 12,
              border: '1px solid var(--line)',
              borderRadius: 10,
              display: 'grid',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <strong>{job.documentNumber}</strong>
                <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{job.partyName}</div>
              </div>
              <div style={{ fontSize: 13 }}>
                Deposit open <strong>LKR {job.depositOpen.toFixed(2)}</strong>
                <span style={{ color: 'var(--ink-soft)' }}>
                  {' '}
                  · held {job.depositHeld.toFixed(2)} · applied {job.depositApplied.toFixed(2)}
                </span>
                <div style={{ color: 'var(--ink-soft)', fontSize: 12 }}>
                  Invoice {INVOICE_TIMING_LABELS[(job.invoiceTiming as InvoiceTiming) || 'on_confirm'] ?? job.invoiceTiming}
                  {' · '}
                  {job.eventHireFrom} → {job.eventHireTo}
                </div>
              </div>
            </div>
            <div className="cluster" style={{ gap: 8, flexWrap: 'wrap' }}>
              <label style={{ fontSize: 11 }}>
                Tender
                <select
                  className="input"
                  value={paymentAccountCode}
                  onChange={(e) => setPaymentAccountCode(e.target.value)}
                  aria-label="Deposit payment account"
                >
                  <option value="1000">Cash 1000</option>
                  <option value="1100">Bank 1100</option>
                  <option value="1200">Card 1200</option>
                </select>
              </label>
              <input
                className="input"
                style={{ width: 120 }}
                inputMode="decimal"
                placeholder="Amount"
                value={depositAmt}
                onChange={(e) => setDepositAmt(e.target.value)}
                aria-label="Deposit amount"
              />
              <Button
                variant="secondary"
                type="button"
                disabled={pending}
                onClick={() => runCollect(job.documentId)}
              >
                Collect deposit
              </Button>
              {job.depositOpen > 0 ? (
                <>
                  <input
                    className="input"
                    style={{ width: 120 }}
                    inputMode="decimal"
                    placeholder={String(job.depositOpen)}
                    value={refundAmt}
                    onChange={(e) => setRefundAmt(e.target.value)}
                    aria-label="Refund amount"
                  />
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={pending}
                    onClick={() => runRefund(job.documentId, job.depositOpen)}
                  >
                    Refund deposit
                  </Button>
                  <Button variant="ghost" type="button" disabled={pending} onClick={() => openUseDeposit(job.documentId)}>
                    Use for an invoice
                  </Button>
                </>
              ) : null}
            </div>
            {useFor?.documentId === job.documentId ? (
              useFor.invoices.length === 0 ? (
                <p className="field-help">This customer has no invoice left to pay.</p>
              ) : (
                <div className="cluster" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
                  <SelectField
                    id={`use-deposit-invoice-${job.documentId}`}
                    label="Invoice"
                    value={useInvoiceId}
                    onChange={setUseInvoiceId}
                    options={useFor.invoices.map((i) => ({ value: i.id, label: `${i.documentNumber} · LKR ${i.balanceDue.toFixed(2)} to pay` }))}
                  />
                  <AmountField
                    id={`use-deposit-amount-${job.documentId}`}
                    label="Amount"
                    placeholder={String(Math.min(job.depositOpen, useFor.invoices.find((i) => i.id === useInvoiceId)?.balanceDue ?? 0))}
                    value={useAmt}
                    onChange={(e) => setUseAmt(e.target.value)}
                    help="The deposit pays this much of the invoice."
                  />
                  <Button variant="secondary" type="button" disabled={pending || !useInvoiceId} onClick={() => runUseDeposit(job.depositOpen)}>
                    Use deposit
                  </Button>
                  <Button variant="ghost" type="button" disabled={pending} onClick={() => setUseFor(null)}>
                    Cancel
                  </Button>
                </div>
              )
            ) : null}
            {rows.some(
              (r) =>
                r.documentId === job.documentId && (r.status === 'reserved' || r.status === 'dispatched'),
            ) ? (
              <div className="cluster" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
                <label style={{ fontSize: 11 }}>
                  Extend hire to
                  <input
                    className="input"
                    type="date"
                    min={job.eventHireTo}
                    value={extendTo}
                    onChange={(e) => setExtendTo(e.target.value)}
                  />
                </label>
                <label className="party-check" style={{ fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={extendOverlap}
                    onChange={(e) => setExtendOverlap(e.target.checked)}
                  />
                  Confirm overlap
                </label>
                <input
                  className="input"
                  style={{ minWidth: 180 }}
                  placeholder="Overlap reason"
                  value={extendReason}
                  onChange={(e) => setExtendReason(e.target.value)}
                />
                <Button variant="secondary" type="button" disabled={pending} onClick={() => runExtend(job)}>
                  Extend hire
                </Button>
              </div>
            ) : null}
            <div className="cluster" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
              <label style={{ fontSize: 11 }}>
                Agreed damage (4450)
                <input
                  className="input"
                  style={{ width: 120 }}
                  inputMode="decimal"
                  value={damageCharge}
                  onChange={(e) => setDamageCharge(e.target.value)}
                  aria-label="Agreed damage charge"
                />
              </label>
              <label style={{ fontSize: 11 }}>
                Agreed late fee (4450)
                <input
                  className="input"
                  style={{ width: 120 }}
                  inputMode="decimal"
                  value={lateFee}
                  onChange={(e) => setLateFee(e.target.value)}
                  aria-label="Agreed late fee"
                />
              </label>
              <label style={{ fontSize: 11 }}>
                Extra hire (4400)
                <input
                  className="input"
                  style={{ width: 120 }}
                  inputMode="decimal"
                  placeholder="0"
                  value={extraHire}
                  onChange={(e) => setExtraHire(e.target.value)}
                  aria-label="Agreed extra hire"
                />
              </label>
              {job.depositOpen > 0 ? (
                <label className="party-check" style={{ fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={applyDeposit}
                    onChange={(e) => setApplyDeposit(e.target.checked)}
                  />
                  Apply deposit (open {job.depositOpen.toFixed(2)})
                </label>
              ) : null}
              <Button
                variant="secondary"
                type="button"
                disabled={pending}
                onClick={() => runInvoiceCharges(job.documentId)}
              >
                Invoice hire charges
              </Button>
            </div>
          </div>
        ))}

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Job</th>
                <th>Item</th>
                <th>Period</th>
                <th>Qty</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div style={{ fontWeight: 700 }}>{row.documentNumber}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
                      {row.partyName}
                      {row.venue ? ` · ${row.venue}` : ''}
                    </div>
                  </td>
                  <td>
                    <div style={{ fontWeight: 650 }}>{row.productName}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
                      {row.sku}
                      {row.serials?.length ? ` · ${row.serials.join(', ')}` : ''}
                    </div>
                  </td>
                  <td style={{ whiteSpace: 'nowrap', fontSize: 13 }}>
                    {row.hireFrom} → {row.hireTo}
                  </td>
                  <td style={{ fontSize: 13 }}>
                    {row.qty}
                    {row.dispatchedQty > 0 ? (
                      <div style={{ color: 'var(--ink-soft)', fontSize: 12 }}>
                        out {row.dispatchedQty}
                        {row.returnedQty || row.damagedQty || row.missingQty
                          ? ` · back ${row.returnedQty} / dmg ${row.damagedQty} / miss ${row.missingQty}`
                          : ''}
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <StatusBadge status={row.overdue ? 'overdue' : row.status} />
                  </td>
                  <td>
                    {row.returnPhotoUrls.length > 0 ? (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
                        {row.returnPhotoUrls.map((url) => (
                          <a key={url} href={url} target="_blank" rel="noreferrer">
                            <img
                              src={url}
                              alt="Return inspection"
                              width={48}
                              height={48}
                              style={{
                                width: 48,
                                height: 48,
                                objectFit: 'cover',
                                borderRadius: 6,
                                border: '1px solid var(--line)',
                              }}
                            />
                          </a>
                        ))}
                      </div>
                    ) : null}
                    {row.status === 'reserved' ? (
                      <Button
                        variant="primary"
                        type="button"
                        disabled={pending}
                        onClick={() => runDispatch(row.id)}
                      >
                        Dispatch
                      </Button>
                    ) : row.status === 'dispatched' ? (
                      openId === row.id ? (
                        <div style={{ display: 'grid', gap: 6, minWidth: 200 }}>
                          <label style={{ fontSize: 11 }}>
                            Good
                            <input
                              className="input"
                              inputMode="decimal"
                              value={goodQty}
                              onChange={(e) => setGoodQty(e.target.value)}
                            />
                          </label>
                          <label style={{ fontSize: 11 }}>
                            Good goes to
                            <select
                              className="input"
                              value={goodDestination}
                              onChange={(e) =>
                                setGoodDestination(e.target.value === 'wash' ? 'wash' : 'warehouse')
                              }
                            >
                              <option value="warehouse">Warehouse</option>
                              <option value="wash">Wash / turnaround</option>
                            </select>
                          </label>
                          <label style={{ fontSize: 11 }}>
                            Dirty (wash)
                            <input
                              className="input"
                              inputMode="decimal"
                              value={dirtyQty}
                              onChange={(e) => setDirtyQty(e.target.value)}
                            />
                          </label>
                          <label style={{ fontSize: 11 }}>
                            Damaged
                            <input
                              className="input"
                              inputMode="decimal"
                              value={damagedQty}
                              onChange={(e) => setDamagedQty(e.target.value)}
                            />
                          </label>
                          <label style={{ fontSize: 11 }}>
                            Missing
                            <input
                              className="input"
                              inputMode="decimal"
                              value={missingQty}
                              onChange={(e) => setMissingQty(e.target.value)}
                            />
                          </label>
                          <p style={{ fontSize: 11, color: 'var(--ink-soft)', margin: 0 }}>
                            Dirty/damaged qty only moves stock. Invoice an agreed amount with Invoice hire
                            charges. Default charge is 0.
                          </p>
                          <label style={{ fontSize: 11 }}>
                            Return photos (max {MAX_RETURN_PHOTOS})
                            <input
                              className="input"
                              type="file"
                              accept="image/*"
                              multiple
                              onChange={(e) =>
                                setPhotoFiles(Array.from(e.target.files ?? []).slice(0, MAX_RETURN_PHOTOS))
                              }
                            />
                          </label>
                          {photoFiles.length > 0 ? (
                            <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>
                              {photoFiles.length} photo{photoFiles.length === 1 ? '' : 's'} selected
                            </div>
                          ) : null}
                          <div className="cluster" style={{ gap: 6 }}>
                            <Button
                              variant="primary"
                              type="button"
                              disabled={pending}
                              onClick={() => runReturn(row)}
                            >
                              Record return
                            </Button>
                            <Button variant="ghost" type="button" onClick={() => setOpenId(null)}>
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <Button variant="secondary" type="button" onClick={() => openReturn(row)}>
                          Return
                        </Button>
                      )
                    ) : null}
                    {compact ? null : (
                      <div style={{ marginTop: 6 }}>
                        <Link
                          href={
                            row.documentType === 'quotation'
                              ? `/sales/quotations/${row.documentId}/edit`
                              : row.documentType === 'sales_order'
                                ? '/sales/orders'
                                : `/sales/invoices/${row.documentId}`
                          }
                        >
                          <Button variant="ghost" type="button">
                            Open doc
                          </Button>
                        </Link>
                        <Link href={`/inventory/on-rent/${row.documentId}/packing`}>
                          <Button variant="ghost" type="button">
                            Packing list
                          </Button>
                        </Link>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}

export function FleetBayPanel({ rows }: { rows: FleetBayRow[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [operationKey, renewOperationKey] = useOperationKey();
  if (rows.length === 0) return null;
  function markReady(row: FleetBayRow) {
    startTransition(async () => {
      const res = await releaseFleetBay({
        productId: row.productId,
        locationId: row.locationId,
        qty: row.qty,
        operationKey,
      });
      if (!res.ok) {
        pushStatusToast({ kind: 'error', message: res.error ?? 'Could not mark ready' });
        return;
      }
      renewOperationKey();
      pushStatusToast({
        kind: 'success',
        message: `${row.sku} moved from ${row.locationName} to warehouse`,
      });
      router.refresh();
    });
  }
  return (
    <Card>
      <div className="card-body">
        <h2 className="card-title" style={{ margin: 0 }}>
          Wash / repair
        </h2>
        <p style={{ color: 'var(--ink-muted)', fontSize: 13, margin: '6px 0 12px' }}>
          Dirty returns sit in Wash. Damaged kit sits in Repair until you mark it ready for the
          warehouse.
        </p>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Bay</th>
                <th>Qty</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.productId}-${row.locationId}`}>
                  <td>
                    <div style={{ fontWeight: 650 }}>{row.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{row.sku}</div>
                  </td>
                  <td>
                    <StatusBadge status={row.locationType} />
                  </td>
                  <td>{row.qty}</td>
                  <td>
                    <Button
                      variant="secondary"
                      type="button"
                      disabled={pending}
                      onClick={() => markReady(row)}
                    >
                      Mark ready
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}
