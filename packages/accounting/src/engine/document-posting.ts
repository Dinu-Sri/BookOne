import { centsToNumber, centsToString, sideTotalsCents, toCents, vatOn } from '../money';
import { DELIVERY_CHARGES_ACCOUNT } from '../document-guards';
/**
 * Pure journal builders for Sales / Purchase / Inventory documents.
 * Used for accounting accuracy tests without DB coupling.
 */

export type JournalSide = 'debit' | 'credit';

export interface PostingLine {
  accountCode: string;
  side: JournalSide;
  amount: number;
  memo: string;
  /** Named on the document line; without it the entry's department applies (docs/DEPARTMENTS_DESIGN.md DP2). */
  departmentId?: string;
}

/** Amounts add up per account and, where a document line names one, per department. */
const accountKey = (code: string, departmentId?: string | null) => (departmentId ? `${code}|${departmentId}` : code);
const fromKey = (key: string): Pick<PostingLine, 'accountCode' | 'departmentId'> => {
  const [accountCode, departmentId] = key.split('|') as [string, string?];
  return departmentId ? { accountCode, departmentId } : { accountCode };
};
const ofDepartment = (departmentId?: string | null) => (departmentId ? { departmentId } : {});

/** Physical goods track qty + COGS. Legacy 'stocked' is treated as physical. */
export function isPhysicalProduct(type?: string | null): boolean {
  return type === 'physical' || type === 'stocked';
}

/** Hire fleet — stays on the books; invoice must not COGS or consume qty. */
export function isRentalProduct(type?: string | null): boolean {
  return type === 'rental';
}

/** Qty-tracked products: sold goods and rental fleet. */
export function tracksStockQty(type?: string | null): boolean {
  return isPhysicalProduct(type) || isRentalProduct(type);
}

export interface SaleLineInput {
  description: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  /** Exact cost of the lots sold; used instead of quantity * unitCost (sales only). */
  totalCost?: number;
  discountAmount?: number;
  /** physical | digital | service | stocked (legacy) */
  productType?: string;
  revenueAccountCode?: string;
  /** Credit note only: an amount line (a settlement discount, say) debits this account instead of sales returns 4100. */
  returnAccountCode?: string;
  cogsAccountCode?: string;
  inventoryAccountCode?: string;
  departmentId?: string | null;
}

export interface BuiltSalePosting {
  /** Amount excluding VAT (revenue base) */
  netTotal: number;
  /** VAT amount (0 if commercial / zero-rated) */
  vatTotal: number;
  /** Inclusive total charged to customer */
  grandTotal: number;
  cogsTotal: number;
  lines: PostingLine[];
}

