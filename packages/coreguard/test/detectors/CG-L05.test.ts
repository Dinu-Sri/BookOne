import { must, type Company } from '../clean-company';
import { detector } from '../detector';

const change = (set: string) => (h: Parameters<typeof must>[0], c: Company) =>
  must(h, 'admin', `UPDATE accounts SET ${set} WHERE id = '${c.accounts['3000']}'`);
const found = (c: Company) => [
  { subject: { journalLineId: c.capital.lines[1], journalEntryId: c.capital.entry, accountCode: '3000' }, difference: null },
];

detector('CG-L05', [
  { name: 'finds a line on a group account', plant: change(`is_group = '1'`), expect: found },
  { name: 'finds a line on an inactive account', plant: change(`is_active = '0'`), expect: found },
  { name: 'finds a line on a voided account', plant: change('voided_at = now()'), expect: found },
  { name: "finds a line on an account with the unknown type 'income'", plant: change(`type = 'income'`), expect: found },
]);
