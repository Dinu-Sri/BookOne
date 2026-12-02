import { corrupt, postingSql, type Company, type Posting } from '../clean-company';
import { detector } from '../detector';

let planted: Posting;
const plant = (lines: Array<[string, string, string]>) => async (h: Parameters<typeof corrupt>[0], c: Company) => {
  const p = postingSql(c, '2026-03-01', lines);
  planted = p.posting;
  await corrupt(h, p.sql);
};
const subject = () => ({ journalEntryId: planted.entry, entryDate: '2026-03-01' });

detector('CG-L01', [
  {
    name: "finds a balanced pair plus an invalid 'DEBIT' line",
    plant: plant([['1100', 'debit', '100'], ['4000', 'credit', '100'], ['1100', 'DEBIT', '5000']]),
    expect: () => [{ subject: subject(), difference: '0', message: /1 invalid side\(s\), 0 invalid amount/ }],
  },
  {
    name: 'finds a NaN amount',
    plant: plant([['1100', 'debit', "'NaN'"], ['4000', 'credit', "'NaN'"]]),
    expect: () => [{ subject: subject(), difference: null, message: /2 invalid amount/ }],
  },
  {
    name: 'finds an entry out by one cent',
    plant: plant([['1100', 'debit', '100'], ['4000', 'credit', '99.99']]),
    expect: () => [{ subject: subject(), difference: '1' }],
  },
]);
