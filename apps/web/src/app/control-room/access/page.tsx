import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getTwoFactorPolicy, listPlatformUsers } from '@/app/actions/platform';
import { getTenantInfo } from '@/app/actions/workspace';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { AccessUsersScreen } from '@/components/control-room/access-users-screen';
import { BookOneShell } from '@/components/layout/bookone-shell';

export default async function AccessPage() {
  let tenant;
  let rows;
  let policy;
  try {
    tenant = await getTenantInfo();
    if (!isPlatformAdmin(tenant)) {
      redirect('/');
    }
    [rows, policy] = await Promise.all([listPlatformUsers(), getTwoFactorPolicy()]);
  } catch {
    redirect('/login');
  }

  return (
    <BookOneShell active="Access" tenant={tenant}>
      <Suspense fallback={<div className="workspace">Loading…</div>}>
        <AccessUsersScreen initialRows={rows} policy={policy} />
      </Suspense>
    </BookOneShell>
  );
}
