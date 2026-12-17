/** Shared planting for the website order detectors (CG-C01, CG-C02; migration 089). */
import { randomUUID } from 'node:crypto';
import { must, postingSql, type Company } from '../clean-company';
import type { Harness } from '../pg-harness';

export type Brands = Company & { brandA: string; brandB: string; locA: string; locB: string };

/** Brands A and B with one location each. */
export async function brands(h: Harness, c: Company): Promise<Brands> {
  const k = { brandA: randomUUID(), brandB: randomUUID(), locA: randomUUID(), locB: randomUUID() };
  await must(
    h,
    'admin',
    `INSERT INTO brands(id,tenant_id,name) VALUES ('${k.brandA}','${c.tenant}','Brand A'),('${k.brandB}','${c.tenant}','Brand B');
     INSERT INTO locations(id,tenant_id,name,brand_id) VALUES ('${k.locA}','${c.tenant}','Shop A','${k.brandA}'),('${k.locB}','${c.tenant}','Shop B','${k.brandB}');`,
  );
  return { ...c, ...k };
}

export type SiteOrderOptions = {
  /** Channel kind (default bookone_site). */
  kind?: string;
  /** Channel brand: 'A' (default), 'none'. */
  channelBrand?: 'A' | 'none';
  /** Invoice brand: 'A' (default), 'B', 'none'. */
  docBrand?: 'A' | 'B' | 'none';
  /** Invoice location: 'A' (default), 'B', 'none'. */
  docLocation?: 'A' | 'B' | 'none';
  /** Invoice line price and line total (default 1000.00 and 2000.00). */
  docUnitPrice?: string;
  docLineTotal?: string;
  /** Invoice total (default 2710.00). */
  docTotal?: string;
  /** No quote stored on the order. */
  noQuote?: boolean;
  /** Quote total (default 2710.00). */
  quoteTotal?: string;
  /** The quote names a price list without the product. */
  otherPriceList?: boolean;
  /**
   * VAT on the delivery fee (v2.70.0): the quote charges 18 % on goods and fee (VAT 423.00, total 2,773.00) and the invoice
   * carries the fee as a delivery line without a product. `deliveryAs: 'freight'` plants the mistake of posting it as freight
   * with VAT on the goods only.
   */
  vatOnDelivery?: boolean;
  deliveryAs?: 'line' | 'freight';
  /** An extra free-text line of this amount on the invoice (a delivery fee charged twice). */
  extraLine?: string;
};

/**
 * A posted website order: 2 × 1,000.00 from the channel's price list, no discount, VAT 18 % = 360.00, delivery 350.00,
 * total 2,710.00. The invoice carries the channel's brand and location.
 */
export async function siteOrder(h: Harness, c: Brands, o: SiteOrderOptions = {}): Promise<{ order: string; doc: string }> {
  const conn = randomUUID();
  const list = randomUUID();
  const other = randomUUID();
  const doc = randomUUID();
  const order = randomUUID();
  const brandOf = (x: 'A' | 'B' | 'none' | undefined) => (x === 'none' ? 'NULL' : x === 'B' ? `'${c.brandB}'` : `'${c.brandA}'`);
  const locOf = (x: 'A' | 'B' | 'none' | undefined) => (x === 'none' ? 'NULL' : x === 'B' ? `'${c.locB}'` : `'${c.locA}'`);
  const onDelivery = Boolean(o.vatOnDelivery);
  const asLine = onDelivery && o.deliveryAs !== 'freight';
  // What the invoice carries: the fee as a line (VAT on it) or as freight (VAT on the goods only).
  const docVat = asLine ? '423.00' : '360.00';
  const extra = Number(o.extraLine ?? 0);
  const total = o.docTotal ?? (asLine ? 2773 + extra : 2710 + extra).toFixed(2);
  const p = postingSql(c, '2026-03-10', [['1300', 'debit', total], ['4000', 'credit', (Number(total) - Number(docVat)).toFixed(2)], ['2200', 'credit', docVat]]);
  const quote = {
    version: 1,
    currency: 'LKR',
    priceListId: o.otherPriceList ? other : list,
    lines: [{ productId: c.product, sku: 'P-1', quantity: '2', unitPrice: '1000.00', discount: '0.00', lineTotal: '2000.00', source: 'price_list' }],
    subtotal: '2000.00',
    discount: '0.00',
    deliveryFee: '350.00',
    vatRatePercent: '18',
    vat: onDelivery ? '423.00' : '360.00',
    total: o.quoteTotal ?? (onDelivery ? '2773.00' : '2710.00'),
    ...(o.vatOnDelivery === undefined ? {} : { vatOnDelivery: onDelivery }),
  };
  const freeLines = [
    ...(asLine ? [['Delivery: Courier', '350.00']] : []),
    ...(extra ? [['Delivery: Courier', extra.toFixed(2)]] : []),
  ]
    .map(([d, a]) => `,('${c.tenant}','${doc}',NULL,'${d}',1,${a},0,${a})`)
    .join('');
  await must(
    h,
    'app',
    `BEGIN; SET LOCAL app.current_tenant_id = '${c.tenant}';
     INSERT INTO commerce_connections(id,tenant_id,name,kind,location_id,brand_id) VALUES
       ('${conn}','${c.tenant}','Brand A shop','${o.kind ?? 'bookone_site'}','${c.locA}',${o.channelBrand === 'none' ? 'NULL' : `'${c.brandA}'`});
     INSERT INTO price_lists(id,tenant_id,name) VALUES ('${list}','${c.tenant}','Web'),('${other}','${c.tenant}','Wholesale');
     INSERT INTO price_list_items(tenant_id,price_list_id,product_id,price) VALUES ('${c.tenant}','${list}','${c.product}','1000.00');
     ${p.sql}
     INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,tax_total,freight_amount,total,balance_due,brand_id,location_id)
       VALUES ('${doc}','${c.tenant}','${c.customer}','${p.posting.tx}','sales_invoice','INV-W1','open',now(),${asLine ? 2350 : 2000},${docVat},${asLine ? 0 : 350},${total},${total},${brandOf(o.docBrand)},${locOf(o.docLocation)});
     INSERT INTO business_document_lines(tenant_id,document_id,product_id,description,quantity,unit_price,discount_amount,line_total)
       VALUES ('${c.tenant}','${doc}','${c.product}','Product',2,${o.docUnitPrice ?? '1000.00'},0,${o.docLineTotal ?? '2000.00'})${freeLines};
     INSERT INTO commerce_orders(id,tenant_id,connection_id,external_id,status,total,document_id,document_number,quote_json)
       VALUES ('${order}','${c.tenant}','${conn}','SHOP-261214-0001','posted','${onDelivery ? '2773.00' : '2710.00'}','${doc}','INV-W1',${o.noQuote ? 'NULL' : `'${JSON.stringify(quote)}'::jsonb`});
     COMMIT;`,
  );
  return { order, doc };
}
