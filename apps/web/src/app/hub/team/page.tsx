import { redirect } from 'next/navigation';
import { TeamPanel } from '@/components/hub/hub-forms';
import { hubContext } from '@/lib/partner-hub-session';
import { hubPartner } from '@/lib/partners';

export const metadata = { title: 'Team · Partner Hub' };

/** Partner Hub → Team (docs/PARTNER_PROGRAMME_DESIGN.md 7.4). */
export default async function HubTeamPage() {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub/team');
  if (!ctx.current) redirect('/hub');
  const p = await hubPartner(ctx.current.partnerId, ctx.user.userId);
  if (!p) redirect('/hub');
  return (
    <div className="stack hub-page" style={{ gap: 16 }}>
      <div className="hub-head">
        <div>
          <h1>Team</h1>
          <p className="muted-line">Everyone who works for {p.tradingName ?? p.legalName} in the Partner Hub. Each person needs two-factor sign-in.</p>
        </div>
      </div>
      <TeamPanel partnerId={p.id} members={p.members} myRole={ctx.user.twoFactor ? p.myRole : 'agent'} me={ctx.user.userId} />
    </div>
  );
}
