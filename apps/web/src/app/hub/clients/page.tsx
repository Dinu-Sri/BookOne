import { redirect } from 'next/navigation';
import { ClientsScreen } from '@/components/hub/clients-screen';
import { companyJobs, partnerClients, type JobChoice } from '@/lib/access-grants';
import { ClientHealthList } from '@/components/support/client-health';
import { SupportCompanies } from '@/components/support/hub-support';
import { hubContext } from '@/lib/partner-hub-session';
import { hubPartner } from '@/lib/partners';
import { nextResellerInvoice } from '@/lib/reseller-invoices';
import { resellerClients } from '@/lib/resellers';
import { ResellerClients } from '@/components/resellers/hub-reseller';
import { hubCan } from '@bookone/partners';
import { supportedHealth } from '@/lib/support-health';
import { partnerLinks } from '@/lib/support-links';

export const metadata = { title: 'Clients · Partner Hub' };
export const dynamic = 'force-dynamic';

/** Partner Hub → Clients (docs/PARTNER_PROGRAMME_DESIGN.md 8.3, 8.5, 10.5, 16.2): ask for access and open a client's books. */
export default async function HubClientsPage() {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/clients');
  if (!ctx.current) redirect('/hub');
  const p = ctx.current;
  const clients = await partnerClients(p.partnerId);
  const jobs: Record<string, JobChoice[]> = {};
  for (const c of clients) jobs[c.tenantId] = await companyJobs(c.tenantId);
  const [links, me] = await Promise.all([partnerLinks(p.partnerId), hubPartner(p.partnerId, ctx.user.userId)]);
  const supports = me?.roles.some((r) => r.role === 'support' && r.status === 'active') ?? false;
  const health = supports ? await supportedHealth(p.partnerId) : [];
  // A suspended reseller still sees the clients it bills; it invites no new ones.
  const resells = me?.roles.find((r) => r.role === 'reseller' && ['active', 'suspended'].includes(r.status)) ?? null;
  const billed = resells ? await resellerClients(p.partnerId) : [];
  const next = resells && hubCan(p.hubRole, 'money') ? await nextResellerInvoice(p.partnerId).catch(() => null) : null;
  const decides = ctx.user.twoFactor && p.status === 'active' && ['owner', 'admin'].includes(p.hubRole);
  const canWork = ctx.user.twoFactor && p.status === 'active' && ['owner', 'admin', 'agent'].includes(p.hubRole);
  return (
    <div className="hub-page">
      <ClientsScreen
        partnerId={p.partnerId}
        clients={clients}
        jobs={jobs}
        canWork={canWork}
        reseller={resells ? <ResellerClients links={billed} next={next} canDecide={decides && resells.status === 'active'} /> : null}
        support={
          supports ? (
            <>
              <ClientHealthList rows={health} />
              <SupportCompanies links={links} canDecide={decides} />
            </>
          ) : null
        }
        why={
          !ctx.user.twoFactor
            ? 'Turn on two-factor sign-in (Security) to work in clients’ books.'
            : p.status !== 'active'
              ? 'Your partnership is not active.'
              : !['owner', 'admin', 'agent'].includes(p.hubRole)
                ? 'Your role in this partnership does not work in clients’ books.'
                : null
        }
      />
    </div>
  );
}
