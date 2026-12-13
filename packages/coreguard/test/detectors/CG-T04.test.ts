import { corrupt } from '../clean-company';
import { detector } from '../detector';
import { commonBill, vatAccounts } from './input-vat-plant';

/** CG-T04: an apportioned purchase claims on input VAT exactly what its apportionment row says (migration 083). */
let doc = '';

detector('CG-T04', [
  { name: 'accepts a shared-cost bill that claims the share its row records', plant: async (h, c) => void (await commonBill(h, await vatAccounts(h, c))), expect: () => [] },
  {
    name: 'finds a shared-cost bill with no apportionment row',
    plant: async (h, c) => {
      doc = (await commonBill(h, await vatAccounts(h, c), { row: false })).doc;
    },
    expect: () => [{ subject: { document: doc }, difference: null }],
  },
  {
    name: 'finds an entry that claims all the VAT while the row claims 40 %',
    plant: async (h, c) => {
      doc = (await commonBill(h, await vatAccounts(h, c), { claimInEntry: '18.00' })).doc;
    },
    expect: () => [{ subject: { document: doc }, difference: '1080' }],
  },
  {
    name: 'finds a row whose document was made taxable after posting',
    plant: async (h, c) => {
      doc = (await commonBill(h, await vatAccounts(h, c))).doc;
      await corrupt(h, `UPDATE business_documents SET input_vat_use = 'taxable' WHERE id = '${doc}';`);
    },
    expect: () => [{ subject: { document: doc }, difference: null }],
  },
]);
