import { pgClient } from '@bookone/db';

export const dynamic = 'force-dynamic';

/** For an outside uptime service: "ok" when the app and its database answer, and nothing else about them. */
export async function GET(): Promise<Response> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      pgClient()`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('slow')), 5000);
      }),
    ]);
    return new Response('ok', { headers: { 'cache-control': 'no-store' } });
  } catch {
    return new Response('not ok', { status: 503, headers: { 'cache-control': 'no-store' } });
  } finally {
    clearTimeout(timer);
  }
}
