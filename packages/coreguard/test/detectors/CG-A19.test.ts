import { must } from '../clean-company';
import { detector } from '../detector';
import { paidSale, payout, payoutChannel } from './settlement-plant';

const channels = new Map<string, string>();
const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

detector('CG-A19', [
  {
    name: 'accepts a sale of today, and an old one that a payout settled',
    plant: async (h, base) => {
      const c = await payoutChannel(h, base);
      const sale = await paidSale(h, c, '1000.00');
      await payout(h, c, { source: sale.tx, charge: '1000.00', fee: '30.00', net: '970.00' });
      await paidSale(h, c, '50.00', today);
    },
    expect: () => [],
  },
  {
    name: 'finds sales no payout settled in the days of the channel, once for the channel',
    plant: async (h, base) => {
      const c = await payoutChannel(h, base);
      channels.set(c.tenant, c.channel);
      await paidSale(h, c, '1000.00');
      await paidSale(h, c, '250.00', '2026-03-09');
    },
    expect: (c) => [{ subject: { channelId: channels.get(c.tenant)! }, difference: '125000', severity: 'warning', message: /2 orders, the oldest from 2026-03-04/ }],
  },
  {
    name: 'leaves alone what is older than the first day of the channel, and a channel that is switched off',
    plant: async (h, base) => {
      const c = await payoutChannel(h, base);
      await paidSale(h, c, '1000.00');
      await must(h, 'admin', `UPDATE settlement_channels SET starts_on = '2026-03-05' WHERE id = '${c.channel}'`);
    },
    expect: () => [],
  },
]);
