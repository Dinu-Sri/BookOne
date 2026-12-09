'use client';

import { useActionState, type ReactNode } from 'react';
import { saveStockDocForm } from '@/app/actions/inventory';

/**
 * Form for stock adjustments and transfers. A refusal (for example a location being counted, CoreGuard G14) is shown
 * on the form instead of an application error page; nothing is saved and the entries stay as typed.
 */
export function StockDocForm({ children }: { children: ReactNode }) {
  const [state, formAction] = useActionState(saveStockDocForm, {});
  return (
    <form action={formAction} className="party-form-body">
      {state.error ? (
        <p className="field-error stock-doc-error" role="alert">
          {state.error}
        </p>
      ) : null}
      {children}
    </form>
  );
}
