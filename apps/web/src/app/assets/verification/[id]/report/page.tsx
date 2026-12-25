import { sriLankaToday } from '@/lib/sri-lanka-day';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getVerificationRound } from '@/app/actions/asset-verification';
import { getTenantInfo } from '@/app/actions/workspace';
import { PrintSheetButton } from '@/components/print/print-sheet-button';
import { assertScreenAccess } from '@/lib/access';
import { DECISION_LABEL, RESULT_LABEL, STATUS_LABEL, isDifference } from '@/lib/asset-verification';

export const metadata = { title: 'Asset verification report' };

/** The round for the auditor (design 13.4): print, or save as PDF. */
export default async function VerificationReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let view;
  try {
    [tenant, view] = await Promise.all([getTenantInfo(), getVerificationRound(id)]);
  } catch {
    redirect(`/login?from=/assets/verification/${encodeURIComponent(id)}/report`);
  }
  await assertScreenAccess('/assets', 'read');
  if (!view) notFound();
  const s = view.summary;
  const differences = view.items.filter(isDifference);
  const printed = sriLankaToday();

  return (
    <div className="tax-invoice-print-root">
      <div className="tax-invoice-toolbar no-print">
        <Link href={`/assets/verification/${view.id}`}>← {view.number}</Link>
        <span>Choose “Save as PDF” in the print dialog for a PDF.</span>
        <PrintSheetButton />
      </div>
      <article className="tax-invoice-sheet asset-print avr-report">
        <h1>Asset verification {view.number}</h1>
        <p className="asset-print-meta">
          {tenant.name} · {view.name} · {STATUS_LABEL[view.status]} · printed {printed}
        </p>
        <dl className="avr-report-facts">
          <div>
            <dt>Covers</dt>
            <dd>{view.scope}</dd>
          </div>
          <div>
            <dt>Started</dt>
            <dd>
              {view.started.on}
              {view.started.by ? ` by ${view.started.by}` : ''}
            </dd>
          </div>
          <div>
            <dt>Counters</dt>
            <dd>{view.counters.length ? view.counters.join(', ') : [...new Set(view.items.map((i) => i.countedBy).filter(Boolean))].join(', ') || '—'}</dd>
          </div>
          <div>
            <dt>Result</dt>
            <dd>
              {s.total} {s.total === 1 ? 'asset' : 'assets'}: {s.found} found, {s.elsewhere} somewhere else, {s.damaged} damaged, {s.notFound} not found
              {s.uncounted ? `, ${s.uncounted} not counted` : ''}
              {s.unknown ? `; ${s.unknown} ${s.unknown === 1 ? 'tag' : 'tags'} not on the list` : ''}
            </dd>
          </div>
        </dl>

        <h2>Differences and decisions</h2>
        {differences.length === 0 ? (
          <p>No differences: every asset was found where the register says.</p>
        ) : (
          <table className="table asset-print-table">
            <thead>
              <tr>
                <th>Asset</th>
                <th>Expected at</th>
                <th>Found</th>
                <th>Note</th>
                <th>Decision</th>
                <th>Photos</th>
              </tr>
            </thead>
            <tbody>
              {differences.map((i) => (
                <tr key={i.id}>
                  <td>
                    <strong>{i.tag}</strong> {i.name}
                  </td>
                  <td>{i.expected ?? '—'}</td>
                  <td>
                    {i.assetId ? (i.result ? RESULT_LABEL[i.result] : 'Not counted') : 'Not in this round'}
                    {i.found ? ` · ${i.found}` : ''}
                  </td>
                  <td>{i.note ?? ''}</td>
                  <td>
                    {i.decision ? DECISION_LABEL[i.decision] : 'Not decided'}
                    {i.transactionId ? ' (entry posted)' : ''}
                  </td>
                  <td className="avr-report-photos">
                    {i.photos.map((p) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={p.id} src={p.url} alt={`Photo of ${i.tag}`} />
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h2>Every asset counted</h2>
        <table className="table asset-print-table">
          <thead>
            <tr>
              <th>Asset</th>
              <th>Expected at</th>
              <th>Result</th>
              <th>Counted by</th>
            </tr>
          </thead>
          <tbody>
            {view.items
              .filter((i) => i.assetId)
              .map((i) => (
                <tr key={i.id}>
                  <td>
                    <strong>{i.tag}</strong> {i.name}
                  </td>
                  <td>{i.expected}</td>
                  <td>
                    {i.result ? RESULT_LABEL[i.result] : 'Not counted'}
                    {i.found ? ` · ${i.found}` : ''}
                  </td>
                  <td>{i.countedBy ?? '—'}</td>
                </tr>
              ))}
          </tbody>
        </table>

        <h2>Approval</h2>
        {view.closed ? (
          <div className="avr-report-sign">
            <p>
              Approved and closed on {view.closed.on} by <strong>{view.closed.approverName}</strong>
              {view.closed.ownerOverride ? ' (company owner, who also counted)' : ''}. {s.writeOffs} written off, {s.moves} moved.
            </p>
            {view.closed.signatureUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={view.closed.signatureUrl} alt={`Signature of ${view.closed.approverName}`} className="avr-signature" />
            ) : null}
          </div>
        ) : view.cancelled ? (
          <p>Cancelled{view.cancelled.reason ? `: ${view.cancelled.reason}` : ''}. Nothing was posted.</p>
        ) : (
          <p>Not approved yet. Nothing is posted until the round is approved and closed.</p>
        )}
      </article>
      <style>{'@page { size: A4 landscape; margin: 12mm; }'}</style>
    </div>
  );
}
