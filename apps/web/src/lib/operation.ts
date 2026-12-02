import 'server-only';

import { runOperation } from '@bookone/ledger-core';

class Refused extends Error {
  constructor(readonly result: { ok?: boolean; success?: boolean }) {
    super('refused');
  }
}

/**
 * A financial server action that happens once per form (CoreGuard Step 7): the same key and input return the first result.
 * A result that says it failed rolls everything back and is not remembered, so the person can correct it and try again.
 */
export async function oncePerForm<T extends { ok?: boolean; success?: boolean }>(
  input: { tenantId: string; operationKey: string; kind: string; request: unknown },
  work: () => Promise<T>,
): Promise<T> {
  try {
    const { result } = await runOperation(input, async () => {
      const value = await work();
      if (value.ok === false || value.success === false) throw new Refused(value);
      return value;
    });
    return result;
  } catch (error) {
    if (error instanceof Refused) return error.result as T;
    throw error;
  }
}
