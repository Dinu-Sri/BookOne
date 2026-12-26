import { BookOneShell } from '@/components/layout/bookone-shell';
import { ServerScreen } from '@/components/server/server-screen';
import { requireControlRoomPage } from '@/lib/control-room-gate';
import { periodOf, serverPage } from '@/lib/server-status';

export const metadata = { title: 'Server · Control Room' };
export const dynamic = 'force-dynamic';

/** Control Room → Server (docs/SERVER_MONITORING_DESIGN.md): how fast BookOne answers, how full the server is, and what to do. */
export default async function ControlRoomServerPage({ searchParams }: { searchParams: Promise<{ period?: string; tab?: string }> }) {
  const tenant = await requireControlRoomPage();
  const { period, tab } = await searchParams;
  const data = await serverPage(periodOf(period));
  return (
    <BookOneShell active="Server" tenant={tenant}>
      <div className="workspace ux-page">
        <h1 className="sr-only">Server</h1>
        <ServerScreen data={data} tab={tab} />
      </div>
    </BookOneShell>
  );
}
