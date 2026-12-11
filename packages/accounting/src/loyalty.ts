/**
 * Loyalty points at the POS: the pure rule (docs/LOYALTY_POINTS_DESIGN.md section 3). No database.
 * Guard G22 and checks CG-A16 / CG-A17 hold the same rules on the stored register.
 */
import { centsToNumber, toCents } from './money';

export type LoyaltyEarnBase = 'total_incl_vat' | 'net_excl_vat';
export type LoyaltyAllocation = 'face_value' | 'relative_ssp';
export type LoyaltyVatOnPoints = 'full_price' | 'cash_only';

export type LoyaltySettings = {
  enabled: boolean;
  /** Earn points_per_unit points for each whole earn_unit of the base (LKR). */
  earnUnit: number;
  pointsPerUnit: number;
  /** One point pays this much at the till (LKR). */
  pointValue: number;
  earnBase: LoyaltyEarnBase;
  /** Exempt goods count towards the base. */
  earnOnExempt: boolean;
  /** The part of a bill paid with points earns points too. */
  earnOnPointsPaid: boolean;
  allocation: LoyaltyAllocation;
  /** Expected share of points never used, in basis points (relative_ssp only). */
  breakageRateBp: number;
  /** Months after earning that points expire; null = never. */
  expiryMonths: number | null;
  minRedeemPoints: number;
  vatOnPoints: LoyaltyVatOnPoints;
  liabilityAccountCode: string;
  deferralAccountCode: string;
};

export const LOYALTY_DEFAULTS: LoyaltySettings = {
  enabled: false,
  earnUnit: 100,
  pointsPerUnit: 1,
  pointValue: 1,
  earnBase: 'total_incl_vat',
  earnOnExempt: true,
  earnOnPointsPaid: false,
  allocation: 'face_value',
  breakageRateBp: 0,
  expiryMonths: 12,
  minRedeemPoints: 0,
  vatOnPoints: 'full_price',
  liabilityAccountCode: '2430',
  deferralAccountCode: '4070',
};

const round2 = (n: number) => centsToNumber(toCents(Math.round((n + Number.EPSILON) * 100) / 100));
/** Half-up to the cent on a positive amount (the design's rounding). */
const halfUp = (n: number) => Math.floor(n * 100 + 0.5 + 1e-9) / 100;

/** Points for a base: floor(base / unit) x points per unit. Whole points only; the rest of the unit is lost. */
export function pointsFor(base: number, s: Pick<LoyaltySettings, 'earnUnit' | 'pointsPerUnit'>): number {
  if (!(base > 0) || !(s.earnUnit > 0)) return 0;
  // In cents so 4,600.00 / 100 is exactly 46, never 45.99999.
  const units = toCents(round2(base)) / toCents(s.earnUnit);
  return Number(units) * s.pointsPerUnit;
}

export type SaleForPoints = {
  /** Bill total including VAT. */
  totalInclVat: number;
  /** Bill total without VAT. */
  netExclVat: number;
  /** Part of the bill (incl. VAT, which is none) that is exempt goods. */
  exemptAmount?: number;
  /** Part of the bill paid with points (LKR). */
  pointsPaid?: number;
};

/** The amount points are earned on, by the company's settings. */
export function earnBaseFor(sale: SaleForPoints, s: Pick<LoyaltySettings, 'earnBase' | 'earnOnExempt' | 'earnOnPointsPaid'>): number {
  const total = Math.max(0, sale.totalInclVat);
  let base = s.earnBase === 'total_incl_vat' ? total : Math.max(0, sale.netExclVat);
  if (!s.earnOnExempt) base -= Math.max(0, sale.exemptAmount ?? 0);
  if (!s.earnOnPointsPaid && (sale.pointsPaid ?? 0) > 0 && total > 0) {
    // The points-paid part is a share of the whole bill; take the same share off a net base.
    base -= s.earnBase === 'total_incl_vat' ? sale.pointsPaid! : (sale.pointsPaid! * Math.max(0, sale.netExclVat)) / total;
  }
  return round2(Math.max(0, base));
}

/**
 * Money set aside in the liability for points earned on a sale.
 * face_value: points x point value. relative_ssp (SLFRS 15): net sale x points SSP / (net sale + points SSP),
 * where SSP = points x point value x (1 - breakage).
 */
export function deferredValueFor(points: number, netSale: number, s: Pick<LoyaltySettings, 'allocation' | 'pointValue' | 'breakageRateBp'>): number {
  if (points <= 0) return 0;
  const face = round2(points * s.pointValue);
  if (s.allocation === 'face_value') return face;
  const ssp = points * s.pointValue * (1 - Math.min(9000, Math.max(0, s.breakageRateBp)) / 10000);
  const net = Math.max(0, netSale);
  if (net + ssp <= 0) return 0;
  return Math.min(face, halfUp((net * ssp) / (net + ssp)));
}

export type RedeemCheck = { ok: true; value: number } | { ok: false; error: string };

/** Can this many points pay part of this bill? Messages say what to do. */
export function checkRedeem(
  input: { points: number; balance: number; billTotal: number },
  s: Pick<LoyaltySettings, 'pointValue' | 'minRedeemPoints'>,
): RedeemCheck {
  const { points, balance, billTotal } = input;
  const money = (n: number) => round2(n).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (!Number.isInteger(points) || points <= 0) return { ok: false, error: 'Enter whole points to pay with. Nothing is posted.' };
  if (balance <= 0) {
    return { ok: false, error: `This customer has ${balance} points. Points pay again once the balance is above zero. Nothing is posted.` };
  }
  if (points < s.minRedeemPoints) {
    return { ok: false, error: `Points pay from ${s.minRedeemPoints} points. This customer has ${balance} points. Nothing is posted.` };
  }
  if (points > balance) {
    return {
      ok: false,
      error: `This customer has ${balance} points (LKR ${money(balance * s.pointValue)}). Points can pay up to LKR ${money(Math.min(balance * s.pointValue, billTotal))}. Nothing is posted.`,
    };
  }
  const value = round2(points * s.pointValue);
  if (value > round2(billTotal)) {
    const most = Math.floor(round2(billTotal) / s.pointValue);
    return { ok: false, error: `Points can pay up to the bill, LKR ${money(billTotal)} (${most} points). Nothing is posted.` };
  }
  return { ok: true, value };
}

