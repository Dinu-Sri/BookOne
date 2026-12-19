import { redirect } from 'next/navigation';
import { twoFactorOverviewAction } from '@/app/actions/two-factor';
import { AccountSecurity } from '@/components/auth/account-security';

export const metadata = { title: 'Security · Partner Hub' };

/** Partner Hub → Security: the person's two-factor sign-in (required for partner members, design 19.1). */
export default async function HubSecurityPage() {
  const overview = await twoFactorOverviewAction();
  if (!overview.ok) redirect('/login?from=/hub/security');
  return (
    <div className="hub-page">
      <AccountSecurity
        enabled={overview.enabled}
        enabledAt={overview.enabledAt}
        recoveryCodesLeft={overview.recoveryCodesLeft}
        required={overview.required}
        recovered={false}
      />
    </div>
  );
}
