import { dayKeyInZone, dayKeyMinuteToUtc, formatInZone, minutesOfDayInZone, shiftDayKey, weekdayOfDayKey } from "@/lib/calendar/tz";
import { timeOffName } from "@/lib/calendar/model";
import { computeSlots, type AvailabilityExceptionData } from "@/lib/server/availability/engine";
import { prisma } from "@/lib/server/db";
import { loadBusyIntervals } from "./busy";
import { ensureDefaultProfile, ensureSchedulingPreference } from "./context";
import { getSharedBusyIntervals } from "./queries";
import { staleAccounts } from "./sync";

/**
 * Finds times for a meeting. Every slot comes from the availability engine and
 * real calendars. For each person the answer is "free", "busy" or "unknown":
 * nobody whose calendar can't be read is ever presented as available.
 */

export type PersonState = "free" | "busy" | "unknown";

export interface PersonAvailability {
  emailAddress: string;
  name: string;
  optional: boolean;
  state: PersonState;
  /** Local start time, when their zone differs and they share it. */
  localTime: string | null;
}

export interface SuggestedSlot {
  startUtc: string;
  endUtc: string;
  reasons: string[];
  people: PersonAvailability[];
}

export interface SuggestTimesInput {
  durationMinutes: number;
  /** Days to search, in the user's zone. Defaults to the next 7. */
  fromDay?: string;
  toDay?: string;
  weekdays?: number[];
  /** Earliest start and latest end, minutes from midnight. */
  after?: number;
  before?: number;
  /** Ask about this start only. */
  exactMinute?: number;
  timeZone?: string;
  participants?: { emailAddress: string; optional?: boolean }[];
  /** Events being moved: they don't block their own new time. */
  excludeEventIds?: string[];
  limit?: number;
}

export interface SuggestTimesResult {
  slots: SuggestedSlot[];
  timeZone: string;
  /** "all": every guest's calendar was read. "some": at least one wasn't. */
  coverage: "all" | "some" | "own";
  note: string;
  /** Own connected calendars that may be out of date. */
  staleCalendars: string[];
  /** Time off in the searched days, when that left nothing to suggest. */
  timeOff: string[];
}

const DAY_MS = 86_400_000;
const names = (list: string[]) =>
  list.length <= 2 ? list.join(" and ") : `${list.slice(0, 2).join(", ")} and ${list.length - 2} more`;