/** A lot: a row that added points (earn, return_restore or an adjustment up), with what is left of it. */
export type PointsLot = {
  id: string;
  /** Points the lot added. */
  points: number;
  /** Money the lot put in the liability. */
  value: number;
  /** Points already used from it. */
  usedPoints: number;
  /** Money already used from it. */
  usedValue: number;
  entryDate: string;
  expiresOn: string | null;
};

export type Consumption = { lotId: string; points: number; value: number };

/** Value of taking `take` points from a lot: its share of the lot's value; the last points take what value is left. */
export function lotValueFor(lot: PointsLot, take: number): number {
  const left = lot.points - lot.usedPoints;
  if (take >= left) return round2(lot.value - lot.usedValue);
  return round2((lot.value * take) / lot.points);
}

/**
 * Use points oldest first (FIFO by entry date, then expiry). Returns the consumptions and the points not covered,
 * which is more than zero only when the lots do not hold enough.
 */
export function consumeFifo(lots: readonly PointsLot[], points: number): { consumptions: Consumption[]; uncovered: number; value: number } {
  const open = lots
    .filter((l) => l.points - l.usedPoints > 0)
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999') || a.id.localeCompare(b.id));
  const consumptions: Consumption[] = [];
  let need = points;
  for (const lot of open) {
    if (need <= 0) break;
    const take = Math.min(need, lot.points - lot.usedPoints);
    consumptions.push({ lotId: lot.id, points: take, value: lotValueFor(lot, take) });
    need -= take;
  }
  return { consumptions, uncovered: Math.max(0, need), value: round2(consumptions.reduce((s, c) => s + c.value, 0)) };
}

/** The date points earned on `earnedOn` expire: `months` later, the same day (or the month's last day). */
export function expiryDateFor(earnedOn: string, months: number | null): string | null {
  if (months === null || months <= 0) return null;
  const [y, m, d] = earnedOn.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Lots with points left whose expiry date is on or before `asOf`, and what expiring them takes. */
export function expiringLots(lots: readonly PointsLot[], asOf: string): Consumption[] {
  return lots
    .filter((l) => l.expiresOn !== null && l.expiresOn <= asOf && l.points - l.usedPoints > 0)
    .sort((a, b) => a.expiresOn!.localeCompare(b.expiresOn!) || a.id.localeCompare(b.id))
    .map((l) => ({ lotId: l.id, points: l.points - l.usedPoints, value: round2(l.value - l.usedValue) }));
}

/**
 * Points to take back when part of a sale is returned: points earned on the whole sale minus points the rest
 * of the sale would earn, less any already taken back. Never below zero.
 */
export function clawbackPointsFor(input: { earnedPoints: number; remainingBase: number; alreadyTakenBack: number }, s: Pick<LoyaltySettings, 'earnUnit' | 'pointsPerUnit'>): number {
  const keep = pointsFor(input.remainingBase, s);
  return Math.max(0, input.earnedPoints - keep - input.alreadyTakenBack);
}

/**
 * VAT when points pay part of a bill. full_price (default, golden E11): VAT stays on the full price.
 * cash_only: the points-paid part carries no VAT, so VAT is the tax fraction of the rest; the difference stays in revenue.
 */
export function vatWithPoints(input: { grandTotal: number; vatTotal: number; vatRatePercent: number; pointsPaid: number }, mode: LoyaltyVatOnPoints): number {
  if (mode === 'full_price' || input.pointsPaid <= 0 || input.vatTotal <= 0 || input.vatRatePercent <= 0) return round2(input.vatTotal);
  const taxable = Math.max(0, input.grandTotal - input.pointsPaid);
  return Math.min(round2(input.vatTotal), halfUp((taxable * input.vatRatePercent) / (100 + input.vatRatePercent)));
}

/** A customer's balance from their rows (signed points). */
export function pointsBalance(rows: readonly { points: number }[]): number {
  return rows.reduce((s, r) => s + r.points, 0);
}

export type LoyaltyPostingLine = { accountCode: string; side: 'debit' | 'credit'; amount: number; memo: string };

/**
 * The entry for points earned, taken back, expired or adjusted (design section 4). Earning (or an adjustment up) moves the
 * value out of revenue into the liability: Dr deferral / Cr liability. Taking back, expiring (breakage) or an adjustment down
 * moves it back: Dr liability / Cr deferral. Spending and refunds sit inside the sale or return entry instead.
 */
export function loyaltyPosting(
  kind: 'earn' | 'return_clawback' | 'expire' | 'adjust',
  value: number,
  s: Pick<LoyaltySettings, 'liabilityAccountCode' | 'deferralAccountCode'>,
  memo: string,
): LoyaltyPostingLine[] {
  const amount = round2(Math.abs(value));
  if (amount === 0) return [];
  const up = kind === 'earn' || (kind === 'adjust' && value > 0);
  return [
    { accountCode: up ? s.deferralAccountCode : s.liabilityAccountCode, side: 'debit', amount, memo },
    { accountCode: up ? s.liabilityAccountCode : s.deferralAccountCode, side: 'credit', amount, memo },
  ];
}
