import { detector } from '../detector';
import { brands, siteOrder } from './commerce-plant';

/** CG-C01: a posted website order's invoice matches the price quote it was placed at (migration 089; design 5.5, 10). */
const at = (problem: string) => ({ subject: { order: 'SHOP-261214-0001', problem }, difference: null });

detector('CG-C01', [
  {
    name: 'accepts an invoice that matches its quote',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c));
    },
    expect: () => [],
  },
  {
    name: 'finds an invoice line price unlike the quote',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { docUnitPrice: '990.00', docLineTotal: '1980.00' });
    },
    expect: () => [at('lines')],
  },
  {
    name: 'finds an invoice total one cent off the quote',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { docTotal: '2710.01' });
    },
    expect: () => [{ subject: { order: 'SHOP-261214-0001', problem: 'total' }, difference: '1' }],
  },
  {
    name: 'finds a quote from a price list that does not carry the product',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { otherPriceList: true });
    },
    expect: () => [at('price_list')],
  },
  {
    name: 'finds a posted website order with no quote',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { noQuote: true });
    },
    expect: () => [at('no_quote')],
  },
  {
    name: 'finds a quote whose total does not add up',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { quoteTotal: '2711.00', docTotal: '2711.00' });
    },
    expect: () => [at('quote')],
  },
  // Revision 2 (v2.70.0): with VAT on delivery the fee is an invoice line without a product, not freight.
  {
    name: 'accepts a VAT-on-delivery order whose fee is a delivery line',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { vatOnDelivery: true });
    },
    expect: () => [],
  },
  {
    name: 'finds a VAT-on-delivery order invoiced with the fee as freight and VAT on the goods only',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { vatOnDelivery: true, deliveryAs: 'freight' });
    },
    expect: () => [at('vat'), { subject: { order: 'SHOP-261214-0001', problem: 'total' }, difference: '-6300' }],
  },
  {
    name: 'finds a delivery fee charged twice, as freight and as a line',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { extraLine: '350.00' });
    },
    expect: () => [at('delivery'), { subject: { order: 'SHOP-261214-0001', problem: 'total' }, difference: '35000' }],
  },
  {
    name: 'leaves orders of other channels alone',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { kind: 'woocommerce', noQuote: true });
    },
    expect: () => [],
  },
]);
