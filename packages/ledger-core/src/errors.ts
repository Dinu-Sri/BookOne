/** Typed errors of the posting service. The database error stays in `cause`, so the web can show its plain guard message. */
export class LedgerError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
  }
}
export class ValidationError extends LedgerError {}
export class UnbalancedError extends LedgerError {}
export class PeriodLockedError extends LedgerError {}
export class IdempotencyConflictError extends LedgerError {}
export class OperationKeyRequiredError extends LedgerError {}
export class GuardError extends LedgerError {}

/** Drizzle wraps the database error; the COREGUARD text may be one or two causes down. */
export function toLedgerError(error: unknown): unknown {
  if (error instanceof LedgerError) return error;
  for (let e = error, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth += 1) {
    const message = e instanceof Error ? e.message : '';
    const constraint = (e as { constraint_name?: string }).constraint_name;
    if (/^COREGUARD: operation key required/.test(message)) return new OperationKeyRequiredError(message, { cause: error });
    if (/^COREGUARD: operation key .* reused/.test(message)) return new IdempotencyConflictError(message, { cause: error });
    if (/^COREGUARD G05:/.test(message)) return new PeriodLockedError(message, { cause: error });
    if (/^COREGUARD G\d\d:/.test(message)) return new GuardError(message, { cause: error });
    if (constraint === 'cg_post_once_live') return new GuardError('This document is already posted.', { cause: error });
    if (constraint === 'cg_allocation_once') return new GuardError('This payment is already matched to this document.', { cause: error });
    if (constraint === 'cg_movement_once') return new GuardError('This document line has already moved stock.', { cause: error });
  }
  return error;
}
