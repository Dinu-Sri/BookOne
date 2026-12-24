/** Today in Sri Lanka, as YYYY-MM-DD. */
export function sriLankaToday(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' });
}

/** The date of the opening stock of a new product: the journal, the stock movement and the cost lot all take it. Empty means today. */
export function openingStockDate(input: string | null | undefined, now: Date = new Date()): string {
  const today = sriLankaToday(now);
  const date = (input ?? '').trim();
  if (!date) return today;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date) throw new Error('Choose a valid opening stock date.');
  if (date > today) throw new Error('Opening stock date cannot be in the future.');
  return date;
}
