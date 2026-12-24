import type { CalendarEventView, EventVisibility, MeetingKind, RecurrenceView, ShowAs } from "@/lib/calendar/model";
import { allDayRange, dayKeyInZone, dayKeyMinuteToUtc, minutesOfDayInZone, shiftDayKey, weekdayOfDayKey } from "@/lib/calendar/tz";
import { dayText } from "./format";

/** State of the event editor and its translation to and from the server. */

export type VideoChoice = "none" | "meetingos" | "zoom" | "google-meet" | "teams" | "link";

export interface FormGuest {
  emailAddress: string;
  name?: string;
  optional: boolean;
}

export interface EventForm {
  title: string;
  isAllDay: boolean;
  date: string;
  startTime: string;
  /** Inclusive for all-day events. */
  endDate: string;
  endTime: string;
  timeZone: string;
  recurrence: RecurrenceView | null;
  guests: FormGuest[];
  location: string;
  video: VideoChoice;
  videoUrl: string;
  description: string;
  agenda: string[];
  reminders: number[];
  calendarId: string | null;
  meetingKind: MeetingKind;
  showAs: ShowAs;
  visibility: EventVisibility;
  tentative: boolean;
  conversationId: string | null;
}

/** The event being edited; absent for a new one. */
export interface EditTarget {
  event: CalendarEventView;
}

const clock = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const minuteOf = (time: string) => {
  const [hour, minute] = time.split(":").map(Number);
  return hour! * 60 + minute!;
};

export function newForm(
  slot: { startUtc: Date; endUtc: Date; isAllDay?: boolean },
  defaults: { timeZone: string; reminders: number[]; calendarId: string | null },
): EventForm {
  return {
    title: "",
    ...timesOf(slot, defaults.timeZone, Boolean(slot.isAllDay)),
    timeZone: defaults.timeZone,
    recurrence: null,
    guests: [],
    location: "",
    video: "none",
    videoUrl: "",
    description: "",
    agenda: [],
    reminders: slot.isAllDay ? [] : defaults.reminders,
    calendarId: defaults.calendarId,
    meetingKind: "other",
    showAs: slot.isAllDay ? "free" : "busy",
    visibility: "default",
    tentative: false,
    conversationId: null,
  };
}

export function timesOf(slot: { startUtc: Date; endUtc: Date }, zone: string, isAllDay: boolean) {
  if (isAllDay) {
    const { startKey, endKey } = allDayRange(slot.startUtc, slot.endUtc, zone);
    return { isAllDay, date: startKey, endDate: shiftDayKey(endKey, -1), startTime: "09:00", endTime: "09:30" };
  }
  return {
    isAllDay,
    date: dayKeyInZone(slot.startUtc, zone),
    startTime: clock(minutesOfDayInZone(slot.startUtc, zone)),
    endDate: dayKeyInZone(slot.endUtc, zone),
    endTime: clock(minutesOfDayInZone(slot.endUtc, zone)),
  };
}

export function formOf(event: CalendarEventView): EventForm {
  const isLink = event.videoUrl !== null && event.videoProvider !== "meetingos";
  return {
    title: event.title,
    ...timesOf({ startUtc: new Date(event.startUtc), endUtc: new Date(event.endUtc) }, event.timeZone, event.isAllDay),
    timeZone: event.timeZone,
    recurrence: event.recurrence,
    guests: event.participants
      .filter((person) => person.role !== "organizer")
      .map((person) => ({ emailAddress: person.emailAddress, name: person.name, optional: person.role === "optional" })),
    location: event.location,
    video: isLink ? "link" : event.videoProvider,
    videoUrl: isLink ? event.videoUrl! : "",
    description: event.description,
    agenda: event.agenda,
    reminders: event.reminders.map((item) => (item.kind === "at-start" ? 0 : (item.minutesBefore ?? 0))).sort((a, b) => b - a),
    calendarId: event.calendarId,
    meetingKind: event.meetingKind,
    showAs: event.showAs,
    visibility: event.visibility,
    tentative: event.status === "tentative",
    conversationId: event.conversationId,
  };
}

export function formTimes(form: EventForm): { startUtc: Date; endUtc: Date } | null {
  if (!form.date || !form.endDate) return null;
  if (form.isAllDay) {
    return {
      startUtc: dayKeyMinuteToUtc(form.date, 0, form.timeZone),
      endUtc: dayKeyMinuteToUtc(shiftDayKey(form.endDate, 1), 0, form.timeZone),
    };
  }
  if (!form.startTime || !form.endTime) return null;
  return {
    startUtc: dayKeyMinuteToUtc(form.date, minuteOf(form.startTime), form.timeZone),
    endUtc: dayKeyMinuteToUtc(form.endDate, minuteOf(form.endTime), form.timeZone),
  };
}

export type FormErrors = Partial<Record<"title" | "start" | "end" | "videoUrl" | "recurrence", string>>;

