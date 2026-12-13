import { detector } from '../detector';
import { commonBill, trueUp, vatAccounts } from './input-vat-plant';

/** CG-T05: a year-end input VAT adjustment agrees with the year's apportionment rows and posts input VAT against its account (migration 083). */
detector('CG-T05', [
  {
    name: 'accepts an adjustment that agrees with the year',
    plant: async (h, c) => {
      const k = await vatAccounts(h, c);
      await commonBill(h, k);
      await trueUp(h, k);
    },
    expect: () => [],
  },
  {
    name: 'finds an adjustment that used a different amount claimed',
    plant: async (h, c) => {
      const k = await vatAccounts(h, c);
      await commonBill(h, k);
      await trueUp(h, k, { claimed: '5.00' });
    },
    expect: () => [{ subject: { year: '2026-12-31' }, difference: null }],
  },
  {
    name: 'finds an adjustment whose entry moves input VAT by another amount',
    plant: async (h, c) => {
      const k = await vatAccounts(h, c);
      await commonBill(h, k);
      await trueUp(h, k, { entryVat: '2.00' });
    },
    expect: () => [{ subject: { year: '2026-12-31' }, difference: null }],
  },
]);
