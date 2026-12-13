import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getInputVatOverview } from '@/app/actions/input-vat';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { InputVatDocuments, TrueUpForm } from '@/components/purchase/input-vat-forms';
import { Badge } from '@/components/ui/bookone-ui';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Input VAT' };

/** Purchase → Input VAT (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md section 6): VAT on shared costs, by month and document, and the year-end adjustment. */
export default async function InputVatPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const { year: yearParam } = await searchParams;
  let tenant;
  let data;
  try {
    [tenant, data] = await Promise.all([getTenantInfo(), getInputVatOverview(yearParam)]);
  } catch {
    redirect('/login?from=/purchase/input-vat');
  }
  await assertScreenAccess('/purchase/input-vat', 'read');
  const canAdjust = jobCanWrite(tenant, 'Sales Settings');
  const { settings, year, years, months, documents, trueUps, plan, yearEnded } = data;
  const live = documents.filter((d) => !d.reversed);
  const claimed = Math.round(live.reduce((t, d) => t + d.claimable, 0) * 100) / 100;
  const notClaimed = Math.round(live.reduce((t, d) => t + d.blocked, 0) * 100) / 100;
  const yearTrueUp = trueUps.find((t) => t.yearEnd === year.endDate && !t.reversed) ?? null;
  const ratio = plan.totalSupplies > 0 ? `${((plan.taxableSupplies / plan.totalSupplies) * 100).toFixed(2)} %` : '—';

  const off = !settings.enabled ? (
    <p className="ux-empty">
      VAT on shared costs is off. A company that sells both taxable and exempt goods turns it on in{' '}
      <Link href="/company/sales">Company → Sales settings</Link>; until then every purchase claims all its VAT.
    </p>
  ) : null;

  const monthsPanel = (
    <section className="ux-card" aria-label="Months">
      <div className="ux-card-head">
        <h2>By month · {year.label}</h2>
        <span>Exempt and shared-use purchases</span>
      </div>
      {off}
      {months.length === 0 ? (
        settings.enabled ? <p className="ux-empty">No purchase this year was for exempt or shared use.</p> : null
      ) : (
        <div className="table-wrap">
          <table className="table ivat-table ivat-compact">
            <thead>
              <tr>
                <th>Month</th>
                <th className="num">Purchases</th>
                <th className="num">VAT</th>
                <th className="num">Claimed</th>
                <th className="num">Added to cost</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month}>
                  <td>{m.month}</td>
                  <td className="num">{m.documents}</td>
                  <td className="num">{formatLKR2(m.vat)}</td>
                  <td className="num">{formatLKR2(m.claimed)}</td>
                  <td className="num">{formatLKR2(m.notClaimed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  const adjustPanel = (
    <>
      {canAdjust ? (
        <TrueUpForm plan={plan} accountCode={settings.adjustmentAccountCode} yearEnded={yearEnded} posted={Boolean(yearTrueUp)} />
      ) : (
        <section className="ux-card">
          <p className="ux-empty">Your job can look at input VAT but not post the year-end adjustment (it needs Sales settings).</p>
        </section>
      )}
      {trueUps.length ? (
        <section className="ux-card" aria-label="Adjustments posted">
          <div className="ux-card-head">
            <h2>Adjustments posted</h2>
          </div>
          <div className="table-wrap">
            <table className="table ivat-table">
              <thead>
                <tr>
                  <th>Year</th>
                  <th className="num">Share</th>
                  <th className="num">Claimed</th>
                  <th className="num">At the share</th>
                  <th className="num">Adjustment</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {trueUps.map((t) => (
                  <tr key={t.id}>
                    <td>
                      {t.yearStart} to {t.yearEnd}
                    </td>
                    <td className="num">{t.totalSupplies > 0 ? `${((t.taxableSupplies / t.totalSupplies) * 100).toFixed(2)} %` : '—'}</td>
                    <td className="num">{formatLKR2(t.claimed)}</td>
                    <td className="num">{formatLKR2(t.entitlement)}</td>
                    <td className="num">{formatLKR2(t.adjustment)}</td>
                    <td>
                      <Badge tone={t.reversed ? 'neutral' : 'success'}>{t.reversed ? 'Undone' : 'Posted'}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </>
  );

  const posts = (
    <section className="ux-card" aria-label="What it posts">
      <div className="ux-card-head">
        <h2>What it posts</h2>
      </div>
      <div className="table-wrap">
        <table className="table ivat-table ivat-compact">
          <thead>
            <tr>
              <th>Purchase</th>
              <th>Posts</th>
            </tr>
          </thead>
          <tbody>
            {[
              ['Taxable use', 'Dr cost · Dr Input VAT (all of it) · Cr supplier or bank'],
              ['Exempt use', 'Dr cost with all the VAT · Cr supplier or bank (gross)'],
              ['Shared use', 'Dr cost with the VAT not claimed · Dr Input VAT (the taxable share) · Cr supplier or bank (gross)'],
              ['Purchase return', 'Takes VAT back at the share the original bill claimed'],
              [
                'Year-end adjustment',
                `Claim more: Dr Input VAT · Cr ${settings.adjustmentAccountCode}. Give back: Dr ${settings.adjustmentAccountCode} · Cr Input VAT`,
              ],
            ].map(([what, posts]) => (
              <tr key={what}>
                <td>{what}</td>
                <td className="ivat-wrap">{posts}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <BookOneShell active="Input VAT" tenant={tenant}>
      <div className="workspace ux-page screen-page">
        <h1 className="sr-only">Input VAT</h1>
        <ScreenTabs
          label="Input VAT"
          actions={
            <Link href="/company/sales" className="button secondary">
              VAT settings
            </Link>
          }
          head={
            <div className="screen-head">
              {years.length > 1 ? (
                <nav className="wht-head-months" aria-label="Financial years">
                  {years.slice(0, 6).map((y) => (
                    <Link key={y.endDate} href={`/purchase/input-vat?year=${y.endDate}`} aria-current={y.endDate === year.endDate ? 'page' : undefined}>
                      {y.label}
                    </Link>
                  ))}
                </nav>
              ) : (
                <p>Input VAT on purchases for exempt or shared use, and the year-end adjustment to the year&apos;s actual share.</p>
              )}
              <p className="wht-head-sum">
                <span>
                  Share of taxable sales so far <strong>{ratio}</strong>
                </span>
                <span>
                  Claimed <strong>{formatLKR2(claimed)}</strong>
                </span>
                <span>
                  Added to cost <strong>{formatLKR2(notClaimed)}</strong>
                </span>
              </p>
            </div>
          }
          tabs={[
            { id: 'months', label: 'Months', count: months.length || undefined },
            { id: 'documents', label: 'Documents', count: documents.length || undefined },
            {
              id: 'adjust',
              label: 'Year-end adjustment',
              tone: yearEnded && !yearTrueUp && plan.commonVat !== 0 ? 'warning' : undefined,
              count: yearEnded && !yearTrueUp && plan.commonVat !== 0 ? 1 : undefined,
            },
            { id: 'posts', label: 'What it posts' },
          ]}
          panels={{ months: monthsPanel, documents: <InputVatDocuments rows={documents} />, adjust: adjustPanel, posts }}
        />
      </div>
    </BookOneShell>
  );
}
