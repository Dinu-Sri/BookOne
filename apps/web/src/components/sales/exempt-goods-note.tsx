import { exemptGoods, exemptOnTaxInvoiceMessage } from '@bookone/accounting';

/** Says why a tax invoice with exempt goods will be refused, while it is being written (gazette 2481/22, rule 4.2). */
export function ExemptGoodsNote({
  invoiceKind,
  lines,
  products,
}: {
  invoiceKind: string;
  lines: readonly { productId?: string | null; description: string }[];
  products: readonly { id: string; taxStatus?: string }[];
}) {
  if (invoiceKind !== 'tax_invoice') return null;
  const message = exemptOnTaxInvoiceMessage(exemptGoods(lines.map((l) => ({ description: l.description, taxStatus: products.find((p) => p.id === l.productId)?.taxStatus }))));
  return message ? (
    <p className="doc-lines-note" role="status" data-testid="exempt-goods-note">
      {message}
    </p>
  ) : null;
}
