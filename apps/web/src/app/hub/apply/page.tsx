import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ApplyForm } from '@/components/hub/hub-forms';
import { hubContext } from '@/lib/partner-hub-session';
import { currentTerms, partnerSettings } from '@/lib/partners';

export const metadata = { title: 'Apply · Partner Hub' };

/** Partner Hub → Apply (docs/PARTNER_PROGRAMME_DESIGN.md 7.1 steps 1 and 5). */
export default async function HubApplyPage() {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/apply');
  if (ctx.partnerships.some((p) => p.hubRole === 'owner' && !['refused', 'terminated'].includes(p.status))) redirect('/hub');
  const [settings, agreement, referral] = await Promise.all([partnerSettings(), currentTerms('partner'), currentTerms('referrer')]);
  if (!settings.applicationsOpen || !agreement || !referral) {
    return (
      <div className="hub-page">
        <p className="muted-line">Applications are closed for now.</p>
        <Link href="/hub" className="button secondary">
          Back
        </Link>
      </div>
    );
  }
  return (
    <div className="stack hub-page" style={{ gap: 16 }}>
      <div className="hub-head">
        <div>
          <h1>Apply to become a partner</h1>
          <p className="muted-line">You start as a referrer. BookOne checks your details before your role goes live.</p>
        </div>
      </div>
      <ApplyForm
        defaultEmail={ctx.user.email}
        agreement={{ id: agreement.id, title: agreement.title, version: agreement.version, body: agreement.body }}
        referral={{ id: referral.id, title: referral.title, version: referral.version, body: referral.body }}
      />
    </div>
  );
}
