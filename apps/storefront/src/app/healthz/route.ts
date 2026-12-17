/** Docker health check: the shop process answers. It does not call BookOne, so a busy ERP does not restart the shop. */
export const dynamic = 'force-dynamic';

export function GET() {
  return new Response('ok', { headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
}
