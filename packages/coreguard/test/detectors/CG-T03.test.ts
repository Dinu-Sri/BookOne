import { randomUUID } from 'node:crypto';
import { corrupt, postingSql, type Company } from '../clean-company';
import { detector } from '../detector';

/** CG-T03: the withholding tax register agrees with the books (docs/WITHHOLDING_TAX_DESIGN.md). Rows planted as maintenance (past G16). */
const WHT = randomUUID();

const withWht = (c: Company) => ({ ...c, accounts: { ...c.accounts, '2180': WHT } });

const accountSql = (c: Company) =>
  `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${WHT}','${c.tenant}','2180','Withholding tax payable','liability','credit')
   ON CONFLICT (id) DO NOTHING;`;

/** A supplier payment: Dr AP gross / Cr bank paid / Cr 2180 kept. */
const payment = (c: Company, gross: number, paid: number, kept: number, date = '2026-02-20') =>
  postingSql(withWht(c), date, [
    ['2100', 'debit', String(gross)],
    ['1100', 'credit', String(paid)],
    ...(kept ? ([['2180', 'credit', String(kept)]] as const) : []),
  ] as never);

const deductionSql = (
  c: Company,
  q: { id?: string; tx: string; gross: number; amount: number; remittance?: string; date?: string },
) => {
  const id = q.id ?? randomUUID();
  const date = q.date ?? '2026-02-20';
  return `SELECT set_config('app.current_tenant_id','${c.tenant}',true);
    INSERT INTO withholding_deductions(id,tenant_id,payment_transaction_id,party_id,document_id,account_id,deducted_on,month,gross_amount,rate_bp,amount,
      certificate_number,remittance_transaction_id,remitted_on)
    VALUES ('${id}','${c.tenant}','${q.tx}','${c.supplier}','${c.docs.bill}','${WHT}','${date}','${date.slice(0, 7)}',${q.gross},500,${q.amount},
      'WHT-${id.slice(0, 8)}',${q.remittance ? `'${q.remittance}'` : 'NULL'},${q.remittance ? "'2026-03-15'" : 'NULL'});`;
};

const ids: Record<string, string> = { a: randomUUID(), b: randomUUID(), c: randomUUID() };

detector('CG-T03', [
  {
    name: 'finds tax kept that the payment entry does not credit; accepts a right one',
    plant: async (h, c) => {
      const good = payment(c, 500, 475, 25);
      const short = payment(c, 500, 480, 20);
      await corrupt(
        h,
        `${accountSql(c)} ${good.sql} ${short.sql}
         ${deductionSql(c, { tx: good.posting.tx, gross: 500, amount: 25 })}
         ${deductionSql(c, { id: ids.a, tx: short.posting.tx, gross: 500, amount: 25 })}`,
      );
    },
    expect: () => [{ subject: { rule: 'deduction_not_posted', id: ids.a }, difference: '500', severity: 'high' }],
  },
  {
    name: 'finds a payment entry that does not settle the full bill amount',
    plant: async (h, c) => {
      const p = payment(c, 500, 475, 25);
      await corrupt(h, `${accountSql(c)} ${p.sql} ${deductionSql(c, { id: ids.b, tx: p.posting.tx, gross: 600, amount: 25 })}`);
    },
    expect: () => [{ subject: { rule: 'payment_does_not_add_up', id: ids.b }, difference: '10000', severity: 'high' }],
  },
  {
    name: 'finds a payment to the IRD that does not match the tax it paid',
    plant: async (h, c) => {
      const p = payment(c, 500, 475, 25);
      const ird = postingSql(withWht(c), '2026-03-15', [['2180', 'debit', '20'], ['1100', 'credit', '20']] as never);
      await corrupt(h, `${accountSql(c)} ${p.sql} ${ird.sql} ${deductionSql(c, { tx: p.posting.tx, gross: 500, amount: 25, remittance: ird.posting.tx })}`);
      ids.c = ird.posting.tx;
    },
    expect: () => [{ subject: { rule: 'remittance_does_not_match', id: ids.c }, difference: '500', severity: 'high' }],
  },
  {
    name: 'finds a supplier payment that credits withholding tax without a deduction',
    plant: async (h, c) => {
      const kept = payment(c, 500, 475, 25);
      const orphan = payment(c, 400, 380, 20, '2026-02-21');
      await corrupt(h, `${accountSql(c)} ${kept.sql} ${orphan.sql} ${deductionSql(c, { tx: kept.posting.tx, gross: 500, amount: 25 })}`);
      ids.orphan = orphan.posting.tx;
    },
    expect: () => [{ subject: { rule: 'tax_without_deduction', id: ids.orphan }, difference: null, severity: 'high' }],
  },
  {
    name: 'a reversed payment no longer counts',
    plant: async (h, c) => {
      const p = payment(c, 500, 480, 20);
      const back = postingSql(withWht(c), '2026-02-22', [['1100', 'debit', '480'], ['2180', 'debit', '20'], ['2100', 'credit', '500']] as never, {
        reverses: p.posting.tx,
      });
      await corrupt(
        h,
        `${accountSql(c)} ${p.sql} ${back.sql}
         UPDATE transactions SET reversed_by_transaction_id = '${back.posting.tx}' WHERE id = '${p.posting.tx}';
         ${deductionSql(c, { tx: p.posting.tx, gross: 500, amount: 25 })}`,
      );
    },
    expect: () => [],
  },
]);
