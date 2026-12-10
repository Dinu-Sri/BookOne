import { getWithholdingSchedule } from '@/app/actions/withholding';
import { withholdingScheduleCsv } from '@/lib/withholding';

export const dynamic = 'force-dynamic';

/** The month's withholding tax schedule for the IRD as CSV (Purchase → Withholding tax → IRD schedule). */
export async function GET(req: Request) {
  const month = new URL(req.url).searchParams.get('month') ?? '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return new Response('Choose a month (YYYY-MM).', { status: 400 });
  let schedule;
  try {
    schedule = await getWithholdingSchedule(month);
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Not allowed';
    return new Response(msg, { status: /permission/i.test(msg) ? 403 : 401 });
  }
  return new Response(withholdingScheduleCsv(schedule), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="wht-schedule-${month}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
