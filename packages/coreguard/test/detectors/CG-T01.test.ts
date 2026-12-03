import { corrupt, must, postingSql } from '../clean-company';
import { detector } from '../detector';

detector('CG-T01', [
  {
    name: 'finds VAT in the ledger that the documents do not have',
    plant: (h, c) => must(h, 'app', `BEGIN; ${postingSql(c, '2026-02-20', [['1300', 'debit', '18'], ['2200', 'credit', '18']]).sql} COMMIT;`),
    expect: () => [{ subject: { month: '2026-02' }, difference: '1800' }],
  },
  {
    name: 'finds a document tax that is not in the ledger',
    plant: (h, c) => corrupt(h, `UPDATE business_documents SET tax_total = 190 WHERE id = '${c.docs.invoice}';`),
    expect: () => [{ subject: { month: '2026-02' }, difference: '-1000' }],
  },
  {
    name: 'a payment to the tax authority is not a difference',
    plant: (h, c) => must(h, 'app', `BEGIN; ${postingSql(c, '2026-03-20', [['2200', 'debit', '180'], ['1100', 'credit', '180']]).sql} COMMIT;`),
    expect: () => [],
  },
]);
