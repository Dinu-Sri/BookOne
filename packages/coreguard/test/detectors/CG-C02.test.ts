import { detector } from '../detector';
import { brands, siteOrder } from './commerce-plant';

/** CG-C02: an invoice from a channel with a brand carries that brand, at a location of that brand (migration 089; design 10). */
const at = (problem: string) => ({ subject: { document: 'INV-W1', problem }, difference: null });

detector('CG-C02', [
  {
    name: "accepts an invoice with the channel's brand and location",
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c));
    },
    expect: () => [],
  },
  {
    name: 'finds an invoice without the brand',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { docBrand: 'none' });
    },
    expect: () => [at('brand')],
  },
  {
    name: 'finds an invoice with another brand',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { docBrand: 'B' });
    },
    expect: () => [at('brand')],
  },
  {
    name: "finds an invoice at another brand's location",
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { docLocation: 'B' });
    },
    expect: () => [at('location')],
  },
  {
    name: 'leaves channels without a brand alone',
    plant: async (h, c) => {
      await siteOrder(h, await brands(h, c), { kind: 'woocommerce', channelBrand: 'none', docBrand: 'none', docLocation: 'none' });
    },
    expect: () => [],
  },
]);
