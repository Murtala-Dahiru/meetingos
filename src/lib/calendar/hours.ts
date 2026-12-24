import { DAY_MINUTES } from "./layout";

/** Weekly bookable hours. An end at or before the start runs past midnight. */

export interface HoursRule {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

const WEEK = 7 * DAY_MINUTES;

/** Whether any two windows share time, also across midnight and week's end. */
export function rulesOverlap(rules: readonly HoursRule[]): boolean {
  const spans = rules
    .map((rule) => {
      const start = rule.weekday * DAY_MINUTES + rule.startMinute;
      const length = rule.endMinute > rule.startMinute ? rule.endMinute - rule.startMinute : rule.endMinute + DAY_MINUTES - rule.startMinute;
      return { start, end: start + length };
    })
    .sort((a, b) => a.start - b.start);
  return spans.some((span, index) => {
    const next = spans[index + 1];
    if (next) return next.start < span.end;
    return spans.length > 1 && spans[0]!.start + WEEK < span.end;
  });
}

const clock = (minute: number, hour12: boolean) =>
  new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: minute % 60 ? "2-digit" : undefined, hour12, timeZone: "UTC" })
    .format(new Date(minute * 60_000))
    .toLowerCase();

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Mon to Fri, 9 am to 5 pm": neighbouring days with equal hours together. */
export function describeHours(rules: readonly HoursRule[], hour12 = true): string[] {
  const text = (weekday: number) =>
    rules
      .filter((rule) => rule.weekday === weekday)
      .sort((a, b) => a.startMinute - b.startMinute)
      .map((rule) => `${clock(rule.startMinute, hour12)} to ${clock(rule.endMinute % DAY_MINUTES, hour12)}`)
      .join(" and ");
  const groups: { from: number; to: number; hours: string }[] = [];
  for (const weekday of [1, 2, 3, 4, 5, 6, 0]) {
    const hours = text(weekday);
    const last = groups.at(-1);
    if (last && last.hours === hours) last.to = weekday;
    else groups.push({ from: weekday, to: weekday, hours });
  }
  return groups
    .filter((group) => group.hours)
    .map((group) => `${group.from === group.to ? DAYS[group.from] : `${DAYS[group.from]} to ${DAYS[group.to]}`}, ${group.hours}`);
}
