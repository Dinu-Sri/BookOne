import { must, postingSql, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** CG-S06: accounts used in an SLFRS 18 year whose category no person confirmed (migration 119). */
const settings = (h: Harness, c: Company, standard: string, early = 'NULL', finance = false) =>
  must(h, 'admin', `INSERT INTO statement_settings(tenant_id,standard,early_from,finance_business) VALUES ('${c.tenant}','${standard}',${early},${finance});`);
const sale = (h: Harness, c: Company, date: string) =>
  must(h, 'app', `BEGIN; ${postingSql(c, date, [['1100', 'debit', '250.00'], ['4000', 'credit', '250.00']]).sql} COMMIT;`);
const found = (c: Company) => [{ subject: { accountId: c.accounts['4000'], account: '4000' }, difference: null, message: /LKR 250\.00 in a year reported under SLFRS 18/ }];

detector('CG-S06', [
  { name: 'is quiet for SLFRS for SMEs', plant: async (h, c) => { await settings(h, c, 'slfrs_sme'); await sale(h, c, '2027-04-20'); }, expect: () => [] },
  { name: 'is quiet before the first SLFRS 18 year', plant: async (h, c) => { await settings(h, c, 'slfrs'); await sale(h, c, '2027-03-31'); }, expect: () => [] },
  { name: 'is quiet for a lending business, which has other rules', plant: async (h, c) => { await settings(h, c, 'slfrs', 'NULL', true); await sale(h, c, '2027-04-20'); }, expect: () => [] },
  {
    name: 'is quiet once the category is confirmed',
    plant: async (h, c) => { await settings(h, c, 'slfrs'); await must(h, 'admin', `UPDATE accounts SET statement_category = 'operating' WHERE id = '${c.accounts['4000']}';`); await sale(h, c, '2027-04-20'); },
    expect: () => [],
  },
  { name: 'finds an account used in the first year', plant: async (h, c) => { await settings(h, c, 'slfrs'); await sale(h, c, '2027-04-01'); }, expect: found },
  {
    name: 'follows the company\'s own year, here the calendar year',
    plant: async (h, c) => {
      await settings(h, c, 'slfrs');
      await must(h, 'admin', `INSERT INTO financial_years(tenant_id,label,start_date,end_date) VALUES ('${c.tenant}','2027','2027-01-01','2027-12-31');`);
      await sale(h, c, '2027-01-05');
    },
    expect: found,
  },
  { name: 'finds it from the day a company chose to begin early', plant: async (h, c) => { await settings(h, c, 'slfrs', "'2026-04-01'"); await sale(h, c, '2026-04-20'); }, expect: found },
]);
