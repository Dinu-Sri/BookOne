import { must, postingSql } from '../clean-company';
import { detector } from '../detector';

detector('CG-A01', [
  {
    name: 'finds an invoice balance that the AR control account does not have',
    plant: (h, c) => must(h, 'app', `UPDATE business_documents SET paid_amount = 500, balance_due = 680 WHERE id = '${c.docs.invoice}'`),
    expect: () => [{ subject: { control: 'ar', kind: 'control_vs_documents' }, difference: '10000', severity: 'critical' }],
  },
  {
    name: 'reports Simple Entry AR without a document separately as a warning',
    plant: (h, c) => must(h, 'app', `BEGIN; ${postingSql(c, '2026-03-01', [['1300', 'debit', '25'], ['4000', 'credit', '25']]).sql} COMMIT;`),
    expect: () => [
      { subject: { control: 'ar', kind: 'control_vs_documents' }, difference: '2500', severity: 'critical' },
      { subject: { control: 'ar', kind: 'ar_without_document' }, difference: '2500', severity: 'warning' },
    ],
  },
  {
    name: 'does not report an invoice that was reversed and voided',
    plant: async (h, c) => {
      const inv = postingSql(c, '2026-03-01', [['1300', 'debit', '70'], ['4000', 'credit', '70']]);
      const rev = postingSql(c, '2026-03-02', [['4000', 'debit', '70'], ['1300', 'credit', '70']], { reverses: inv.posting.tx });
      await must(
        h,
        'app',
        `BEGIN; ${inv.sql} ${rev.sql}
         INSERT INTO business_documents(tenant_id,transaction_id,document_type,document_number,status,posted_at,voided_at,subtotal,total,balance_due)
           VALUES ('${c.tenant}','${inv.posting.tx}','sales_invoice','INV-2','void',now(),now(),70,70,70); COMMIT;`,
      );
    },
    expect: () => [],
  },
]);
