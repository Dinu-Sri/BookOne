import { redirect } from 'next/navigation';
import { getSession } from '@bookone/auth';
import { db, eq, tenantAccessState, tenants, withTenantContext } from '@bookone/db';
import { signOutCurrentUser } from '@/app/actions/auth-session';
import { BrandLockup, Button } from '@/components/ui/bookone-ui';
import { WorkspaceSwitcher } from '@/components/layout/workspace-switcher';
import { accessReasonLabel } from '@/lib/access-state';
import { accessDetailFor } from '@/lib/platform-billing';
import { formatPriceText, longDate, periodSpan } from '@/lib/billing-words';
import { invoiceSettings, listPlatformInvoices } from '@/lib/platform-invoices';

export const dynamic = 'force-dynamic';

/**
 * Where everyone in a suspended company lands (the access gate, docs/PARTNER_PROGRAMME_DESIGN.md 6.10).
 * It reads only the company's name and why it is suspended; nothing in the books is opened. P0c: the company's unpaid
 * BookOne invoices and how to pay them, so a company suspended for not paying can pay.
 */
export default async function CompanySuspendedPage() {
  const session = await getSession().catch(() => null);
  if (!session?.user?.tenantId) redirect('/login');
  const tenantId = session.user.tenantId;
  if ((await tenantAccessState(tenantId)) !== 'suspended') redirect('/');

  const company = await withTenantContext(tenantId, async () => {
    const [row] = await db()
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    return row ?? null;
  }).catch(() => null);

  // The company's own status or its BookOne subscription (P0b): whichever suspended it says why.
  const detail = await accessDetailFor(tenantId).catch(() => null);
  const why = accessReasonLabel(detail?.reason);
  const [unpaid, invoicing] = await Promise.all([
    listPlatformInvoices({ tenantId })
      .then((rows) => rows.filter((i) => i.status === 'open'))
      .catch(() => []),
    invoiceSettings().catch(() => null),
  ]);
  return (
    <main className="access-suspended">
      <div className="access-suspended-card ux-card">
        <div className="ux-card-body stack" style={{ gap: 14 }}>
          <BrandLockup />
          <h1>{company?.name ?? 'This company'} is suspended</h1>
          {why ? <p className="access-suspended-why">{why}</p> : null}
          {detail?.note ? <p>{detail.note}</p> : null}
          <p>
            Nobody can open the books while the company is suspended. Nothing has been deleted: everything is kept and comes back as it was
            when the company is active again.
          </p>
          {unpaid.length > 0 ? (
            <div className="access-suspended-billing">
              <h2>To pay</h2>
              <ul>
                {unpaid.map((i) => (
                  <li key={i.id}>
                    <strong>
                      {i.documentNumber}: {formatPriceText(i.balance)}
                    </strong>{' '}
                    <span>
                      due {longDate(i.dueDate)}
                      {i.periodStart ? ` · ${periodSpan(i.periodStart, i.periodEnd)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              {invoicing?.howToPay ? <p className="billing-how-to-pay">{invoicing.howToPay}</p> : null}
              <p>Quote the invoice number as the reference. Once BookOne records the payment, the company is active again.</p>
            </div>
          ) : (
            <p>Contact BookOne support to make it active again. If someone else bills you for BookOne, contact them first.</p>
          )}
          <div className="access-suspended-actions">
            <WorkspaceSwitcher currentName={company?.name ?? undefined} />
            <form action={signOutCurrentUser}>
              <Button variant="secondary" type="submit">
                Sign out
              </Button>
            </form>
          </div>
          <small className="access-suspended-hint">Belong to another company? Switch to it above.</small>
        </div>
      </div>
    </main>
  );
}
