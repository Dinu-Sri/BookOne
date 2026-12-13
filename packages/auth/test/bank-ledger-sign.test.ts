import { describe, expect, it, vi } from 'vitest';
import { QueryBuilder } from 'drizzle-orm/pg-core';

vi.mock('server-only', () => ({}));

const { transactions } = await import('@bookone/db');
const { bankLedgerNet } = await import('@/lib/bank-ledger-sign');

describe('the bank ledger subquery', () => {
  it('names every column, so a select from transactions alone is not ambiguous (v2.64.1 CI)', () => {
    // A select from one table with no join: Drizzle writes that table's columns without its name.
    const { sql: text, params } = new QueryBuilder()
      .select({ id: transactions.id, ledgerNet: bankLedgerNet('bank-1') })
      .from(transactions)
      .toSQL();
    const sub = text.slice(text.indexOf('(SELECT'), text.indexOf(') from'));
    expect(sub).toContain('= "transactions"."id"');
    expect(sub).not.toMatch(/(^|[^.\w])"(id|voided_at|amount|side|transaction_id|account_id)"/);
    expect(sub).not.toMatch(/(^|[\s(=])(id|voided_at|amount|side|transaction_id|account_id)\b/);
    expect(params).toContain('bank-1');
  });
});
