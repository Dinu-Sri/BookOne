import { randomUUID } from 'node:crypto';
import { must, postingSql, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';
import { commonBill, vatAccounts } from './input-vat-plant';
import { paidSale, payout, payoutChannel } from './settlement-plant';

async function bill(h: Harness, c: Company, tax: number) {
  const vat = randomUUID();
  await must(h, 'admin', `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role) VALUES ('${vat}','${c.tenant}','2300','Input VAT','liability','credit','vat_input')`);
  const p = postingSql({ ...c, accounts: { ...c.accounts, 2300: vat } }, '2026-03-05', [['5000', 'debit', '100'], ['2300', 'debit', '18'], ['2100', 'credit', '118']]);
  await must(h, 'app', `BEGIN; ${p.sql}
    INSERT INTO business_documents(tenant_id,party_id,transaction_id,document_type,status,posted_at,tax_total,total) VALUES
      ('${c.tenant}','${c.supplier}','${p.posting.tx}','vendor_bill','open',now(),${tax},118); COMMIT;`);
}

detector('CG-T02', [
  { name: 'accepts a bill whose tax is in the ledger', plant: (h, c) => bill(h, c, 18), expect: () => [] },
  { name: 'revision 2: accepts a shared-cost bill that claims only its share', plant: async (h, c) => void (await commonBill(h, await vatAccounts(h, c))), expect: () => [] },
  { name: 'revision 2: finds a shared-cost bill that claims all its VAT', plant: async (h, c) => void (await commonBill(h, await vatAccounts(h, c), { claimInEntry: '18.00' })), expect: () => [{ subject: { month: '2026-03' }, difference: '1080' }] },
  { name: 'finds a bill tax that is not in the ledger', plant: (h, c) => bill(h, c, 20), expect: () => [{ subject: { month: '2026-03' }, difference: '-200' }] },
  {
    name: "revision 3: accepts the VAT on a gateway's fee, which the payout names",
    plant: async (h, base) => {
      const c = await payoutChannel(h, base);
      const sale = await paidSale(h, c, '1000.00');
      await payout(h, c, { source: sale.tx, charge: '1000.00', fee: '30.00', vat: '5.40', net: '964.60' });
    },
    expect: () => [],
  },
  {
    name: 'revision 3: finds a payout whose entry claims other VAT',
    plant: async (h, base) => {
      const c = await payoutChannel(h, base);
      const sale = await paidSale(h, c, '1000.00');
      await payout(h, c, { source: sale.tx, charge: '1000.00', fee: '30.00', vat: '5.40', net: '964.60' }, { fee: '27.00', vat: '8.40' });
    },
    expect: () => [{ subject: { month: '2026-03' }, difference: '300' }],
  },
]);
