/** Did the database refuse a row because of this unique rule? */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  // The query library wraps the database's error, so its code and rule name are on a cause, not in the message.
  let current: unknown = error;
  for (let i = 0; i < 5 && current && typeof current === 'object'; i += 1) {
    const e = current as { code?: unknown; constraint_name?: unknown; constraint?: unknown; cause?: unknown };
    if (e.code === '23505') return (e.constraint_name ?? e.constraint) === constraint;
    current = e.cause;
  }
  return false;
}
