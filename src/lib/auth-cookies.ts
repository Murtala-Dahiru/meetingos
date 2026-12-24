/**
 * "Keep me signed in", switched off: the session cookies carry no end date, so
 * they go when the browser closes. The choice is kept in a cookie of the same
 * kind, because tokens are renewed later by requests that don't know it.
 */
export const SESSION_ONLY_COOKIE = "mo_session_only";

export function authCookie<T extends { maxAge?: number; expires?: Date | number | boolean }>(options: T, sessionOnly: boolean): T {
  // maxAge 0 deletes a cookie and has to stay.
  if (!sessionOnly || options.maxAge === 0) return options;
  const { maxAge: _maxAge, expires: _expires, ...rest } = options;
  return rest as T;
}
