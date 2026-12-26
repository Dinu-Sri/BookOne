/** A document in another currency, shown in that currency (docs/FOREIGN_CURRENCY_DESIGN.md section 5). Client safe. */
export type DocumentFx = { rate: string; total: number; tax: number; discount: number; charges: number };

const round = (v: number) => Math.round(v * 100) / 100;

/** The columns of a saved document; null for an LKR document. */
export const documentFx = (d: { fxRate: string | null; fxTotal: string | null; fxTax: string | null; fxDiscount: string | null; fxCharges: string | null }): DocumentFx | null =>
  d.fxRate ? { rate: String(Number(d.fxRate)), total: Number(d.fxTotal), tax: Number(d.fxTax ?? 0), discount: Number(d.fxDiscount ?? 0), charges: Number(d.fxCharges ?? 0) } : null;

/** A line's price, discount and amount as entered. */
export function foreignLine(rate: string, l: { quantity: number; unitPrice: number; discountAmount: number; fxUnitPrice: number | null; fxDiscount: number | null }) {
  const unitPrice = l.fxUnitPrice ?? Math.round((l.unitPrice / Number(rate)) * 10_000) / 10_000;
  const discount = l.fxDiscount ?? round(l.discountAmount / Number(rate));
  return { unitPrice, discount, amount: round(l.quantity * unitPrice - discount) };
}

/** All lines before the document's own discount. */
export const foreignSubtotal = (fx: DocumentFx) => round(fx.total - fx.tax - fx.charges + fx.discount);

export const foreignMoney = (currency: string, v: number) => `${currency} ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
