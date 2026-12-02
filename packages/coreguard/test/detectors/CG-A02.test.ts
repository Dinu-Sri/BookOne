import { must } from '../clean-company';
import { detector } from '../detector';

detector('CG-A02', [
  {
    name: 'finds a bill balance that the AP control account does not have',
    plant: (h, c) => must(h, 'app', `UPDATE business_documents SET paid_amount = 50, balance_due = 450 WHERE id = '${c.docs.bill}'`),
    expect: () => [{ subject: { control: 'ap', kind: 'control_vs_documents' }, difference: '5000' }],
  },
]);
