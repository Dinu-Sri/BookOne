import 'server-only';

import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { isPlatformAdmin } from '@/lib/platform-admin';

/** For Control Room pages: signed-out people go to the login screen, everyone but a super admin goes home. */
export async function requireControlRoomPage() {
  let tenant;
  try {
    tenant = await getTenantInfo();
  } catch {
    redirect('/login');
  }
  if (!isPlatformAdmin(tenant)) redirect('/');
  return tenant;
}