export function checkForm(form: EventForm): FormErrors {
  const errors: FormErrors = {};
  if (!form.title.trim()) errors.title = "Add a title";
  const times = formTimes(form);
  if (!times) errors[form.date && (form.isAllDay || form.startTime) ? "end" : "start"] = "Choose a date and time";
  else if (times.endUtc <= times.startUtc) errors.end = "The end must be after the start";
  if (form.video === "link" && !/^https:\/\/\S+\.\S+/.test(form.videoUrl.trim())) errors.videoUrl = "Paste a link that starts with https://";
  if (form.recurrence?.until && form.recurrence.until < form.date) errors.recurrence = "The repeat ends before the first date";
  if (form.recurrence?.freq === "weekly" && form.recurrence.byDay?.length === 0) errors.recurrence = "Choose at least one day";
  return errors;
}

function providerOf(form: EventForm) {
  if (form.video !== "link") return { videoProvider: form.video, videoUrl: null };
  const videoUrl = form.videoUrl.trim();
  const host = URL.canParse(videoUrl) ? new URL(videoUrl).hostname : "";
  const videoProvider = /(^|\.)zoom\.us$/.test(host)
    ? "zoom"
    : /(^|\.)teams\.(microsoft|live)\.com$/.test(host)
      ? "teams"
      : host === "meet.google.com"
        ? "google-meet"
        : "none";
  return { videoProvider, videoUrl };
}

export function toInput(form: EventForm) {
  const times = formTimes(form)!;
  return {
    title: form.title.trim(),
    description: form.description,
    location: form.location.trim(),
    meetingKind: form.meetingKind,
    ...providerOf(form),
    isAllDay: form.isAllDay,
    startUtc: times.startUtc.toISOString(),
    endUtc: times.endUtc.toISOString(),
    timeZone: form.timeZone,
    showAs: form.showAs,
    visibility: form.visibility,
    status: form.tentative ? ("tentative" as const) : ("confirmed" as const),
    recurrence: form.recurrence,
    participants: form.guests.map((guest) => ({
      emailAddress: guest.emailAddress,
      name: guest.name,
      role: guest.optional ? ("optional" as const) : ("required" as const),
    })),
    agenda: form.agenda.map((item) => item.trim()).filter(Boolean),
    reminders: form.reminders.map((minutesBefore) =>
      minutesBefore === 0 ? { kind: "at-start" as const } : { kind: "minutes-before" as const, minutesBefore },
    ),
    calendarId: form.calendarId,
    conversationId: form.conversationId,
  };
}

type Input = ReturnType<typeof toInput>;

/** Only what changed, so an edit never resets something it didn't show. */
export function changedFields(before: EventForm, after: EventForm): Partial<Input> {
  const [a, b] = [toInput(before), toInput(after)];
  const patch: Partial<Input> = {};
  for (const key of Object.keys(b) as (keyof Input)[]) {
    if (key === "calendarId") continue;
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) Object.assign(patch, { [key]: b[key] });
  }
  if (patch.startUtc || patch.endUtc) Object.assign(patch, { startUtc: b.startUtc, endUtc: b.endUtc });
  if ("videoProvider" in patch || "videoUrl" in patch) Object.assign(patch, { videoProvider: b.videoProvider, videoUrl: b.videoUrl });
  return patch;
}

/** Fields one occurrence can carry on its own. */
const SINGLE = new Set(["title", "location", "description", "startUtc", "endUtc", "videoUrl"]);
export const fitsSingle = (patch: object) => Object.keys(patch).every((key) => SINGLE.has(key));

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
export const dayCode = (dayKey: string) => DAY_CODES[weekdayOfDayKey(dayKey)]!;
const DAY_NAMES: Record<string, string> = { SU: "Sun", MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat" };

export function repeatText(rule: RecurrenceView, dayKey: string): string {
  const weekdays = ["MO", "TU", "WE", "TH", "FR"];
  const days = rule.byDay ?? [dayCode(dayKey)];
  const yearly = rule.freq === "monthly" && rule.interval % 12 === 0;
  const every = yearly ? rule.interval / 12 : rule.interval;
  const unit = yearly ? "year" : { daily: "day", weekly: "week", monthly: "month" }[rule.freq];
  let text = every === 1 ? `Every ${unit}` : `Every ${every} ${unit}s`;
  if (rule.freq === "weekly") {
    text =
      every === 1 && days.length === 5 && weekdays.every((day) => days.includes(day))
        ? "Every weekday"
        : `${text} on ${DAY_CODES.filter((code) => days.includes(code)).map((code) => DAY_NAMES[code]).join(", ")}`;
  } else if (rule.freq === "monthly") {
    text += yearly ? ` on ${dayText(dayKey, { month: "long", day: "numeric" })}` : ` on day ${Number(dayKey.slice(8))}`;
  }
  if (rule.count) text += `, ${rule.count} times`;
  else if (rule.until) text += `, until ${dayText(rule.until, { month: "short", day: "numeric", year: "numeric" })}`;
  return text;
}

export function reminderText(minutes: number): string {
  if (minutes === 0) return "When it starts";
  if (minutes % 1440 === 0) return `${minutes / 1440} day${minutes === 1440 ? "" : "s"} before`;
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? "" : "s"} before`;
  return `${minutes} minutes before`;
}
