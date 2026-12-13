import { randomUUID } from 'node:crypto';
import { corrupt, type Company } from '../clean-company';
import { detector } from '../detector';

/**
 * CG-L15: a confirmed reconciliation match must be what the ledger did to the bank. The clean company's receipt is
 * Dr bank 400; its invoice never touches the bank (Dr AR / Cr sales, VAT).
 */
const planted = { reversed: '', offBank: '' };

function reconBook(c: Company) {
  const session = randomUUID();
  const upload = randomUUID();
  let row = 0;
  return {
    setup: `SET LOCAL app.current_tenant_id = '${c.tenant}';
      INSERT INTO bank_reconciliation_sessions(id, tenant_id, bank_account_id, period_from, period_to)
        VALUES ('${session}', '${c.tenant}', '${c.accounts['1100']}', '2026-02-01', '2026-02-28');
      INSERT INTO bank_statement_imports(id, tenant_id, user_id, period, file_name, bank_account_id)
        VALUES ('${upload}', '${c.tenant}', '${c.user}', '2026-02', 'february.csv', '${c.accounts['1100']}');`,
    /** One bank line of `amount` matched to `tx`, in `state`. */
    match(amount: string, tx: string, opts: { state?: string; type?: string } = {}) {
      const caseId = randomUUID();
      const line = randomUUID();
      row += 1;
      return {
        id: caseId,
        sql: `INSERT INTO bank_statement_lines(id, tenant_id, import_id, row_number, transaction_date, description, amount)
            VALUES ('${line}', '${c.tenant}', '${upload}', ${row}, '2026-02-10', 'Bank line ${row}', ${amount});
          INSERT INTO bank_reconciliation_cases(id, tenant_id, session_id, case_type, state, confirmed_by, confirmed_at)
            VALUES ('${caseId}', '${c.tenant}', '${session}', '${opts.type ?? 'match_1_1'}', '${opts.state ?? 'confirmed'}',
                    '${c.user}', '2026-02-11 10:00:00+05:30');
          INSERT INTO bank_reconciliation_case_bank_lines(tenant_id, case_id, bank_line_id, allocated_amount)
            VALUES ('${c.tenant}', '${caseId}', '${line}', ${amount});
          INSERT INTO bank_reconciliation_case_book_transactions(tenant_id, case_id, transaction_id)
            VALUES ('${c.tenant}', '${caseId}', '${tx}');`,
      };
    },
  };
}

detector('CG-L15', [
  {
    name: 'finds a match whose sign the ledger reverses, and one to an entry that never moved the bank',
    plant: async (h, c) => {
      const b = reconBook(c);
      const reversed = b.match('-400', c.receipt.tx);
      const offBank = b.match('1180', c.invoice.tx, { type: 'group_match' });
      Object.assign(planted, { reversed: reversed.id, offBank: offBank.id });
      await corrupt(h, `${b.setup} ${reversed.sql} ${offBank.sql}`);
    },
    expect: () => [
      { subject: { caseId: planted.reversed, caseType: 'match_1_1' }, difference: '-80000', severity: 'high' },
      { subject: { caseId: planted.offBank, caseType: 'group_match' }, difference: '118000', severity: 'high' },
    ],
  },
  {
    name: 'accepts a match the ledger agrees with, and leaves unconfirmed suggestions alone',
    plant: async (h, c) => {
      const b = reconBook(c);
      const right = b.match('400', c.receipt.tx);
      const suggested = b.match('-400', c.receipt.tx, { state: 'suggested' });
      await corrupt(h, `${b.setup} ${right.sql} ${suggested.sql}`);
    },
    expect: () => [],
  },
]);
