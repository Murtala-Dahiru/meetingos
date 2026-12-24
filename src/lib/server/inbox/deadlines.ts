/**
 * Finds explicit deadline phrases ("by Friday", "by Jan 5", "due the 14th")
 * and turns them into dates relative to when the message was sent. Anything
 * that is not stated in the text yields no date.
 */

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const PATTERNS = [
  /\bby (monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i,
  /\bby (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s?\d{1,2}\b/i,
  /\bby (noon|tomorrow|end of (?:day|week|month)|eod|eow)\b/i,
  /\b(?:due|deadline) (?:is )?(?:on )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|the \d{1,2}(?:st|nd|rd|th)?)\b/i,
];

export function findDeadlinePhrase(body: string): string | null {
  for (const pattern of PATTERNS) {
    const match = body.match(pattern);
    if (match) return match[0];
  }
  return null;
}

/** End of the business day (17:00 UTC) unless the phrase names another time. */
export function resolveDeadline(phrase: string, sentAt: Date): Date | null {
  const text = phrase.toLowerCase();
  const date = new Date(Date.UTC(sentAt.getUTCFullYear(), sentAt.getUTCMonth(), sentAt.getUTCDate(), 17));
  const addDays = (days: number) => date.setUTCDate(date.getUTCDate() + days);

  const weekday = WEEKDAYS.findIndex((name) => text.includes(name));
  if (weekday >= 0) {
    addDays((weekday - date.getUTCDay() + 7) % 7 || 7);
    return date;
  }
  const month = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s?(\d{1,2})\b/);
  if (month) {
    date.setUTCMonth(MONTHS.indexOf(month[1]!), Number(month[2]));
    // "by Jan 5" written in December means next year.
    if (date.getTime() < sentAt.getTime() - 86_400_000) date.setUTCFullYear(date.getUTCFullYear() + 1);
    return date;
  }
  const day = text.match(/\bthe (\d{1,2})/);
  if (day) {
    const wanted = Number(day[1]);
    if (wanted < 1 || wanted > 31) return null;
    if (wanted < date.getUTCDate()) date.setUTCMonth(date.getUTCMonth() + 1, 1);
    date.setUTCDate(wanted);
    return date.getUTCDate() === wanted ? date : null; // e.g. "the 31st" in a short month
  }
  if (text.includes("tomorrow")) {
    addDays(1);
    return date;
  }
  if (text.includes("noon")) {
    date.setUTCHours(12);
    return date;
  }
  if (text.includes("end of day") || text.includes("eod")) return date;
  if (text.includes("end of week") || text.includes("eow")) {
    addDays((5 - date.getUTCDay() + 7) % 7);
    return date;
  }
  if (text.includes("end of month")) {
    date.setUTCMonth(date.getUTCMonth() + 1, 0);
    return date;
  }
  return null;
}
