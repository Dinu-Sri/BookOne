'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { ArrowLeftRight, Bell, Handshake, LogOut, ShieldCheck } from 'lucide-react';
import { signOutCurrentUser } from '@/app/actions/auth-session';
import { switchPartnerAction } from '@/app/actions/partner-hub';
import { StatusToast, pushStatusToast } from '@/components/layout/status-toast';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';

type Partnership = { partnerId: string; name: string; status: string; hubRole: string };

const NAV = [
  { href: '/hub', label: 'Overview' },
  { href: '/hub/referrals', label: 'Referrals' },
  { href: '/hub/clients', label: 'Clients' },
  { href: '/hub/tickets', label: 'Tickets' },
  { href: '/hub/services', label: 'Services' },
  { href: '/hub/payouts', label: 'Payouts' },
  { href: '/hub/profile', label: 'Profile' },
  { href: '/hub/team', label: 'Team' },
  { href: '/hub/security', label: 'Security' },
];

/**
 * The Partner Hub's own frame (docs/PARTNER_PROGRAMME_DESIGN.md 16.2): its own menu and look, the same BookOne sign-in.
 * Served by the web app at /hub (deviation from 5.1: not a separate app; see CHG-20261219-partner-registry).
 */
export function HubShell({
  email,
  twoFactor,
  unread,
  partnerships,
  currentId,
  children,
}: {
  email: string;
  twoFactor: boolean;
  unread: number;
  partnerships: Partnership[];
  currentId: string | null;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const member = partnerships.length > 0;

  function switchTo(id: string) {
    void withFormPending(async () => {
      const r = await switchPartnerAction(id);
      if (!r.ok) return pushStatusToast({ kind: 'error', message: r.error });
      router.refresh();
    });
  }

  return (
    <div className="hub">
      <header className="hub-top">
        <Link href="/hub" className="hub-brand" aria-label="BookOne Partner Hub">
          <Handshake size={20} aria-hidden />
          <span>
            BookOne <strong>Partners</strong>
          </span>
        </Link>
        {member ? (
          <nav className="hub-nav" aria-label="Partner Hub">
            {NAV.map((n) => {
              const on = n.href === '/hub' ? pathname === '/hub' : pathname.startsWith(n.href);
              return (
                <Link key={n.href} href={n.href} className={on ? 'is-active' : undefined} aria-current={on ? 'page' : undefined}>
                  {n.label}
                </Link>
              );
            })}
          </nav>
        ) : (
          <span className="hub-nav" />
        )}
        <div className="hub-tools">
          {partnerships.length > 1 ? (
            <div className="hub-switch">
              <SelectField
                id="hub-partner"
                label="Partner"
                value={currentId ?? ''}
                onChange={switchTo}
                options={partnerships.map((p) => ({ value: p.partnerId, label: p.name }))}
              />
            </div>
          ) : null}
          <Link href="/hub#notifications" className="button secondary icon" aria-label={`Notifications${unread ? `, ${unread} new` : ''}`} title="Notifications">
            <Bell size={16} />
            {unread ? <span className="hub-dot">{unread > 9 ? '9+' : unread}</span> : null}
          </Link>
          <Link href="/hub/security" className="button secondary icon" aria-label="Security" title={twoFactor ? 'Two-factor sign-in is on' : 'Turn on two-factor sign-in'}>
            <ShieldCheck size={16} />
          </Link>
          <Link href="/" className="button secondary icon" aria-label="Open BookOne" title="Open BookOne (your companies)">
            <ArrowLeftRight size={16} />
          </Link>
          <form action={signOutCurrentUser}>
            <Button variant="secondary" className="icon" type="submit" aria-label="Logout" title={`Logout ${email}`}>
              <LogOut size={16} />
            </Button>
          </form>
        </div>
      </header>
      {member && !twoFactor && pathname !== '/hub/security' ? (
        <div className="hub-banner" role="status">
          <Badge tone="warning">Two-factor sign-in</Badge>
          <span className="hub-banner-text">The Partner Hub needs two-factor sign-in before you can add documents, bank details or people.</span>
          <Link href="/hub/security" className="button primary">
            Turn it on
          </Link>
        </div>
      ) : null}
      <div className="hub-toast">
        <Suspense fallback={null}>
          <StatusToast />
        </Suspense>
      </div>
      <main className="hub-main">{children}</main>
    </div>
  );
}
