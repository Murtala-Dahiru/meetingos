import { dayKeyInZone, minutesOfDayInZone, shiftDayKey, weekdayOfDayKey } from "./tz";

/**
 * Reads a scheduling request such as "45 min with Dana next Tuesday after 2pm".
 *
 * Deterministic on purpose: it reports only what the words say, and marks
 * readings that could mean something else, so the interface can show what was
 * understood, what was assumed and what is still open.
 */

export type PartOfDay = "morning" | "afternoon" | "evening";

export interface ParsedRequest {
  title: string | null;
  durationMinutes: number | null;
  emails: string[];
  names: string[];
  /** First and last possible day, in the user's zone. */
  days: { from: string; to: string; label: string } | null;
  /** Limits the days further, e.g. "Tuesday or Thursday". */
  weekdays: number[];
  /** Exact start in minutes from midnight. */
  time: number | null;
  /** Earliest start and latest end. */
  after: number | null;
  before: number | null;
  partOfDay: PartOfDay | null;
  /** Readings the user should check, in plain words. */
  assumptions: string[];
}

export const PART_OF_DAY: Record<PartOfDay, { after: number; before: number }> = {
  morning: { after: 0, before: 12 * 60 },
  afternoon: { after: 12 * 60, before: 17 * 60 },
  evening: { after: 17 * 60, before: 24 * 60 },
};

const WEEKDAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const DAY = "(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thurs?|thu|fri|sat)";
const MONTH = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)";
const CLOCK = "(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?|(noon|midday|midnight)";

const number = (word: string) => WORDS[word] ?? Number(word.replace(",", "."));
const weekdayIndex = (word: string) => WEEKDAY_NAMES.findIndex((name) => name.startsWith(word.slice(0, 3)));
const monthIndex = (word: string) => MONTHS.findIndex((name) => name.startsWith(word.slice(0, 3)));

