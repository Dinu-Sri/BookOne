import { corrupt, type Company } from '../clean-company';
import { detector } from '../detector';

const voided = (table: string, id: (c: Company) => string) => ({
  name: `finds a voided row in ${table}`,
  plant: (h: Parameters<typeof corrupt>[0], c: Company) => corrupt(h, `UPDATE ${table} SET voided_at = now() WHERE id = '${id(c)}';`),
  expect: (c: Company) => [{ subject: { table, id: id(c) }, difference: null }],
});

detector('CG-L08', [
  voided('transactions', (c) => c.receipt.tx),
  voided('journal_entries', (c) => c.receipt.entry),
  voided('journal_lines', (c) => c.receipt.lines[0]!),
  voided('settlement_allocations', (c) => c.allocation),
]);
