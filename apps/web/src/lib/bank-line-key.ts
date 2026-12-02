import 'server-only';

import { db, sql, withTenantContext } from '@bookone/db';
import { childKey } from '@bookone/ledger-core';

/**
 * Operation key for the entry created from one bank statement line, so a line becomes one entry even after a lost reply
 * or a double click. Once that entry is reversed, the line gets a new key and can be entered again.
 */
export async function bankLineKey(tenantId: string, bankLineId: string, part: string): Promise<string> {
  return withTenantContext(tenantId, async () => {
    for (let attempt = 0; ; attempt += 1) {
      const key = childKey(bankLineId, `${part}:${attempt}`);
      const reversed = (await db().execute(sql`
        SELECT 1 FROM ledger_operations o JOIN transactions t ON t.tenant_id = o.tenant_id AND t.id = (o.result->>'transactionId')::uuid
         WHERE o.tenant_id = ${tenantId}::uuid AND o.operation_key = ${key}
           AND (t.reversed_by_transaction_id IS NOT NULL OR t.voided_at IS NOT NULL)`)) as unknown as unknown[];
      if (!reversed.length) return key;
    }
  });
}
