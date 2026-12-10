/**
 * Fixed assets, phase A (docs/ASSETS_MODULE_DESIGN.md sections 6 and 10). Pure money rules: depreciation per month, disposal
 * shares and entries. Amounts are rupees with 2 decimals; the sums are done in cents so they add up exactly.
 */

export type AssetMethod = 'straight_line' | 'reducing_balance' | 'none';
export type DepreciationStartRule = 'next_month' | 'same_month';

export type AssetState = {
  /** Cost and units when the asset was registered. */
  cost: number;
  quantity: number;
  residual: number;
  lifeMonths: number | null;
  method: AssetMethod;
  /** Yearly rate for reducing balance, in basis points (2000 = 20 %). */
  rateBp: number | null;
  /** First month depreciated, YYYY-MM. */
  startMonth: string;
  /** Depreciation already in the books when an existing asset was registered. */
  openingAccumulated: number;
  /** Last month the opening depreciation covers (YYYY-MM); BookOne depreciates the months after it. */
  depreciatedThrough: string | null;
  /** Total of the depreciation lines posted by BookOne. */
  depreciated: number;
  /** Totals of the disposals so far. */
  disposed: { units: number; cost: number; accumulated: number };
};

const cents = (n: number) => Math.round(n * 100);
const rupees = (c: number) => c / 100;

export const METHOD_WORDS: Record<AssetMethod, string> = {
  straight_line: 'Straight line',
  reducing_balance: 'Reducing balance',
  none: 'Not depreciated',
};

export const KIND_WORDS: Record<string, string> = {
  equipment: 'Equipment and furniture',
  vehicle: 'Vehicles',
  building: 'Buildings',
  land: 'Land',
  software: 'Software',
  intangible: 'Website, domain or trademark',
};

export const DISPOSAL_WORDS: Record<string, string> = {
  sale: 'Sold',
  scrap: 'Scrapped',
  loss: 'Lost or stolen',
  donation: 'Given away',
  write_off: 'Written off',
};

export function monthIndex(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  return (ty - fy) * 12 + (tm - fm);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

export function depreciationStart(acquiredOn: string, rule: DepreciationStartRule): string {
  const month = acquiredOn.slice(0, 7);
  return rule === 'same_month' ? month : addMonths(month, 1);
}

export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const day = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(day).padStart(2, '0')}`;
}

/** What is left of the asset now: units, cost, residual, depreciation and book value. */
export function assetNow(a: AssetState) {
  const units = a.quantity - a.disposed.units;
  const cost = cents(a.cost) - cents(a.disposed.cost);
  const residual = a.quantity > 0 ? Math.round((cents(a.residual) * units) / a.quantity) : 0;
  const accumulated = cents(a.openingAccumulated) + cents(a.depreciated) - cents(a.disposed.accumulated);
  return { units, cost: rupees(cost), residual: rupees(residual), accumulated: rupees(accumulated), bookValue: rupees(cost - accumulated) };
}

/** The depreciation of one month (YYYY-MM). 0 before the start, after the life, at the residual value or when nothing is left. */
export function depreciationFor(a: AssetState, month: string): number {
  if (a.method === 'none') return 0;
  const now = assetNow(a);
  if (now.units <= 0) return 0;
  const index = monthIndex(a.startMonth, month);
  if (index < 0) return 0;
  if (a.depreciatedThrough && month <= a.depreciatedThrough) return 0;
  const cost = cents(now.cost);
  const left = cost - cents(now.residual) - cents(now.accumulated);
  if (left <= 0) return 0;
  const life = a.lifeMonths;
  if (life !== null && index >= life) return 0;
  if (life !== null && index === life - 1) return rupees(left);
  if (a.method === 'straight_line') {
    if (!life) return 0;
    return rupees(Math.min(Math.round((cost - cents(now.residual)) / life), left));
  }
  const book = cost - cents(now.accumulated);
  return rupees(Math.min(Math.round((book * (a.rateBp ?? 0)) / 10_000 / 12), left));
}

/** Months from the start up to `through` that need depreciation and are not posted yet, oldest first. */
export function monthsToRun(a: AssetState, posted: ReadonlySet<string>, through: string): string[] {
  const out: string[] = [];
  let state = a;
  const first = a.depreciatedThrough && a.depreciatedThrough >= a.startMonth ? addMonths(a.depreciatedThrough, 1) : a.startMonth;
  for (let month = first; monthIndex(month, through) >= 0; month = addMonths(month, 1)) {
    if (posted.has(month)) continue;
    const amount = depreciationFor(state, month);
    if (amount <= 0) {
      if (a.lifeMonths !== null && monthIndex(a.startMonth, month) >= a.lifeMonths) break;
      continue;
    }
    out.push(month);
    state = { ...state, depreciated: rupees(cents(state.depreciated) + cents(amount)) };
  }
  return out;
}

/** The share of cost and depreciation that leaves with `units`; the last units take all that is left. */
export function disposalSplit(a: AssetState, units: number): { cost: number; accumulated: number } {
  const now = assetNow(a);
  if (!Number.isInteger(units) || units <= 0) throw new Error('Enter how many units leave, 1 or more.');
  if (units > now.units) throw new Error(`Only ${now.units} left of this asset; ${units} cannot leave.`);
  if (units === now.units) return { cost: now.cost, accumulated: now.accumulated };
  return {
    cost: rupees(Math.round((cents(now.cost) * units) / now.units)),
    accumulated: rupees(Math.round((cents(now.accumulated) * units) / now.units)),
  };
}

/**
 * The disposal entry (section 6): Dr accumulated depreciation, Dr money received, Dr loss / Cr cost, Cr gain.
 * The gain or loss goes to the category's disposal account.
 */
export function disposalLines<A extends string>(
  amounts: { cost: number; accumulated: number; proceeds: number },
  accounts: { cost: A; accumulated: A | null; disposal: A; proceeds: A | null },
): Array<{ account: A; side: 'debit' | 'credit'; amount: number }> {
  const out: Array<{ account: A; side: 'debit' | 'credit'; amount: number }> = [];
  const gain = cents(amounts.proceeds) - (cents(amounts.cost) - cents(amounts.accumulated));
  if (amounts.accumulated > 0) {
    if (!accounts.accumulated) throw new Error('This category has no accumulated depreciation account.');
    out.push({ account: accounts.accumulated, side: 'debit', amount: amounts.accumulated });
  }
  if (amounts.proceeds > 0) {
    if (!accounts.proceeds) throw new Error('Choose the account the money was paid into.');
    out.push({ account: accounts.proceeds, side: 'debit', amount: amounts.proceeds });
  }
  if (gain < 0) out.push({ account: accounts.disposal, side: 'debit', amount: rupees(-gain) });
  out.push({ account: accounts.cost, side: 'credit', amount: amounts.cost });
  if (gain > 0) out.push({ account: accounts.disposal, side: 'credit', amount: rupees(gain) });
  return out;
}

export function assetTag(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(6, '0')}`;
}
