import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { HubShell } from '@/components/hub/hub-shell';
import { listInApp } from '@/lib/notify';
import { hubContext } from '@/lib/partner-hub-session';

export const metadata = { title: 'Partner Hub' };
export const dynamic = 'force-dynamic';

/** The Partner Hub (docs/PARTNER_PROGRAMME_DESIGN.md 16.2): any BookOne sign-in; no company needed. */
export default async function HubLayout({ children }: { children: ReactNode }) {
  const ctx = await hubContext();
  if (!ctx) redirect('/login?from=/hub');
  const notes = await listInApp(ctx.user.userId, 20);
  return (
    <HubShell
      email={ctx.user.email}
      twoFactor={ctx.user.twoFactor}
      unread={notes.filter((n) => !n.read).length}
      partnerships={ctx.partnerships}
      currentId={ctx.current?.partnerId ?? null}
    >
      {children}
    </HubShell>
  );
}
