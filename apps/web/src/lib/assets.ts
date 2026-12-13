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

// ── Standard setup ("Start with the usual categories") ──

type ChartAccount = { code: string; name: string; type: string };
export type StandardAccount = ChartAccount & { normalSide: 'debit' | 'credit' };
export type StandardCategory = { name: string; kind: 'equipment' | 'vehicle'; lifeMonths: number; cost: string; accumulated: string; expense: string; disposal: string };

const STANDARD_ACCOUNTS = {
  furniture: { code: 1500, name: 'Furniture and equipment', type: 'asset', normalSide: 'debit' },
  furnitureAcc: { code: 1510, name: 'Accumulated depreciation - furniture and equipment', type: 'asset', normalSide: 'credit' },
  vehicles: { code: 1520, name: 'Motor vehicles', type: 'asset', normalSide: 'debit' },
  vehiclesAcc: { code: 1530, name: 'Accumulated depreciation - motor vehicles', type: 'asset', normalSide: 'credit' },
  computers: { code: 1540, name: 'Computers and IT equipment', type: 'asset', normalSide: 'debit' },
  computersAcc: { code: 1550, name: 'Accumulated depreciation - computers and IT equipment', type: 'asset', normalSide: 'credit' },
  depreciation: { code: 6950, name: 'Depreciation', type: 'expense', normalSide: 'debit' },
  disposal: { code: 6960, name: 'Gain or loss on disposal of assets', type: 'expense', normalSide: 'debit' },
} as const;

const STANDARD_CATEGORIES: { name: string; kind: StandardCategory['kind']; lifeMonths: number; cost: keyof typeof STANDARD_ACCOUNTS; accumulated: keyof typeof STANDARD_ACCOUNTS }[] = [
  { name: 'Furniture and equipment', kind: 'equipment', lifeMonths: 60, cost: 'furniture', accumulated: 'furnitureAcc' },
  { name: 'Motor vehicles', kind: 'vehicle', lifeMonths: 60, cost: 'vehicles', accumulated: 'vehiclesAcc' },
  { name: 'Computers and IT equipment', kind: 'equipment', lifeMonths: 36, cost: 'computers', accumulated: 'computersAcc' },
];

/**
 * The accounts to create and the categories to add for a company starting fixed assets. An account of the same name and
 * type is reused; a code taken by another account moves to the next free code. Categories that exist by name are skipped.
 */
export function planStandardAssetSetup(chart: ChartAccount[], existingCategories: string[] = []): { create: StandardAccount[]; categories: StandardCategory[] } {
  const taken = new Set(chart.map((a) => a.code));
  const create: StandardAccount[] = [];
  const codes = {} as Record<keyof typeof STANDARD_ACCOUNTS, string>;
  for (const [key, want] of Object.entries(STANDARD_ACCOUNTS) as [keyof typeof STANDARD_ACCOUNTS, (typeof STANDARD_ACCOUNTS)[keyof typeof STANDARD_ACCOUNTS]][]) {
    const same = chart.find((a) => a.type === want.type && a.name.trim().toLowerCase() === want.name.toLowerCase());
    if (same) {
      codes[key] = same.code;
      continue;
    }
    let code = want.code;
    while (taken.has(String(code))) code += 1;
    taken.add(String(code));
    codes[key] = String(code);
    create.push({ code: String(code), name: want.name, type: want.type, normalSide: want.normalSide });
  }
  const have = new Set(existingCategories.map((n) => n.trim().toLowerCase()));
  const categories = STANDARD_CATEGORIES.filter((c) => !have.has(c.name.toLowerCase())).map((c) => ({
    name: c.name,
    kind: c.kind,
    lifeMonths: c.lifeMonths,
    cost: codes[c.cost],
    accumulated: codes[c.accumulated],
    expense: codes.depreciation,
    disposal: codes.disposal,
  }));
  // Accounts only the skipped categories would use are not created.
  const used = new Set(categories.flatMap((c) => [c.cost, c.accumulated, c.expense, c.disposal]));
  return { create: create.filter((a) => used.has(a.code)), categories };
}

/** Splits a total into `n` shares to the cent (the odd cents go on the first ones); the shares add back to the total. */
export function splitAmount(total: number, n: number): number[] {
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / n);
  const extra = cents - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
}

/**
 * An asset registered as "already in the opening balances" posts nothing, so the books must already hold it: the asset
 * account's balance not yet in the register has to cover its cost, and likewise its depreciation to date on the accumulated
 * depreciation account. Otherwise the register and the books disagree from the first day (CG-F01, CG-F02). Amounts in rupees.
 */
export function openingInBooksProblem(input: {
  cost: number;
  accumulated: number;
  costAccount: { code: string; notInRegister: number };
  accumulatedAccount?: { code: string; notInRegister: number } | null;
}): string | null {
  const cents = (v: number) => Math.round(v * 100);
  const money = (v: number) => `LKR ${(cents(v) / 100).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const choose = 'Enter the opening balances first, or choose "No: post it against equity".';
  if (cents(input.cost) > cents(input.costAccount.notInRegister)) {
    return `The books hold ${money(Math.max(0, input.costAccount.notInRegister))} on account ${input.costAccount.code} that is not in the register yet, less than this cost of ${money(input.cost)}. ${choose}`;
  }
  if (input.accumulated > 0 && input.accumulatedAccount && cents(input.accumulated) > cents(input.accumulatedAccount.notInRegister)) {
    return `The books hold ${money(Math.max(0, input.accumulatedAccount.notInRegister))} of depreciation on account ${input.accumulatedAccount.code} that is not in the register yet, less than this depreciation to date of ${money(input.accumulated)}. ${choose}`;
  }
  return null;
}