export async function suggestTimes(userId: string, input: SuggestTimesInput, now = new Date()): Promise<SuggestTimesResult> {
  const [preference, profile, user] = await Promise.all([
    ensureSchedulingPreference(userId),
    ensureDefaultProfile(userId),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } }),
  ]);
  const timeZone = input.timeZone ?? preference.timeZone;
  const durationMinutes = Math.min(720, Math.max(5, Math.round(input.durationMinutes)));
  const today = dayKeyInZone(now, timeZone);
  const fromDay = input.fromDay && input.fromDay > today ? input.fromDay : today;
  let toDay = input.toDay ?? shiftDayKey(fromDay, 7);
  if (toDay < fromDay) toDay = fromDay;
  const lastAllowed = shiftDayKey(fromDay, 41);
  if (toDay > lastAllowed) toDay = lastAllowed;
  const rangeStart = dayKeyMinuteToUtc(fromDay, 0, timeZone);
  const rangeEnd = dayKeyMinuteToUtc(shiftDayKey(toDay, 1), 0, timeZone);
  const searchStart = rangeStart > now ? rangeStart : now;

  const guests = [...new Map((input.participants ?? []).map((person) => [person.emailAddress.toLowerCase(), Boolean(person.optional)]))]
    .filter(([email]) => email !== user.email.toLowerCase())
    .slice(0, 50);
  const emails = guests.map(([email]) => email);
  const [busy, exceptions, stale, members, contacts] = await Promise.all([
    loadBusyIntervals(prisma, userId, searchStart, new Date(rangeEnd.getTime() + DAY_MS), {
      dayZone: timeZone,
      excludeEventIds: input.excludeEventIds,
    }),
    prisma.availabilityException.findMany({ where: { userId, endUtc: { gt: searchStart }, startUtc: { lt: rangeEnd } } }),
    staleAccounts(userId),
    emails.length ? prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true, email: true } }) : [],
    emails.length
      ? prisma.contact.findMany({ where: { userId, emailAddress: { in: emails } }, select: { emailAddress: true, name: true } })
      : [],
  ]);
  const shared = await getSharedBusyIntervals(userId, members.map((member) => member.id), searchStart, new Date(rangeEnd.getTime() + DAY_MS));
  const people = guests.map(([emailAddress, optional]) => {
    const member = members.find((item) => item.email.toLowerCase() === emailAddress);
    const calendar = member ? shared.find((item) => item.userId === member.id) : undefined;
    return {
      emailAddress,
      optional,
      // Never the account's own name: whether an address has an account here
      // is not something a guest list may reveal.
      name: contacts.find((item) => item.emailAddress === emailAddress)?.name ?? emailAddress,
      timeZone: calendar?.timeZone ?? null,
      busy: calendar?.intervals.map((item) => ({ start: Date.parse(item.startUtc), end: Date.parse(item.endUtc) })) ?? null,
    };
  });

  const asException = (item: (typeof exceptions)[number]): AvailabilityExceptionData => ({
    kind: item.kind as AvailabilityExceptionData["kind"],
    startUtc: item.startUtc,
    endUtc: item.endUtc,
  });
  const engineProfile = {
    timeZone: profile.timeZone ?? preference.timeZone,
    bufferBeforeMinutes: profile.bufferBeforeMinutes,
    bufferAfterMinutes: profile.bufferAfterMinutes,
    // Notice, window and daily limit protect against strangers, not against
    // the user's own planning.
    minimumNoticeHours: 0,
    maximumAdvanceDays: 400,
    dailyBookingLimit: null,
    slotStepMinutes: profile.slotStepMinutes,
  };
  const days = Math.round((rangeEnd.getTime() - rangeStart.getTime()) / DAY_MS);

  let starts: { startUtc: Date; endUtc: Date; outsideHours: boolean }[];
  if (input.exactMinute !== undefined) {
    // A named time is the user's decision; working hours only add a remark.
    starts = Array.from({ length: days }, (_, offset) => {
      const startUtc = dayKeyMinuteToUtc(shiftDayKey(fromDay, offset), input.exactMinute!, timeZone);
      return { startUtc, endUtc: new Date(startUtc.getTime() + durationMinutes * 60_000) };
    })
      .filter((slot) => slot.startUtc > now)
      .filter((slot) => !busy.some((item) => item.startUtc < slot.endUtc && item.endUtc > slot.startUtc))
      .map((slot) => {
        const inHours = computeSlots({
          profile: { ...engineProfile, slotStepMinutes: 5 },
          rules: profile.rules,
          exceptions: exceptions.map(asException),
          busy: [],
          durationMinutes,
          nowUtc: now,
          fromDay: dayKeyInZone(slot.startUtc, engineProfile.timeZone),
          days: 1,
        }).some((item) => item.startUtc.getTime() === slot.startUtc.getTime());
        return { ...slot, outsideHours: !inHours };
      });
  } else {
    starts = computeSlots({
      profile: engineProfile,
      rules: profile.rules,
      exceptions: exceptions.map(asException),
      busy,
      durationMinutes,
      nowUtc: now,
      fromDay: shiftDayKey(fromDay, -1),
      days: days + 2,
    }).map((slot) => ({ startUtc: slot.startUtc, endUtc: slot.endUtc, outsideHours: false }));
  }

  const preferred =
    profile.preferredStartMinute !== null && profile.preferredEndMinute !== null
      ? { start: profile.preferredStartMinute, end: profile.preferredEndMinute }
      : null;
  const scored = starts.flatMap((slot) => {
    const day = dayKeyInZone(slot.startUtc, timeZone);
    if (day < fromDay || day > toDay) return [];
    if (input.weekdays?.length && !input.weekdays.includes(weekdayOfDayKey(day))) return [];
    const startMinute = minutesOfDayInZone(slot.startUtc, timeZone);
    if (input.after !== undefined && startMinute < input.after) return [];
    if (input.before !== undefined && startMinute + durationMinutes > input.before) return [];
    const [start, end] = [slot.startUtc.getTime(), slot.endUtc.getTime()];
    const states = people.map((person): PersonAvailability & { early: boolean } => {
      const local = person.timeZone ? minutesOfDayInZone(slot.startUtc, person.timeZone) : null;
      return {
        emailAddress: person.emailAddress,
        name: person.name,
        optional: person.optional,
        state: person.busy === null ? "unknown" : person.busy.some((item) => item.start < end && item.end > start) ? "busy" : "free",
        localTime:
          person.timeZone && person.timeZone !== timeZone
            ? formatInZone(slot.startUtc, person.timeZone, { weekday: "short", hour: "numeric", minute: "2-digit" })
            : null,
        early: local !== null && (local < 8 * 60 || local + durationMinutes > 18 * 60),
      };
    });
    if (states.some((person) => person.state === "busy" && !person.optional)) return [];

    const reasons: string[] = [];
    let score = (start - searchStart.getTime()) / DAY_MS;
    if (slot.outsideHours) reasons.push("Outside your working hours");
    else if (preferred && startMinute >= preferred.start && startMinute + durationMinutes <= preferred.end) {
      reasons.push("In your preferred hours");
      score -= 1.5;
    } else reasons.push("In your working hours");

    const free = states.filter((person) => person.state === "free");
    const away = states.filter((person) => person.state === "busy");
    if (free.length) reasons.push(`${names(free.map((person) => person.name))} ${free.length === 1 ? "is" : "are"} free`);
    if (away.length) {
      reasons.push(`${names(away.map((person) => person.name))} (optional) ${away.length === 1 ? "is" : "are"} busy`);
      score += 2 * away.length;
    }
    const odd = states.filter((person) => person.early && person.state !== "busy");
    if (odd.length) {
      reasons.push(`Early or late for ${names(odd.map((person) => person.name))}`);
      score += 2 * odd.length;
    }
    // Next to another commitment keeps the rest of the day in one piece, but
    // only claim it when it is true on the calendar.
    const before = busy.filter((item) => !item.isAllDay && item.endUtc.getTime() <= start && start - item.endUtc.getTime() <= 30 * 60_000);
    const gapAfter = Math.min(...busy.filter((item) => item.startUtc.getTime() >= end).map((item) => item.startUtc.getTime() - end));
    if (gapAfter <= 60 * 60_000 && gapAfter > 0) reasons.push(`${Math.round(gapAfter / 60_000)} min before your next event`);
    else if (before.length) reasons.push("Right after another event");
    return [{ slot, day, score, reasons, people: states.map(({ early: _early, ...person }) => person) }];
  });

  // A useful choice covers different days and times, not 9:00, 9:15 and 9:30.
  const limit = input.limit ?? 5;
  const apart = Math.max(durationMinutes, 90) * 60_000;
  const picked: typeof scored = [];
  for (const perDay of [2, 4]) {
    for (const candidate of [...scored].sort((a, b) => a.score - b.score)) {
      if (picked.length >= limit) break;
      if (picked.filter((item) => item.day === candidate.day).length >= perDay) continue;
      if (picked.some((item) => Math.abs(item.slot.startUtc.getTime() - candidate.slot.startUtc.getTime()) < apart)) continue;
      picked.push(candidate);
    }
  }
  picked.sort((a, b) => a.slot.startUtc.getTime() - b.slot.startUtc.getTime());

  const unknown = people.filter((person) => person.busy === null);
  return {
    slots: picked.map(({ slot, reasons, people: states }) => ({
      startUtc: slot.startUtc.toISOString(),
      endUtc: slot.endUtc.toISOString(),
      reasons,
      people: states,
    })),
    timeZone,
    coverage: people.length === 0 ? "own" : unknown.length === 0 ? "all" : "some",
    note:
      people.length === 0
        ? "Based on your calendar."
        : unknown.length === 0
          ? "Based on everyone's calendar."
          : `Based on your calendar${unknown.length < people.length ? " and the calendars shared with you" : ""}. ${names(unknown.map((person) => person.name))} ${unknown.length === 1 ? "hasn't" : "haven't"} shared availability.`,
    staleCalendars: stale.map((account) => account.emailAddress),
    timeOff: picked.length === 0 ? [...new Set(exceptions.filter((item) => item.kind !== "free").map(timeOffName))] : [],
  };
}
