import { redirect } from 'next/navigation';
import { AgreementsPanel, BankPanel, ContactForm, DocumentsPanel } from '@/components/hub/hub-forms';
import { Badge } from '@/components/ui/bookone-ui';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { hubContext } from '@/lib/partner-hub-session';
import { SupportRolePanel } from '@/components/support/hub-support';
import { hubPartner, listTerms } from '@/lib/partners';
import { supportProfile } from '@/lib/support-links';
import { wholesalePrices } from '@/lib/resellers';
import { ResellerRolePanel } from '@/components/resellers/hub-reseller';
import { hubCan, PARTNER_STATUS } from '@bookone/partners';

export const metadata = { title: 'Profile · Partner Hub' };

/** Partner Hub → Profile (docs/PARTNER_PROGRAMME_DESIGN.md 16.2): organisation, documents, bank account, agreements. */
export default async function HubProfilePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/profile');
  if (!ctx.current) redirect('/hub');
  const p = await hubPartner(ctx.current.partnerId, ctx.user.userId);
  if (!p) redirect('/hub');
  const { tab } = await searchParams;
  const open = !['refused', 'terminated'].includes(p.status);
  const tf = ctx.user.twoFactor;
  const terms = await listTerms();
  const accepted = new Set(p.acceptances.map((a) => a.termsId));
  const pending = terms
    .filter((t) => t.current && (t.role === 'partner' || p.roles.some((r) => r.role === t.role && !['refused', 'terminated'].includes(r.status))) && !accepted.has(t.id))
    .map((t) => ({ id: t.id, title: t.title, version: t.version, body: t.body }));
  const status = PARTNER_STATUS[p.status] ?? { label: p.status, tone: 'neutral' as const };
  const supportRole = p.roles.find((r) => r.role === 'support') ?? null;
  const supportTerms = terms.find((t) => t.current && t.role === 'support');
  const resellerTerms = terms.find((t) => t.current && t.role === 'reseller');
  const prices = await wholesalePrices();
  const profile = await supportProfile(p.id);
  const waitingDocs = p.documents.filter((d) => d.status === 'pending').length;
  return (
    <div className="hub-page">
      <ScreenTabs
        label="Profile"
        initial={tab}
        head={
          <div className="screen-head hub-screen-head">
            <strong>{p.legalName}</strong>
            <span className="muted-line">
              {p.kind === 'business' ? 'Registration' : 'NIC'} {p.idNumber}
            </span>
            <Badge tone={status.tone}>{status.label}</Badge>
          </div>
        }
        tabs={[
          { id: 'organisation', label: 'Organisation' },
          { id: 'documents', label: 'Documents', count: waitingDocs || undefined },
          { id: 'bank', label: 'Bank account' },
          { id: 'support', label: 'Support' },
          { id: 'reseller', label: 'Reseller' },
          { id: 'agreements', label: 'Agreements', count: pending.length || undefined, tone: pending.length ? 'warning' : undefined },
        ]}
        panels={{
          organisation: (
            <ContactForm
              partnerId={p.id}
              canEdit={open && tf && hubCan(p.myRole, 'team')}
              contact={{ tradingName: p.tradingName, email: p.email, phone: p.phone, address: p.address, district: p.district, tin: p.tin, vatNumber: p.vatNumber }}
            />
          ),
          documents: <DocumentsPanel partnerId={p.id} documents={p.documents} canEdit={open && tf && hubCan(p.myRole, 'documents')} individual={p.kind !== 'business'} />,
          bank: (
            <BankPanel
              partnerId={p.id}
              accounts={p.payoutAccounts}
              proofs={p.documents.filter((d) => d.kind === 'bank_proof')}
              canEdit={open && tf && hubCan(p.myRole, 'bank')}
              legalName={p.legalName}
            />
          ),
          support: (
            <SupportRolePanel
              status={supportRole?.status ?? null}
              profile={profile}
              terms={supportTerms ? { id: supportTerms.id, title: supportTerms.title, version: supportTerms.version, body: supportTerms.body } : null}
              canEdit={p.status === 'active' && tf && ['owner', 'admin'].includes(p.myRole)}
            />
          ),
          reseller: (
            <ResellerRolePanel
              status={p.roles.find((r) => r.role === 'reseller')?.status ?? null}
              prices={prices}
              terms={resellerTerms ? { id: resellerTerms.id, title: resellerTerms.title, version: resellerTerms.version, body: resellerTerms.body } : null}
              canEdit={p.status === 'active' && tf && ['owner', 'admin'].includes(p.myRole)}
            />
          ),
          agreements: <AgreementsPanel partnerId={p.id} acceptances={p.acceptances} pending={pending} canAccept={open && tf && hubCan(p.myRole, 'terms')} />,
        }}
      />
    </div>
  );
}
