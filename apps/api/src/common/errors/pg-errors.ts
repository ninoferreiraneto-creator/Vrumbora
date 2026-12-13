/** True when `e` (or the driver error it wraps) is a unique violation of `constraint`. */
export function isUniqueViolation(e: unknown, constraint: string): boolean {
  const err = e as { code?: string; constraint_name?: string; cause?: { code?: string; constraint_name?: string } };
  const c = err?.cause ?? err;
  return c?.code === '23505' && c.constraint_name === constraint;
}

/** True when `e` (or the driver error it wraps) is a CHECK violation of `constraint`. */
export function isCheckViolation(e: unknown, constraint: string): boolean {
  const err = e as { code?: string; constraint_name?: string; cause?: { code?: string; constraint_name?: string } };
  const c = err?.cause ?? err;
  return c?.code === '23514' && c.constraint_name === constraint;
}
