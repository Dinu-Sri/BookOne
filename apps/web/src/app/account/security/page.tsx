import { redirect } from 'next/navigation';
import { twoFactorOverviewAction } from '@/app/actions/two-factor';
import { getTenantInfo } from '@/app/actions/workspace';
import { AccountSecurity } from '@/components/auth/account-security';
import { BookOneShell } from '@/components/layout/bookone-shell';

export const metadata = { title: 'Security' };

/** Account → Security: the signed-in person's two-factor sign-in (docs/PARTNER_PROGRAMME_DESIGN.md 19.1). */
export default async function AccountSecurityPage({ searchParams }: { searchParams: Promise<{ recovered?: string }> }) {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login?from=/account/security');
  }
  const overview = await twoFactorOverviewAction();
  if (!overview.ok) redirect('/login?from=/account/security');
  const { recovered } = await searchParams;
  return (
    <BookOneShell active="Security" tenant={tenant}>
      <AccountSecurity
        enabled={overview.enabled}
        enabledAt={overview.enabledAt}
        recoveryCodesLeft={overview.recoveryCodesLeft}
        required={overview.required}
        recovered={recovered === '1'}
      />
    </BookOneShell>
  );
}
