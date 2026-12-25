import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import Link from 'next/link';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { SupportPartnerScreen } from '@/components/support/support-partner-screen';
import { assertPermission } from '@/lib/access';
import { marketSettings } from '@/lib/marketplace';
import { companyLinks, supportDirectory } from '@/lib/support-links';

export const metadata = { title: 'Support partner' };
export const dynamic = 'force-dynamic';

/** Company → Support partner (docs/PARTNER_PROGRAMME_DESIGN.md 10.2; migration 107): for the people who manage the team. */
export default async function SupportPartnerPage() {
  let tenant: Awaited<ReturnType<typeof getTenantInfo>>;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/company/support-partner');
  }
  if (tenant.externalAccess) redirect('/?denied=1');
  await assertPermission('team.people.read', 'read', { surface: 'rsc' });
  const [links, directory, market] = await Promise.all([companyLinks(tenant.id), supportDirectory(), marketSettings()]);
  return (
    <BookOneShell active="Support partner" tenant={tenant}>
      <div className="workspace ux-page">
        <SupportPartnerScreen links={links} directory={directory} canWrite={tenant.accessByLabel?.Access === 'write'} />
        {market.open ? (
          <p className="muted-line">
            Need something done once, such as a year-end close or a network? <Link href="/services">See Services</Link>
          </p>
        ) : null}
      </div>
    </BookOneShell>
  );
}
