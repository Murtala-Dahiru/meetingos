/**
 * A name, whatever its capitals. The database compares without regard to
 * capitals through ILIKE, where % and _ stand for anything: somebody who calls
 * themselves "%" would have everybody's name.
 *
 * Never use this for an email address. Addresses decide who may see what, and
 * are kept in lower case: compare `email.toLowerCase()` exactly.
 */
export const sameName = (name: string) => ({ equals: name.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const });
