import { notFound, redirect } from 'next/navigation';
import { getWithholdingCertificate } from '@/app/actions/withholding';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { PrintSheetButton } from '@/components/print/print-sheet-button';
import { Badge } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess } from '@/lib/access';

export const metadata = { title: 'Withholding tax certificate' };

export default async function WithholdingCertificatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let cert;
  try {
    [tenant, cert] = await Promise.all([getTenantInfo(), getWithholdingCertificate(id)]);
  } catch {
    redirect(`/login?from=/purchase/withholding/${id}`);
  }
  await assertScreenAccess('/purchase/withholding', 'read');
  if (!cert) notFound();
  const status =
    cert.status === 'paid'
      ? { word: 'Paid to the IRD', tone: 'success' as const }
      : cert.status === 'reversed'
        ? { word: 'Payment undone', tone: 'neutral' as const }
        : { word: 'To pay to the IRD', tone: 'warning' as const };

  return (
    <BookOneShell active="Withholding tax" tenant={tenant}>
      <div className="workspace ux-page wht-cert">
        <div className="wht-cert-actions">
          <FormBackLink href={`/purchase/withholding?month=${cert.month}`} parent="Withholding tax" />
        </div>
        <section className="ux-card wht-sheet" aria-label="Certificate">
          <header className="wht-sheet-head">
            <div>
              <h1>
                Withholding tax certificate {cert.certificateNumber} <Badge tone={status.tone}>{status.word}</Badge>
              </h1>
              <p>
                {cert.company.name} kept this tax from a payment to {cert.supplier}
                {cert.status === 'paid' ? ` and paid it to the Inland Revenue Department on ${cert.remittedOn}.` : '.'}
              </p>
            </div>
            <div className="wht-cert-actions">
              <PrintSheetButton label="Print certificate" className="button primary" />
            </div>
          </header>
          <div className="ux-card-body">
            <dl className="wht-cert-facts">
              <div>
                <dt>Paid by</dt>
                <dd>{cert.company.name}</dd>
              </div>
              <div>
                <dt>Company TIN</dt>
                <dd>{cert.company.tin ?? 'Not set in Company profile'}</dd>
              </div>
              <div>
                <dt>Paid to</dt>
                <dd>
                  {cert.supplier}
                  {cert.supplierAddress ? <span className="wht-sub">{cert.supplierAddress}</span> : null}
                </dd>
              </div>
              <div>
                <dt>Supplier TIN</dt>
                <dd>{cert.supplierTin ?? 'Not given'}</dd>
              </div>
              <div>
                <dt>Nature of payment</dt>
                <dd>{cert.kind ?? 'Payment'}</dd>
              </div>
              <div>
                <dt>Date of payment · bill</dt>
                <dd>
                  {cert.deductedOn} · {cert.billNumber}
                </dd>
              </div>
            </dl>
            <dl className="ux-statement wht-basis" aria-label="How the tax was worked out">
              <div>
                <dt>This payment (full bill) </dt>
                <dd>{formatLKR2(cert.gross)}</dd>
              </div>
              <div>
                <dt>Paid to this supplier in {cert.month} </dt>
                <dd>{formatLKR2(cert.monthGross)}</dd>
              </div>
              <div>
                <dt>Tax kept in {cert.month} (all certificates) </dt>
                <dd>{formatLKR2(cert.monthKept)}</dd>
              </div>
              <div className="is-total">
                <dt>Tax kept on this certificate ({cert.ratePercent} %) </dt>
                <dd>{formatLKR2(cert.amount)}</dd>
              </div>
              <div>
                <dt>Paid to the supplier </dt>
                <dd>{formatLKR2(cert.paidToSupplier)}</dd>
              </div>
              <div>
                <dt>Paid to the IRD </dt>
                <dd>{cert.status === 'paid' ? `${cert.remittedOn} · reference ${cert.remittanceReference}` : 'Not yet'}</dd>
              </div>
            </dl>
            <p className="wht-note">
              Tax is worked out on everything paid to the supplier in the month once it is over the threshold, so the payment that crosses the
              threshold also carries the tax of the month&apos;s earlier payments.
            </p>
            <div className="wht-cert-sign">
              <span>Prepared by</span>
              <span>Authorised signature</span>
            </div>
          </div>
        </section>
      </div>
    </BookOneShell>
  );
}
