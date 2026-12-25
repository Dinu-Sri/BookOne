/** BookOne dates entries by the day in Sri Lanka. The UTC day is the day before from 00:00 to 05:30 there, so never slice toISOString() for "today". */
const ZONE = 'Asia/Colombo';

/** The day of a moment in Sri Lanka, as YYYY-MM-DD. Now when no moment is given. */
export function sriLankaToday(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: ZONE });
}

/** The month in Sri Lanka, as YYYY-MM. */
export function sriLankaMonth(now: Date = new Date()): string {
  return sriLankaToday(now).slice(0, 7);
}

/** A day some days later, or earlier with a negative number. */
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