/** Purchase line bucket for mixed inventory + expense bills */
export interface PurchaseLineBucket {
  /** Line amount ex-VAT (after discounts) */
  amount: number;
  /** true → inventory 5100; false → expense account */
  isInventory: boolean;
  expenseAccountCode?: string;
  departmentId?: string | null;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Human-readable VAT % for journal memos. Does not change money rounding. */
export function formatVatPercent(rate: number): string {
  if (!Number.isFinite(rate) || rate === 0) return '0';
  const cleaned = Number((Math.round(rate * 1e10) / 1e10).toPrecision(12));
  if (!Number.isFinite(cleaned) || cleaned === 0) return '0';
  return cleaned.toFixed(10).replace(/\.?0+$/, '');
}

/** Debits equal credits exactly, in integer cents; every line must be an exact 2-decimal amount (CoreGuard D3). */
function assertBalanced(lines: PostingLine[]) {
  const { debit, credit } = sideTotalsCents(lines);
  if (debit !== credit) {
    throw new Error(`Unbalanced journal: debit ${centsToString(debit)} != credit ${centsToString(credit)}`);
  }
}

/**
 * Credit sale: Dr AR/Cash (incl. VAT), Cr Revenue (ex-VAT), optional Cr Output VAT 2200,
 * optional COGS/Inventory for physical lines.
 * unitPrice is treated as **excluding VAT**.
 */
export function buildSalesInvoicePosting(input: {
  lines: SaleLineInput[];
  headerDiscount?: number;
  settledCashAccountCode?: string | null;
  /** A sale paid in more than one way: each account gets its part. The parts must add up to the sale. */
  cashSplit?: { accountCode: string; amount: number }[];
  /**
   * Loyalty points paying part of a POS sale (docs/LOYALTY_POINTS_DESIGN.md section 4). `amount` is what the points pay
   * (points x point value) and counts towards the payments; the liability is debited by what the points carried
   * (`carryingValue`, the same as `amount` with face value), and any difference reduces revenue through the deferral account.
   */
  pointsTender?: PointsTender;
  vatRatePercent?: number;
  outputVatAccountCode?: string;
  /**
   * A delivery fee the customer is charged (the document's freight): owed with the sale, income of its own, outside VAT
   * (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 5.5). Credited to `deliveryAccountCode` (default 4050 Delivery charges).
   */
  deliveryCharge?: number;
  deliveryAccountCode?: string;
  memo?: string;
}): BuiltSalePosting {
  const memo = input.memo ?? 'Sales invoice';
  const headerDiscount = round2(input.headerDiscount ?? 0);
  const vatRate = Math.max(0, input.vatRatePercent ?? 0);
  const delivery = input.deliveryCharge ?? 0;
  if (!(delivery >= 0) || round2(delivery) !== delivery) {
    throw new Error(`The delivery charge must be zero or more, in whole cents (${delivery}).`);
  }

  let gross = 0;
  let lineDiscounts = 0;
  let cogsTotal = 0;
  const cogsLines: PostingLine[] = [];

  for (const line of input.lines) {
    const lineGross = round2(line.quantity * line.unitPrice);
    const disc = round2(line.discountAmount ?? 0);
    gross = round2(gross + lineGross);
    lineDiscounts = round2(lineDiscounts + disc);

    if (isPhysicalProduct(line.productType) && line.quantity > 0) {
      const cogs = round2(line.totalCost ?? line.quantity * line.unitCost);
      cogsTotal = round2(cogsTotal + cogs);
      if (cogs > 0) {
        cogsLines.push(
          {
            accountCode: line.cogsAccountCode ?? '5000',
            side: 'debit',
            amount: cogs,
            memo: `COGS ${line.description}`,
            ...ofDepartment(line.departmentId),
          },
          {
            accountCode: line.inventoryAccountCode ?? '5100',
            side: 'credit',
            amount: cogs,
            memo: `Inventory out ${line.description}`,
          },
        );
      }
    }
  }

  const netTotal = round2(Math.max(0, gross - lineDiscounts - headerDiscount));
  const vatTotal = vatOn(netTotal, vatRate);
  const grandTotal = round2(netTotal + vatTotal + delivery);
  const settleCode = input.settledCashAccountCode ?? null;
  const controlCode = settleCode ?? '1300';
  const vatCode = input.outputVatAccountCode ?? '2200';

  // Allocate net revenue across lines (by line contribution), honour product revenue accounts
  const lineNets = input.lines.map((line) => {
    const lineGross = round2(line.quantity * line.unitPrice);
    const disc = round2(line.discountAmount ?? 0);
    return Math.max(0, lineGross - disc);
  });
  const lineNetSum = lineNets.reduce((s, n) => s + n, 0) || 1;
  // Spread header discount proportionally
  const revByAccount = new Map<string, number>();
  for (let i = 0; i < input.lines.length; i++) {
    const line = input.lines[i]!;
    const share = lineNets[i]! / lineNetSum;
    const lineRev = round2(lineNets[i]! - headerDiscount * share);
    if (lineRev <= 0) continue;
    const code = accountKey(line.revenueAccountCode || '4000', line.departmentId);
    revByAccount.set(code, round2((revByAccount.get(code) ?? 0) + lineRev));
  }
  // Fix rounding so revenue credits equal netTotal
  let revSum = round2([...revByAccount.values()].reduce((s, n) => s + n, 0));
  if (revByAccount.size > 0 && revSum !== netTotal) {
    const firstKey = revByAccount.keys().next().value as string;
    revByAccount.set(firstKey, round2((revByAccount.get(firstKey) ?? 0) + (netTotal - revSum)));
  }
  if (revByAccount.size === 0 && netTotal > 0) {
    revByAccount.set('4000', netTotal);
  }

  const points = pointsParts(input.pointsTender, grandTotal);
  const split = (input.cashSplit ?? []).filter((p) => round2(p.amount) !== 0);
  if (split.length > 0) {
    const paid = split.reduce((s, p) => s + toCents(p.amount), 0n) + toCents(points.amount);
    if (paid !== toCents(grandTotal)) {
      throw new Error(`The payments (${centsToString(paid)}) do not add up to the sale (${grandTotal}).`);
    }
  }
  const lines: PostingLine[] =
    split.length > 0
      ? split.map((p) => ({ accountCode: p.accountCode, side: 'debit' as const, amount: round2(p.amount), memo }))
      : round2(grandTotal - points.amount) > 0
        ? [{ accountCode: controlCode, side: 'debit', amount: round2(grandTotal - points.amount), memo }]
        : [];
  lines.push(...points.lines('debit', memo));
  // VAT on the cash part only (company setting): the points-paid part carries no VAT, so that VAT stays in revenue.
  const vatPosted = points.vat === null ? vatTotal : points.vat(vatTotal, vatRate);
  const vatToRevenue = round2(vatTotal - vatPosted);
  if (vatToRevenue > 0) {
    const first = revByAccount.keys().next().value as string | undefined;
    revByAccount.set(first ?? '4000', round2((first ? revByAccount.get(first)! : 0) + vatToRevenue));
  }
  for (const [code, amt] of revByAccount) {
    if (amt > 0) {
      lines.push({ ...fromKey(code), side: 'credit', amount: amt, memo });
    }
  }
  if (vatPosted > 0) {
    lines.push({
      accountCode: vatCode,
      side: 'credit',
      amount: vatPosted,
      memo: `Output VAT ${formatVatPercent(vatRate)}%`,
    });
  }
  if (delivery > 0) {
    lines.push({ accountCode: input.deliveryAccountCode ?? DELIVERY_CHARGES_ACCOUNT.code, side: 'credit', amount: delivery, memo: `${memo}: delivery` });
  }
  lines.push(...cogsLines);

  assertBalanced(lines);
  return { netTotal: round2(netTotal + vatToRevenue), vatTotal: vatPosted, grandTotal, cogsTotal, lines };
}

export interface PointsTender {
  /** What the points pay, LKR (points x point value). */
  amount: number;
  /** What the points carried in the liability; defaults to `amount`. */
  carryingValue?: number;
  liabilityAccountCode?: string;
  deferralAccountCode?: string;
  /** 'cash_only': no VAT on the part the points pay (company setting; default full price). */
  vatOnPoints?: 'full_price' | 'cash_only';
}

/** The lines and VAT rule for points paying (side 'debit', a sale) or coming back (side 'credit', a return). */
function pointsParts(tender: PointsTender | undefined, grandTotal: number) {
  const amount = round2(tender?.amount ?? 0);
  if (!tender || amount <= 0) return { amount: 0, lines: () => [] as PostingLine[], vat: null };
  if (amount > round2(grandTotal)) throw new Error(`Points (${amount}) cannot pay more than the bill (${grandTotal}).`);
  const carrying = round2(tender.carryingValue ?? amount);
  if (carrying < 0 || carrying > amount) throw new Error(`Points carried ${carrying}, more than they pay (${amount}).`);
  const liability = tender.liabilityAccountCode ?? '2430';
  const deferral = tender.deferralAccountCode ?? '4070';
  const lines = (side: JournalSide, memo: string): PostingLine[] => {
    const out: PostingLine[] = [];
    if (carrying > 0) out.push({ accountCode: liability, side, amount: carrying, memo: `${memo}: loyalty points` });
    if (round2(amount - carrying) > 0) {
      out.push({ accountCode: deferral, side, amount: round2(amount - carrying), memo: `${memo}: loyalty points above their carried value` });
    }
    return out;
  };
  const vat =
    tender.vatOnPoints === 'cash_only'
      ? (vatTotal: number, ratePercent: number) => {
          if (vatTotal <= 0 || ratePercent <= 0) return vatTotal;
          const taxable = Math.max(0, grandTotal - amount);
          return Math.min(vatTotal, Math.floor((taxable * ratePercent * 100) / (100 + ratePercent) + 0.5 + 1e-9) / 100);
        }
      : null;
  return { amount, lines, vat };
}

/**
 * Sales return: Dr Sales Returns 4100, optional Dr Output VAT reverse 2200,
 * Cr AR/Cash (incl. VAT); reverse COGS for stocked.
 */
export function buildSalesReturnPosting(input: {
  lines: SaleLineInput[];
  headerDiscount?: number;
  refundCashAccountCode?: string | null;
  /** Points that paid the returned sale come back as points first (docs/LOYALTY_POINTS_DESIGN.md section 3); the rest is refunded. */
  pointsRefund?: PointsTender;
  /** Reverse output VAT at this % on net (matches original supply) */
  vatRatePercent?: number;
  outputVatAccountCode?: string;
  memo?: string;
}): BuiltSalePosting {
  const memo = input.memo ?? 'Sales return';
  const headerDiscount = round2(input.headerDiscount ?? 0);
  const vatRate = Math.max(0, input.vatRatePercent ?? 0);
  let lineNetSum = 0;
  let cogsTotal = 0;
  const cogsLines: PostingLine[] = [];

  for (const line of input.lines) {
    const lineNet = round2(line.quantity * line.unitPrice - (line.discountAmount ?? 0));
    lineNetSum = round2(lineNetSum + lineNet);
    if (isPhysicalProduct(line.productType) && line.quantity > 0) {
      const cogs = round2(line.totalCost ?? line.quantity * line.unitCost);
      cogsTotal = round2(cogsTotal + cogs);
      if (cogs > 0) {
        cogsLines.push(
          {
            accountCode: line.inventoryAccountCode ?? '5100',
            side: 'debit',
            amount: cogs,
            memo: `Restock ${line.description}`,
          },
          {
            accountCode: line.cogsAccountCode ?? '5000',
            side: 'credit',
            amount: cogs,
            memo: `COGS reverse ${line.description}`,
            ...ofDepartment(line.departmentId),
          },
        );
      }
    }
  }

  const netTotal = round2(Math.max(0, lineNetSum - headerDiscount));
  const vatTotal = vatOn(netTotal, vatRate);
  const grandTotal = round2(netTotal + vatTotal);
  const controlCode = input.refundCashAccountCode ?? '1300';
  const vatCode = input.outputVatAccountCode ?? '2200';

  // Each line's net goes to its own account (4100 unless the line names one); a header discount is spread by line.
  const byAccount = new Map<string, number>();
  for (const line of input.lines) {
    const lineNet = round2(line.quantity * line.unitPrice - (line.discountAmount ?? 0));
    const share = lineNetSum > 0 ? round2(lineNet - (headerDiscount * lineNet) / lineNetSum) : 0;
    const code = accountKey(line.returnAccountCode || '4100', line.departmentId);
    byAccount.set(code, round2((byAccount.get(code) ?? 0) + share));
  }
  const spread = round2([...byAccount.values()].reduce((t, n) => t + n, 0));
  if (byAccount.size === 0) byAccount.set('4100', netTotal);
  else if (spread !== netTotal) {
    const first = byAccount.keys().next().value as string;
    byAccount.set(first, round2(byAccount.get(first)! + netTotal - spread));
  }
  const points = pointsParts(input.pointsRefund, grandTotal);
  // VAT on the cash part only: the points part carried none, so none is reversed on it.
  const vatReversed = points.vat === null ? vatTotal : points.vat(vatTotal, vatRate);
  const vatToReturns = round2(vatTotal - vatReversed);
  if (vatToReturns > 0) {
    const first = byAccount.keys().next().value as string;
    byAccount.set(first, round2(byAccount.get(first)! + vatToReturns));
  }
  const lines: PostingLine[] = [...byAccount]
    .filter(([, amount]) => amount > 0)
    .map(([key, amount]) => ({ ...fromKey(key), side: 'debit' as const, amount, memo }));
  if (lines.length === 0) lines.push({ accountCode: '4100', side: 'debit', amount: round2(netTotal + vatToReturns), memo });
  if (vatReversed > 0) {
    // Reverse original Cr Output VAT
    lines.push({
      accountCode: vatCode,
      side: 'debit',
      amount: vatReversed,
      memo: `Output VAT reverse ${formatVatPercent(vatRate)}%`,
    });
  }
  const refund = round2(grandTotal - points.amount);
  if (refund > 0) {
    lines.push({
      accountCode: controlCode,
      side: 'credit',
      amount: refund,
      memo,
    });
  }
  lines.push(...points.lines('credit', memo));
  lines.push(...cogsLines);

  assertBalanced(lines);
  return { netTotal: round2(netTotal + vatToReturns), vatTotal: vatReversed, grandTotal, cogsTotal, lines };
}

/**
 * What each purchase line costs, in total and per unit: its share of the net after the header discount, plus, for goods, its share of freight,
 * duty and other charges. Services carry no freight when the bill has goods, as in the journal.
 */
export function purchaseLineCosts(
  lines: ReadonlyArray<{ lineTotal: number; quantity: number; isInventory: boolean }>,
  supplyExVat: number,
  landedExtra: number,
): Array<{ value: number; unitCost: number }> {
  const all = lines.reduce((s, l) => s + Math.max(0, l.lineTotal), 0) || 1;
  const goods = lines.reduce((s, l) => s + (l.isInventory ? Math.max(0, l.lineTotal) : 0), 0);
  return lines.map((l) => {
    const total = Math.max(0, l.lineTotal);
    const landed = l.isInventory && goods > 0 ? (total / goods) * landedExtra : 0;
    const value = (total / all) * supplyExVat + landed;
    return { value: round2(value), unitCost: l.quantity > 0 ? round2(value / l.quantity) : 0 };
  });
}

/** Each bucket is rounded on its own; the cents that leaves (at most one per bucket) go to the largest, so the entry equals the document. */
function exactBuckets(buckets: PurchaseLineBucket[] | undefined, total: number): PurchaseLineBucket[] {
  if (!buckets?.length) return [];
  const rest = round2(total - buckets.reduce((s, b) => s + round2(Math.max(0, b.amount)), 0));
  if (rest === 0 || Math.abs(rest) > round2(buckets.length / 100)) return buckets;
  const largest = buckets.reduce((a, b) => (b.amount > a.amount ? b : a));
  return buckets.map((b) => (b === largest ? { ...b, amount: round2(b.amount + rest) } : b));
}

/** `clear`: the value the goods were received at. `toCogs`: the part of a price difference that belongs to goods already sold. */
function splitInventoryDebits(invTotal: number, clear: number, toCogs: number, memo: string): PostingLine[] {
  const out: PostingLine[] = [];
  const add = (accountCode: string, amount: number, text: string) => {
    const amt = round2(amount);
    if (amt !== 0) out.push({ accountCode, side: amt > 0 ? 'debit' : 'credit', amount: Math.abs(amt), memo: text });
  };
  add('2150', clear, `${memo} · clear GRNI`);
  add('5100', invTotal - clear - toCogs, memo);
  add('5000', toCogs, `${memo} · price difference of goods already sold`);
  return out;
}

const signedTotal = (lines: PostingLine[]) => round2(lines.reduce((s, l) => s + (l.side === 'debit' ? l.amount : -l.amount), 0));

function buildPurchaseDebits(input: {
  goodsTotal: number;
  landedExtra: number;
  expenseAccountCode: string;
  isInventoryPurchase?: boolean;
  lineBuckets?: PurchaseLineBucket[];
  memo: string;
  /**
   * Inventory amount already capitalised on GRN (Dr 5100 / Cr 2150).
   * On the bill this portion Dr 2150 (clear liability) instead of Dr 5100 again.
   */
  grniClearAmount?: number;
  priceToCogs?: number;
}): PostingLine[] {
  const goods = round2(input.goodsTotal);
  const landed = round2(Math.max(0, input.landedExtra));
  const memo = input.memo;
  const clear = round2(Math.max(0, input.grniClearAmount ?? 0));
  const toCogs = round2(input.priceToCogs ?? 0);

  // Mixed-line path: per-line inventory vs expense
  if (input.lineBuckets && input.lineBuckets.length > 0) {
    let inv = 0;
    const expMap = new Map<string, number>();
    for (const b of exactBuckets(input.lineBuckets, goods)) {
      const amt = round2(Math.max(0, b.amount));
      if (amt <= 0) continue;
      if (b.isInventory) inv = round2(inv + amt);
      else {
        const code = accountKey(b.expenseAccountCode || input.expenseAccountCode || '6800', b.departmentId);
        expMap.set(code, round2((expMap.get(code) ?? 0) + amt));
      }
    }
    // Landed extras capitalise into inventory if any stock lines, else default expense
    if (landed > 0) {
      if (inv > 0) inv = round2(inv + landed);
      else {
        const code = input.expenseAccountCode || '6800';
        expMap.set(code, round2((expMap.get(code) ?? 0) + landed));
      }
    }
    const debits: PostingLine[] = inv > 0 ? splitInventoryDebits(inv, clear, toCogs, memo) : [];
    for (const [code, amt] of expMap) {
      if (amt > 0) debits.push({ ...fromKey(code), side: 'debit', amount: amt, memo });
    }
    if (debits.length === 0) {
      debits.push({
        accountCode: input.isInventoryPurchase ? '5100' : input.expenseAccountCode || '6800',
        side: 'debit',
        amount: round2(goods + landed),
        memo,
      });
    }
    return debits;
  }

  // Legacy all-or-nothing
  const base = round2(goods + landed);
  if (input.isInventoryPurchase) {
    const debits = base > 0 ? splitInventoryDebits(base, clear, toCogs, memo) : [];
    return debits.length > 0 ? debits : [{ accountCode: '5100', side: 'debit', amount: base, memo }];
  }
  return [{ accountCode: input.expenseAccountCode || '6800', side: 'debit', amount: base, memo }];
}

/**
 * GRN with GRNI: Dr Inventory 5100 / Cr Goods received not invoiced 2150.
 * Qty still moves on the commercial path; this only capitalises BS inventory early.
 */
export function buildGrnPosting(input: {
  inventoryAmount: number;
  inventoryAccountCode?: string;
  grniAccountCode?: string;
  memo?: string;
}): PostingLine[] {
  const amt = round2(Math.max(0, input.inventoryAmount));
  if (amt <= 0) return [];
  const memo = input.memo ?? 'Goods received';
  const lines: PostingLine[] = [
    {
      accountCode: input.inventoryAccountCode ?? '5100',
      side: 'debit',
      amount: amt,
      memo,
    },
    {
      accountCode: input.grniAccountCode ?? '2150',
      side: 'credit',
      amount: amt,
      memo,
    },
  ];
  assertBalanced(lines);
  return lines;
}

/**
 * Vendor bill: Dr Inventory and/or Expense (+ Input VAT), Cr AP.
 * Prefer `lineBuckets` for mixed goods/services; else `isInventoryPurchase` all-or-nothing.
 */
export function buildVendorBillPosting(input: {
  total: number;
  expenseAccountCode: string;
  memo?: string;
  isInventoryPurchase?: boolean;
  vatRatePercent?: number;
  inputVatAccountCode?: string;
  landedExtra?: number;
  /** Mixed-line split (amounts ex-VAT, before landed) */
  lineBuckets?: PurchaseLineBucket[];
  /** Inventory value already on GRNI — Dr 2150 instead of 5100 for that portion */
  grniClearAmount?: number;
  /** Price difference against the receipt that belongs to goods already sold (signed) */
  priceToCogs?: number;
  /** VAT of the document when it is not the rate on the goods alone, e.g. with a supplier's delivery charge. */
  vatAmount?: number;
}): PostingLine[] {
  const goods = round2(input.total);
  const landed = round2(Math.max(0, input.landedExtra ?? 0));
  const vatRate = Math.max(0, input.vatRatePercent ?? 0);
  const vatTotal = input.vatAmount ?? vatOn(goods, vatRate);
  const vatCode = input.inputVatAccountCode ?? '2300';
  const memo = input.memo ?? 'Vendor bill';

  const debits = buildPurchaseDebits({
    goodsTotal: goods,
    landedExtra: landed,
    expenseAccountCode: input.expenseAccountCode,
    isInventoryPurchase: input.isInventoryPurchase,
    lineBuckets: input.lineBuckets,
    grniClearAmount: input.grniClearAmount,
    priceToCogs: input.priceToCogs,
    memo,
  });

  const baseDebit = signedTotal(debits);
  const apTotal = round2(baseDebit + vatTotal);
  const lines: PostingLine[] = [...debits];
  if (vatTotal > 0) {
    lines.push({
      accountCode: vatCode,
      side: 'debit',
      amount: vatTotal,
      memo: `Input VAT ${formatVatPercent(vatRate)}%`,
    });
  }
  lines.push({ accountCode: '2100', side: 'credit', amount: apTotal, memo });
  assertBalanced(lines);
  return lines;
}

/** Cash purchase: Dr Inv/Expense (+ Input VAT), Cr Bank/Cash — no AP */
export function buildCashPurchasePosting(input: {
  total: number;
  expenseAccountCode: string;
  paymentAccountCode: string;
  memo?: string;
  isInventoryPurchase?: boolean;
  vatRatePercent?: number;
  inputVatAccountCode?: string;
  landedExtra?: number;
  lineBuckets?: PurchaseLineBucket[];
  grniClearAmount?: number;
  priceToCogs?: number;
  /** VAT of the document when it is not the rate on the goods alone, e.g. with a supplier's delivery charge. */
  vatAmount?: number;
}): PostingLine[] {
  const goods = round2(input.total);
  const landed = round2(Math.max(0, input.landedExtra ?? 0));
  const vatRate = Math.max(0, input.vatRatePercent ?? 0);
  const vatTotal = input.vatAmount ?? vatOn(goods, vatRate);
  const payCode = input.paymentAccountCode || '1000';
  const vatCode = input.inputVatAccountCode ?? '2300';
  const memo = input.memo ?? 'Cash purchase';

  const debits = buildPurchaseDebits({
    goodsTotal: goods,
    landedExtra: landed,
    expenseAccountCode: input.expenseAccountCode,
    isInventoryPurchase: input.isInventoryPurchase,
    lineBuckets: input.lineBuckets,
    grniClearAmount: input.grniClearAmount,
    priceToCogs: input.priceToCogs,
    memo,
  });

  const baseDebit = signedTotal(debits);
  const payTotal = round2(baseDebit + vatTotal);
  const lines: PostingLine[] = [...debits];
  if (vatTotal > 0) {
    lines.push({
      accountCode: vatCode,
      side: 'debit',
      amount: vatTotal,
      memo: `Input VAT ${formatVatPercent(vatRate)}%`,
    });
  }
  lines.push({ accountCode: payCode, side: 'credit', amount: payTotal, memo });
  assertBalanced(lines);
  return lines;
}

/**
 * Purchase return.
 * Credit purchase: Dr AP 2100 …
 * Cash purchase return: Dr refund cash account (not AP) …
 * Cr Inventory/Expense (+ reverse Input VAT).
 */
export function buildPurchaseReturnPosting(input: {
  total: number;
  expenseAccountCode?: string;
  isInventoryPurchase?: boolean;
  memo?: string;
  vatRatePercent?: number;
  inputVatAccountCode?: string;
  /**
   * When set (e.g. 1000/1100), refunds cash/bank instead of reducing AP.
   * Use for returns of cash purchases.
   */
  refundCashAccountCode?: string | null;
  lineBuckets?: PurchaseLineBucket[];
  /** FIFO: exact cost of the lots that leave. The rest of the supplier's credit goes to cost of sales. */
  inventoryCost?: number;
}): PostingLine[] {
  const goods = round2(input.total);
  const vatRate = Math.max(0, input.vatRatePercent ?? 0);
  const vatTotal = vatOn(goods, vatRate);
  const vatCode = input.inputVatAccountCode ?? '2300';
  const memo = input.memo ?? 'Purchase return';
  const settleCode = input.refundCashAccountCode?.trim() || '2100';
  const settleTotal = round2(goods + vatTotal);

  // Credit inventory / expense
  const creditLines: PostingLine[] = [];
  if (input.lineBuckets && input.lineBuckets.length > 0) {
    let inv = 0;
    const expMap = new Map<string, number>();
    for (const b of exactBuckets(input.lineBuckets, goods)) {
      const amt = round2(Math.max(0, b.amount));
      if (amt <= 0) continue;
      if (b.isInventory) inv = round2(inv + amt);
      else {
        const code = accountKey(b.expenseAccountCode || input.expenseAccountCode || '6800', b.departmentId);
        expMap.set(code, round2((expMap.get(code) ?? 0) + amt));
      }
    }
    if (inv > 0) {
      const cost = round2(input.inventoryCost ?? inv);
      const gain = round2(inv - cost);
      if (cost > 0) creditLines.push({ accountCode: '5100', side: 'credit', amount: cost, memo });
      if (gain !== 0) {
        creditLines.push({ accountCode: '5000', side: gain > 0 ? 'credit' : 'debit', amount: Math.abs(gain), memo: `${memo} · cost difference` });
      }
    }
    for (const [code, amt] of expMap) {
      if (amt > 0) creditLines.push({ ...fromKey(code), side: 'credit', amount: amt, memo });
    }
  }
  if (creditLines.length === 0) {
    const creditCode = input.isInventoryPurchase ? '5100' : input.expenseAccountCode ?? '6800';
    creditLines.push({ accountCode: creditCode, side: 'credit', amount: goods, memo });
  }

  const lines: PostingLine[] = [
    { accountCode: settleCode, side: 'debit', amount: settleTotal, memo },
    ...creditLines,
  ];
  if (vatTotal > 0) {
    lines.push({
      accountCode: vatCode,
      side: 'credit',
      amount: vatTotal,
      memo: `Input VAT reverse ${formatVatPercent(vatRate)}%`,
    });
  }
  assertBalanced(lines);
  return lines;
}

/**
 * The builders above put goods on 5100; this moves them to the inventory accounts of the products, so a purchase and the sale that follows use the
 * same account. `shares`: debit per account (negative for goods that leave). Cents that do not divide go to the largest share.
 */
export function onInventoryAccounts(lines: PostingLine[], shares: ReadonlyArray<readonly [string, number]>): PostingLine[] {
  if (shares.every(([code]) => code === '5100')) return lines;
  const goods = lines.filter((l) => l.accountCode === '5100');
  const byAccount = new Map<string, number>();
  for (const [code, amount] of shares) byAccount.set(code, round2((byAccount.get(code) ?? 0) + amount));
  const [largest] = [...byAccount].reduce((a, b) => (Math.abs(b[1]) > Math.abs(a[1]) ? b : a));
  const rest = round2(signedTotal(goods) - [...byAccount.values()].reduce((s, v) => s + v, 0));
  byAccount.set(largest, round2(byAccount.get(largest)! + rest));
  const memo = goods[0]?.memo ?? lines[0]?.memo ?? 'Inventory';
  const out = lines.filter((l) => l.accountCode !== '5100');
  for (const [accountCode, amount] of byAccount) {
    if (amount !== 0) out.push({ accountCode, side: amount > 0 ? 'debit' : 'credit', amount: Math.abs(amount), memo });
  }
  assertBalanced(out);
  return out;
}

/** Stock adjustment: `totalCost` when the lots used are known, else qty delta * cost; positive qty increases inventory asset */
export function buildStockAdjustmentPosting(input: {
  quantityDelta: number;
  unitCost: number;
  totalCost?: number;
  expenseAccountCode?: string;
  inventoryAccountCode?: string;
  memo?: string;
}): PostingLine[] {
  const amount = round2(input.totalCost ?? Math.abs(input.quantityDelta) * input.unitCost);
  if (amount === 0) return [];
  const expense = input.expenseAccountCode ?? '6800';
  const inventory = input.inventoryAccountCode ?? '5100';
  const memo = input.memo ?? 'Stock adjustment';
  const increase = input.quantityDelta > 0;
  const lines: PostingLine[] = increase
    ? [
        { accountCode: inventory, side: 'debit', amount, memo },
        { accountCode: expense, side: 'credit', amount, memo },
      ]
    : [
        { accountCode: expense, side: 'debit', amount, memo },
        { accountCode: inventory, side: 'credit', amount, memo },
      ];
  assertBalanced(lines);
  return lines;
}

/**
 * Opening stock: capitalise inventory against equity (SME opening balance).
 * Dr 5100 Inventory · Cr 3000 Owner Equity (or opening equity code).
 */
export function buildOpeningStockPosting(input: {
  quantity: number;
  unitCost: number;
  equityAccountCode?: string;
  inventoryAccountCode?: string;
  memo?: string;
}): PostingLine[] {
  const amount = round2(Math.abs(input.quantity) * input.unitCost);
  if (amount === 0 || input.quantity <= 0) return [];
  const equity = input.equityAccountCode ?? '3000';
  const memo = input.memo ?? 'Opening stock';
  const lines: PostingLine[] = [
    { accountCode: input.inventoryAccountCode ?? '5100', side: 'debit', amount, memo },
    { accountCode: equity, side: 'credit', amount, memo },
  ];
  assertBalanced(lines);
  return lines;
}

export function sumSides(lines: PostingLine[]) {
  const { debit, credit } = sideTotalsCents(lines);
  return { debit: centsToNumber(debit), credit: centsToNumber(credit) };
}

/**
 * Supplier rebate credit note on a bill (golden GC-011 E06): Dr payables (with VAT), Cr input VAT, and the net is taken off cost.
 * For each line the rebate per unit times what of that bill is still in stock lowers the stock (its inventory account);
 * the rest of the line's rebate is for goods already sold, so it lowers cost of sales (or the line's expense account).
 */
export function supplierRebatePosting(input: {
  rateBp: number;
  vatRatePercent: number;
  lines: { net: number; unitPrice: number; onHandQty: number; inventoryAccountCode?: string; costAccountCode: string }[];
  payableAccountCode?: string;
  inputVatAccountCode?: string;
  memo?: string;
}): { net: number; vat: number; gross: number; toInventory: number; unitRebates: number[]; lines: PostingLine[] } {
  if (!(input.rateBp > 0) || input.rateBp > 10_000) throw new Error('A rebate is more than 0 % and at most 100 % of the bill.');
  const memo = input.memo ?? 'Supplier rebate';
  const supply = input.lines.reduce((t, l) => t + toCents(l.net), 0n);
  const netCents = (supply * BigInt(input.rateBp) + 5_000n) / 10_000n;
  if (netCents <= 0n) throw new Error('The rebate comes to nothing.');
  const credits = new Map<string, bigint>();
  const add = (code: string, cents: bigint) => cents !== 0n && credits.set(code, (credits.get(code) ?? 0n) + cents);
  const unitRebates: number[] = [];
  let given = 0n;
  let toInventory = 0n;
  input.lines.forEach((l, i) => {
    const lineCents = i === input.lines.length - 1 ? netCents - given : (toCents(l.net) * BigInt(input.rateBp) + 5_000n) / 10_000n;
    given += lineCents;
    const unit = Math.round(l.unitPrice * input.rateBp) / 10_000;
    unitRebates.push(round2(unit));
    const onHand = l.inventoryAccountCode && l.onHandQty > 0 ? toCents(round2(l.onHandQty * round2(unit))) : 0n;
    const stock = onHand > lineCents ? lineCents : onHand;
    toInventory += stock;
    if (l.inventoryAccountCode) add(l.inventoryAccountCode, stock);
    add(l.costAccountCode, lineCents - stock);
  });
  const net = centsToNumber(netCents);
  const vat = vatOn(net, Math.max(0, input.vatRatePercent));
  const gross = round2(net + vat);
  const lines: PostingLine[] = [{ accountCode: input.payableAccountCode ?? '2100', side: 'debit', amount: gross, memo }];
  for (const [accountCode, cents] of credits) lines.push({ accountCode, side: 'credit', amount: centsToNumber(cents), memo });
  if (vat > 0) lines.push({ accountCode: input.inputVatAccountCode ?? '2300', side: 'credit', amount: vat, memo });
  assertBalanced(lines);
  return { net, vat, gross, toInventory: centsToNumber(toInventory), unitRebates, lines };
}
