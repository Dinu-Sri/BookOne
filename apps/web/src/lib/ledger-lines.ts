import { accounts, db, and, eq, isNull } from '@bookone/db';
import { centsToString, toCents, type JournalLineDraft } from '@bookone/accounting';
import type { PostOperationInput } from '@bookone/ledger-core';

export async function resolveAccountByCode(
  tenantId: string,
  code: string,
): Promise<{ id: string; code: string; name: string; isGroup: string | null; isActive: string } | null> {
  const [row] = await db()
    .select({
      id: accounts.id,
      code: accounts.code,
      name: accounts.name,
      isGroup: accounts.isGroup,
      isActive: accounts.isActive,
    })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code), isNull(accounts.voidedAt)))
    .limit(1);
  return row ?? null;
}

/** Account codes to ids, amounts to exact two-decimal text (CoreGuard D3), for postOperation. */
export async function ledgerLines(tenantId: string, drafts: JournalLineDraft[]): Promise<PostOperationInput['lines']> {
  const ids = new Map<string, string>();
  for (const { accountCode } of drafts) {
    if (ids.has(accountCode)) continue;
    const account = await resolveAccountByCode(tenantId, accountCode);
    if (!account) throw new Error(`Account ${accountCode} was not found.`);
    if (account.isGroup === '1') throw new Error(`Cannot post to group account ${accountCode}.`);
    if (account.isActive !== '1') throw new Error(`Account ${accountCode} is archived.`);
    ids.set(accountCode, account.id);
  }
  return drafts.map((line) => ({
    accountId: ids.get(line.accountCode)!,
    side: line.side,
    amount: centsToString(toCents(line.amount)),
    memo: line.memo,
  }));
}
