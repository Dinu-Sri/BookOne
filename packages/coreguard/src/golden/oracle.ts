/**
 * An independent double-entry model in integer cents (guide Step 10). It says what the books must show after a list of commands,
 * or that a command must be refused. It never imports BookOne code (CI-8).
 */

/** Amounts in cents; quantities are whole pieces. Parties, products and documents are numbers in the order they were made. */
export type Command =
  | { kind: 'buy'; supplier: number; product: number; qty: number; price: number; vat: boolean; cash: boolean }
  | { kind: 'sell'; customer: number; product: number; qty: number; price: number; discount: number; cash: boolean }
  | { kind: 'receive'; invoice: number; amount: number; payer: number | null }
  | { kind: 'pay'; bill: number; amount: number }
  | { kind: 'writeOff'; product: number; qty: number }
  | { kind: 'spend'; amount: number }
  | { kind: 'transfer'; amount: number };

export interface Books {
  /** Debit-positive balance per account code. Accounts at zero are left out. */
  ledger: Record<string, number>;
  receivable: number[];
  payable: number[];
  stock: { qty: number; value: number }[];
}

interface Document {
  party: number;
  open: number;
}

export const VAT_PERCENT = 18;
/** Half a cent goes up. */
export const vatOf = (net: number) => Math.floor((net * VAT_PERCENT + 50) / 100);

export class Oracle {
  readonly invoices: Document[] = [];
  readonly bills: Document[] = [];
  private readonly accounts = new Map<string, number>();
  private readonly lots: { qty: number; cost: number }[][];

  constructor(private readonly size: { customers: number; suppliers: number; products: number }) {
    this.lots = Array.from({ length: size.products }, () => []);
  }

  private post(...lines: [account: string, debit: number][]) {
    if (lines.reduce((s, [, v]) => s + v, 0) !== 0) throw new Error('The model itself does not balance.');
    for (const [code, v] of lines) this.accounts.set(code, (this.accounts.get(code) ?? 0) + v);
  }

  onHand(product: number): number {
    return this.lots[product]!.reduce((s, l) => s + l.qty, 0);
  }

  /** First in, first out. The caller has checked the quantity. */
  private take(product: number, qty: number): number {
    const lots = this.lots[product]!;
    let left = qty;
    let cost = 0;
    while (left > 0) {
      const lot = lots[0]!;
      const n = Math.min(lot.qty, left);
      cost += n * lot.cost;
      lot.qty -= n;
      left -= n;
      if (lot.qty === 0) lots.shift();
    }
    return cost;
  }

  /** True when the books change; false when BookOne must refuse it and change nothing. */
  apply(c: Command): boolean {
    switch (c.kind) {
      case 'buy': {
        const net = c.qty * c.price;
        const vat = c.vat ? vatOf(net) : 0;
        this.lots[c.product]!.push({ qty: c.qty, cost: c.price });
        this.post(['5100', net], ['2300', vat], [c.cash ? '1000' : '2100', -net - vat]);
        if (!c.cash) this.bills.push({ party: c.supplier, open: net + vat });
        return true;
      }
      case 'sell': {
        const net = c.qty * c.price - c.discount;
        if (c.qty > this.onHand(c.product)) return false;
        const vat = vatOf(net);
        const cost = this.take(c.product, c.qty);
        this.post([c.cash ? '1000' : '1300', net + vat], ['4000', -net], ['2200', -vat], ['5000', cost], ['5100', -cost]);
        if (!c.cash) this.invoices.push({ party: c.customer, open: net + vat });
        return true;
      }
      case 'receive': {
        const invoice = this.invoices[c.invoice];
        if (!invoice || c.amount > invoice.open) return false;
        // Whoever pays, only the customer of the invoice owes less.
        invoice.open -= c.amount;
        this.post(['1100', c.amount], ['1300', -c.amount]);
        return true;
      }
      case 'pay': {
        const bill = this.bills[c.bill];
        if (!bill || c.amount > bill.open) return false;
        bill.open -= c.amount;
        this.post(['2100', c.amount], ['1100', -c.amount]);
        return true;
      }
      case 'writeOff': {
        if (c.qty > this.onHand(c.product)) return false;
        const cost = this.take(c.product, c.qty);
        this.post(['6800', cost], ['5100', -cost]);
        return true;
      }
      case 'spend':
        this.post(['6100', c.amount], ['1100', -c.amount]);
        return true;
      case 'transfer':
        this.post(['1100', c.amount], ['1000', -c.amount]);
        return true;
    }
  }

  books(): Books {
    const per = (docs: Document[], n: number) => Array.from({ length: n }, (_, p) => docs.filter((d) => d.party === p).reduce((s, d) => s + d.open, 0));
    return {
      ledger: Object.fromEntries([...this.accounts].filter(([, v]) => v !== 0).sort()),
      receivable: per(this.invoices, this.size.customers),
      payable: per(this.bills, this.size.suppliers),
      stock: this.lots.map((lots) => ({ qty: lots.reduce((s, l) => s + l.qty, 0), value: lots.reduce((s, l) => s + l.qty * l.cost, 0) })),
    };
  }
}
