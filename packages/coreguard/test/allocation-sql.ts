/** One allocation row as the application writes it, for the detector tests. */
import type { Company } from './clean-company';

export type AllocationRow = {
  id?: string; payment: string; invoice: string; amount: string | number; key?: string; payer?: string; debtor?: string;
  third?: { reason: string; reference: string }; attachment?: string; reverses?: string;
};

export function allocationSql(c: Company, a: AllocationRow): string {
  const q = (v?: string) => (v ? `'${v}'` : 'NULL');
  return `INSERT INTO settlement_allocations(id,tenant_id,payment_transaction_id,invoice_transaction_id,allocated_amount,operation_key,payer_party_id,debtor_party_id,
      third_party,third_party_reason,third_party_reference,third_party_attachment_id,reverses_allocation_id)
    VALUES (${a.id ? `'${a.id}'` : 'gen_random_uuid()'},'${c.tenant}','${a.payment}','${a.invoice}',${a.amount},'${a.key ?? 'test-allocation-0001'}','${a.payer ?? c.customer}','${a.debtor ?? c.customer}',
      '${a.third ? 1 : 0}',${q(a.third?.reason)},${q(a.third?.reference)},${q(a.attachment)},${q(a.reverses)});`;
}
