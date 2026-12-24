/**
 * Inbox search syntax, shared by the server query and the search field.
 *
 *   budget review                 both words, anywhere
 *   "budget review"               the exact phrase
 *   from:sarah to:finance subject:contract
 *   has:attachment has:followup is:unread is:read is:starred
 *   after:2026-12-01 before:2026-12-31
 *
 * Unknown operators are treated as plain text, so nothing is silently ignored.
 */

export interface SearchQuery {
  terms: string[];
  from: string[];
  to: string[];
  subject: string[];
  hasAttachment: boolean;
  hasFollowUp: boolean;
  isRead: boolean | null;
  isStarred: boolean;
  after: Date | null;
  before: Date | null;
}

const MAX_TERMS = 8;

export function parseDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.getMonth() === Number(match[2]) - 1 ? date : null;
}

export function parseSearch(input: string): SearchQuery {
  const query: SearchQuery = {
    terms: [],
    from: [],
    to: [],
    subject: [],
    hasAttachment: false,
    hasFollowUp: false,
    isRead: null,
    isStarred: false,
    after: null,
    before: null,
  };
  const tokens = input.slice(0, 400).match(/(?:[a-z]+:)?"[^"]*"|\S+/gi) ?? [];
  for (const token of tokens) {
    const operator = /^([a-z]+):(.+)$/i.exec(token);
    const value = (operator ? operator[2]! : token).replace(/"/g, "").trim();
    if (!value) continue;
    switch (operator?.[1]?.toLowerCase()) {
      case "from":
        query.from.push(value);
        continue;
      case "to":
        query.to.push(value);
        continue;
      case "subject":
        query.subject.push(value);
        continue;
      case "has":
        if (/^attachments?$/i.test(value)) { query.hasAttachment = true; continue; }
        if (/^follow-?ups?$/i.test(value)) { query.hasFollowUp = true; continue; }
        break;
      case "is":
        if (/^unread$/i.test(value)) { query.isRead = false; continue; }
        if (/^read$/i.test(value)) { query.isRead = true; continue; }
        if (/^starred$/i.test(value)) { query.isStarred = true; continue; }
        break;
      case "after":
      case "before": {
        const day = parseDay(value);
        if (!day) break;
        if (operator![1]!.toLowerCase() === "after") query.after = day;
        else query.before = day;
        continue;
      }
    }
    query.terms.push(token.replace(/"/g, "").trim());
  }
  query.terms = query.terms.slice(0, MAX_TERMS);
  return query;
}

export function hasCriteria(query: SearchQuery): boolean {
  return (
    query.terms.length + query.from.length + query.to.length + query.subject.length > 0 ||
    query.hasAttachment ||
    query.hasFollowUp ||
    query.isStarred ||
    query.isRead !== null ||
    query.after !== null ||
    query.before !== null
  );
}

/** Text around the first match, for the result row. Null when nothing matches. */
export function matchExcerpt(text: string, terms: string[], radius = 70): string | null {
  const flat = text.replace(/\s+/g, " ").trim();
  const lower = flat.toLowerCase();
  const positions = terms.map((term) => lower.indexOf(term.toLowerCase())).filter((index) => index >= 0);
  if (positions.length === 0) return null;
  const at = Math.min(...positions);
  const start = at <= radius / 2 ? 0 : at - Math.round(radius / 2);
  const end = Math.min(flat.length, at + radius * 2);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

/** Splits text into plain and matching parts, for highlighting without HTML. */
export function splitMatches(text: string, terms: string[]): { text: string; match: boolean }[] {
  const usable = terms.filter(Boolean).map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (usable.length === 0) return [{ text, match: false }];
  return text
    .split(new RegExp(`(${usable.join("|")})`, "gi"))
    .map((part, index) => ({ text: part, match: index % 2 === 1 }))
    .filter((part) => part.text !== "");
}
