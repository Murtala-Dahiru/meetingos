/**
 * Where to go after signing in. Only paths on this site are accepted. Browsers
 * drop tabs and line breaks and read "\" as "/", so the address is parsed the
 * way they would before it is trusted.
 */
export function safePath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.length > 2000) return null;
  try {
    const url = new URL(value, "http://same.invalid");
    if (url.origin !== "http://same.invalid" || url.pathname.startsWith("//")) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

/** Adds the return path to a link, so sign-in, sign-up and recovery don't lose it. */
export function withNext(path: string, next: string | null | undefined): string {
  const safe = safePath(next);
  return safe ? `${path}${path.includes("?") ? "&" : "?"}next=${encodeURIComponent(safe)}` : path;
}
