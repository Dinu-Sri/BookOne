import { redirect } from 'next/navigation';
import { getSession } from '@bookone/auth';
import { db, eq, tenantAccessState, tenants, withTenantContext } from '@bookone/db';
import { signOutCurrentUser } from '@/app/actions/auth-session';
import { BrandLockup, Button } from '@/components/ui/bookone-ui';
import { WorkspaceSwitcher } from '@/components/layout/workspace-switcher';
import { accessReasonLabel } from '@/lib/access-state';
import { accessDetailFor } from '@/lib/platform-billing';

export const dynamic = 'force-dynamic';

/**
 * Where everyone in a suspended company lands (the access gate, docs/PARTNER_PROGRAMME_DESIGN.md 6.10).
 * It reads only the company's name and why it is suspended; nothing in the books is opened.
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
          <p>Contact BookOne support to make it active again. If someone else bills you for BookOne, contact them first.</p>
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
