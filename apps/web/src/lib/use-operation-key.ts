'use client';

import { useCallback, useState } from 'react';

const newKey = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14).padEnd(12, '0')}`;

/**
 * One key per financial form (CoreGuard Step 7). It is made when the form opens and stays the same on a retry, so a
 * second click posts nothing. Call `renew` after the operation succeeded and the form stays open for the next one.
 */
export function useOperationKey(): [key: string, renew: () => void] {
  const [key, setKey] = useState(newKey);
  return [key, useCallback(() => setKey(newKey()), [])];
}