export function formatMinute(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  return `${hour % 12 || 12}:${String(minute % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** Work through the text, blanking what was understood so it isn't read twice. */
class Reader {
  constructor(public text: string) {}
  take(pattern: RegExp): RegExpExecArray | null {
    const match = pattern.exec(this.text);
    if (match) this.text = `${this.text.slice(0, match.index)} ; ${this.text.slice(match.index + match[0].length)}`;
    return match;
  }
}

function parseDuration(reader: Reader): number | null {
  const patterns: [RegExp, (match: RegExpExecArray) => number][] = [
    [/\b(?:an?\s+)?(?:half[\s-]an?[\s-]hour|half[\s-]hour)\b/i, () => 30],
    [/\b(?:an?\s+)?hour\s+and\s+a\s+half\b/i, () => 90],
    [/\b(\d{1,2})\s*h(?:ours?|rs?)?\s*(?:and\s+)?(\d{1,2})\s*(?:m|mins?|minutes?)?\b(?![:\d])/i, (m) => Number(m[1]) * 60 + Number(m[2])],
    [/\b(\d{1,2}[.,]\d|\d{1,2}|an?|one|two|three|four)[\s-]*(?:hours?|hrs?|h)\b(?!\s+(?:from now|later|before|after))/i, (m) => number(m[1]!.toLowerCase()) * 60],
    [/\b(\d{1,3})[\s-]*(?:minutes?|mins?|m)\b(?!\s+(?:from now|later|before|after))/i, (m) => Number(m[1])],
  ];
  for (const [pattern, read] of patterns) {
    // "in 2 hours" says when, not how long.
    const match = pattern.exec(reader.text);
    if (!match || /\bin\s+$/i.test(reader.text.slice(0, match.index))) continue;
    const minutes = Math.round(read(match));
    if (minutes < 5 || minutes > 1440) continue;
    reader.take(pattern);
    return minutes;
  }
  return null;
}

function clockMinute(parts: (string | undefined)[], assumptions: string[], meridiemHint?: string): number | null {
  const [hourText, minuteText, meridiemText, word] = parts;
  if (word) return /midnight/i.test(word) ? 0 : 720;
  let hour = Number(hourText);
  const minute = Number(minuteText ?? 0);
  if (hour > 23 || minute > 59) return null;
  const meridiem = (meridiemText ?? meridiemHint)?.toLowerCase().charAt(0);
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem === "p" ? 12 : 0);
  } else if (hour >= 1 && hour <= 12 && !(minuteText && hourText!.length === 2 && hour < 10)) {
    // "at 3" during office life means the afternoon; say so.
    if (hour < 8) hour += 12;
    assumptions.push(`Read “${hourText}${minuteText ? `:${minuteText}` : ""}” as ${formatMinute(hour * 60 + minute)}`);
  }
  return hour * 60 + minute;
}

function parseTimes(reader: Reader, result: ParsedRequest): void {
  const between = reader.take(new RegExp(`\\b(?:between|from)\\s+(?:${CLOCK})\\s*(?:and|to|-|–)\\s*(?:${CLOCK})(?![\\d/])`, "i"));
  if (between) {
    const second = between.slice(5, 9);
    const start = clockMinute(between.slice(1, 5), result.assumptions, second[2]);
    const end = clockMinute(second, result.assumptions);
    if (start !== null && end !== null && end > start) {
      if (/^from/i.test(between[0].trim())) {
        result.time = start;
        result.durationMinutes ??= end - start;
      } else {
        result.after = start;
        result.before = end;
      }
      return;
    }
  }
  const after = reader.take(new RegExp(`\\b(?:after|from|no earlier than|not before)\\s+(?:${CLOCK})(?![\\d/])`, "i"));
  if (after) result.after = clockMinute(after.slice(1, 5), result.assumptions);
  const before = reader.take(new RegExp(`\\b(?:before|by|until|no later than)\\s+(?:${CLOCK})(?![\\d/])`, "i"));
  if (before) result.before = clockMinute(before.slice(1, 5), result.assumptions);
  const at =
    reader.take(new RegExp(`(?:\\bat|@)\\s*(?:${CLOCK})(?![\\d/])`, "i")) ??
    reader.take(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?!\w)/i) ??
    reader.take(/\b(\d{1,2}):(\d{2})\b/) ??
    reader.take(/\b()()()(noon|midday)\b/i);
  if (at) result.time = clockMinute(at.slice(1, 5), result.assumptions);
}

function parseDays(reader: Reader, result: ParsedRequest, today: string): void {
  const weekday = weekdayOfDayKey(today);
  const monday = shiftDayKey(today, -((weekday + 6) % 7));
  const single = (key: string, label: string) => ({ from: key, to: key, label });
  const checked = (year: number, month: number, day: number): string | null => {
    const date = new Date(Date.UTC(year, month, day));
    return date.getUTCMonth() === month && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
  };

  const iso = reader.take(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const key = checked(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    if (key) result.days = single(key, key);
    return;
  }
  const monthDay = reader.take(new RegExp(`\\b(?:on\\s+)?${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?![:\\d])`, "i"));
  const dayMonth = monthDay ? null : reader.take(new RegExp(`\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b(?:,?\\s+(\\d{4}))?`, "i"));
  const named = monthDay ? [monthDay[1]!, monthDay[2]!, monthDay[3]] : dayMonth ? [dayMonth[2]!, dayMonth[1]!, dayMonth[3]] : null;
  if (named) {
    const month = monthIndex(named[0]!.toLowerCase());
    const thisYear = Number(today.slice(0, 4));
    let key = checked(named[2] ? Number(named[2]) : thisYear, month, Number(named[1]));
    if (key && !named[2] && key < today) key = checked(thisYear + 1, month, Number(named[1]));
    if (key) result.days = single(key, key);
    // The weekday next to a date is only a check of that date.
    reader.take(new RegExp(`\\b${DAY}\\b`, "i"));
    return;
  }

  if (reader.take(/\b(?:the\s+)?day after tomorrow\b/i)) result.days = single(shiftDayKey(today, 2), "the day after tomorrow");
  else if (reader.take(/\btomorrow\b/i)) result.days = single(shiftDayKey(today, 1), "tomorrow");
  else if (reader.take(/\b(?:today|this (?:morning|afternoon|evening)|tonight)\b/i)) result.days = single(today, "today");
  if (result.days) return;

  const ahead = reader.take(/\bin\s+(\d{1,2}|an?|one|two|three|four|five|six|seven|eight|nine|ten)\s+(days?|weeks?)\b/i);
  if (ahead) {
    const count = number(ahead[1]!.toLowerCase());
    if (/week/i.test(ahead[2]!)) {
      const from = shiftDayKey(monday, count * 7);
      result.days = { from, to: shiftDayKey(from, 6), label: `the week in ${count} week${count === 1 ? "" : "s"}` };
    } else result.days = single(shiftDayKey(today, count), `in ${count} day${count === 1 ? "" : "s"}`);
  }
  const within = reader.take(/\bwithin\s+(?:the\s+next\s+)?(\d{1,2})\s+days\b|\b(?:in|over)\s+the\s+next\s+(\d{1,2})\s+days\b/i);
  if (within) {
    const count = Number(within[1] ?? within[2]);
    result.days = { from: today, to: shiftDayKey(today, count), label: `the next ${count} days` };
  }
  const nextWeek = reader.take(/\bnext week\b/i);
  if (nextWeek) result.days = { from: shiftDayKey(monday, 7), to: shiftDayKey(monday, 13), label: "next week" };
  else if (reader.take(/\b(?:this|the) week\b/i)) result.days = { from: today, to: shiftDayKey(monday, 6), label: "this week" };

  const mentions: { index: number; next: boolean }[] = [];
  for (let match; mentions.length < 5 && (match = reader.take(new RegExp(`\\b(?:(next|this|on)\\s+)?${DAY}s?\\b`, "i"))); ) {
    mentions.push({ index: weekdayIndex(match[2]!.toLowerCase()), next: /next/i.test(match[1] ?? "") });
  }
  if (mentions.length === 0) return;
  result.weekdays = [...new Set(mentions.map((mention) => mention.index))];
  if (result.days) return;
  if (mentions.length === 1) {
    const { index, next } = mentions[0]!;
    const distance = (index - weekday + 7) % 7 || 7;
    const inNextWeek = shiftDayKey(monday, 7 + ((index + 6) % 7));
    const key = next ? inNextWeek : shiftDayKey(today, distance);
    const name = WEEKDAY_NAMES[index]!.replace(/^./, (letter) => letter.toUpperCase());
    if (next && distance < 7 && shiftDayKey(today, distance) !== key) {
      result.assumptions.push(`Read “next ${name}” as the one in the coming week, not this week`);
    }
    result.days = single(key, next ? `next ${name}` : name);
    result.weekdays = [];
  } else {
    result.days = { from: shiftDayKey(today, 1), to: shiftDayKey(today, 7), label: "the coming week" };
  }
}

const STOP = /^(?:on|at|for|next|this|tomorrow|today|about|to|in|after|before|between|from|by|re|regarding|over|via|within|sometime|every|and|the|morning|afternoon|evening|please)$/i;

function parsePeople(reader: Reader, result: ParsedRequest): void {
  result.emails = [...new Set([...reader.text.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)].map((match) => match[0].toLowerCase()))].slice(0, 20);
  reader.text = reader.text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, " ");
  const phrase = /\b(?:with|invite)\s+([^;.?!\n]+)/i.exec(reader.text);
  if (!phrase) return;
  const names: string[] = [];
  let consumed = phrase[0].length - phrase[1]!.length;
  for (const piece of phrase[1]!.split(/(\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*)/i)) {
    if (/^\s*(?:,|and\b|&)/i.test(piece)) {
      consumed += piece.length;
      continue;
    }
    const words = piece.trim().split(/\s+/).filter(Boolean);
    const stop = words.findIndex((word, position) => STOP.test(word) && !(position === 0 && /^the$/i.test(word)));
    const kept = (stop === -1 ? words : words.slice(0, stop)).slice(0, 4).join(" ").replace(/[^\p{L}\p{N}' .-]/gu, "").trim();
    if (kept) names.push(kept);
    if (stop !== -1) {
      consumed += piece.search(new RegExp(`\\b${words[stop]!.replace(/[^\w]/g, "")}\\b`, "i"));
      break;
    }
    consumed += piece.length;
  }
  result.names = [...new Set(names)].slice(0, 20);
  reader.text = `${reader.text.slice(0, phrase.index)} ; ${reader.text.slice(phrase.index + consumed)}`;
}

function parseTitle(reader: Reader, result: ParsedRequest): void {
  const quoted = reader.take(/[“"]([^”"]{2,160})[”"]/);
  const topic = quoted ?? reader.take(/\b(?:about|to discuss|to talk about|to review|regarding|re:?)\s+([^;.?!\n]{2,160})/i);
  let title = topic?.[1]?.trim() ?? null;
  if (!title) {
    const rest = reader.text
      .replace(/\b(?:please|can you|could you|i(?:'d| would)? (?:like|need|want) to|let'?s|help me|find (?:me )?(?:a )?time|schedule|book|set up|arrange|plan|organi[sz]e|create|add|put|meet(?=\s*(?:;|$)))\b/gi, " ")
      .split(/[;.?!\n]/)
      .map((part) => part.replace(/^\s*(?:(?:an?|the|for|on|at|in|of|to|with|and|or|sometime)\s+)+/i, "").replace(/(?:\s+(?:an?|the|for|on|at|in|of|to|with|and|or|sometime))+\s*$/i, "").trim())
      .find((part) => part.length > 2 && !STOP.test(part) && !/^(?:meeting|call|time|a|an|or)$/i.test(part));
    title = rest ?? null;
  }
  if (title) result.title = (title[0]!.toUpperCase() + title.slice(1)).slice(0, 160);
}

export function parseRequest(text: string, options: { now: Date; timeZone: string }): ParsedRequest {
  const reader = new Reader(text.slice(0, 1500).replace(/\s+/g, " "));
  const today = dayKeyInZone(options.now, options.timeZone);
  const result: ParsedRequest = {
    title: null,
    durationMinutes: null,
    emails: [],
    names: [],
    days: null,
    weekdays: [],
    time: null,
    after: null,
    before: null,
    partOfDay: null,
    assumptions: [],
  };
  const quoted = /[“"][^”"]{2,160}[”"]/.exec(reader.text)?.[0];
  // A quoted title may contain dates and names that aren't instructions.
  if (quoted) reader.text = reader.text.replace(quoted, "");
  result.durationMinutes = parseDuration(reader);
  const part = /\b(morning|afternoon|evening|tonight)\b/i.exec(reader.text)?.[1]?.toLowerCase();
  if (part) result.partOfDay = part === "tonight" ? "evening" : (part as PartOfDay);
  parseDays(reader, result, today);
  parseTimes(reader, result);
  reader.take(/\b(?:in the )?(?:morning|afternoon|evening|tonight)\b/i);
  parsePeople(reader, result);
  if (quoted) reader.text = `${quoted} ; ${reader.text}`;
  parseTitle(reader, result);

  if (result.days && result.days.to === today && result.time !== null && result.time <= minutesOfDayInZone(options.now, options.timeZone)) {
    result.assumptions.push("That time has already passed today");
  }
  return result;
}
