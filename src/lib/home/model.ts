import type { ChannelCategory, ConversationKind, PersonView, Visibility } from "@/lib/communicate/model";

/**
 * What Home shows, and the rules that decide the order. No database and no
 * browser here, so every rule can be tested.
 *
 * Home owns no records. Each entry carries the key of the record it stands
 * for, and changes go to the module that owns it.
 */

/* ─── Parts ─────────────────────────────────────────────────────────────── */

/** Every part loads and fails on its own. */
export type Part<T> = { ok: true; data: T } | { ok: false };
export const PART_NAMES = ["day", "focus", "messages", "insights", "activity"] as const;
export type PartName = (typeof PART_NAMES)[number];
export interface HomeData {
  day: DayPart;
  focus: FocusPart;
  messages: MessagesPart;
  insights: InsightsPart;
  activity: ActivityPart;
}
export type HomePromises = { [K in PartName]: Promise<Part<HomeData[K]>> };
export type HomeReply = { [K in PartName]?: Part<HomeData[K]> };

/** Known before anything else is loaded. */
export interface HomeFrame {
  nowIso: string;
  timeZone: string;
  /** False until the person, or their first visit, chose a zone. */
  timeZoneSet: boolean;
  aiConfigured: boolean;
}

/* ─── The day ───────────────────────────────────────────────────────────── */

export type Rsvp = "accepted" | "declined" | "tentative" | "pending" | "unknown";

export interface HomeEvent {
  /** Unique per date of a repeating event. */
  key: string;
  id: string;
  title: string;
  startUtc: string;
  endUtc: string;
  isAllDay: boolean;
  /** All-day events are dates, not instants: first day, and the day after the last. */
  days: { from: string; to: string } | null;
  href: string;
  /** A MeetingOS room, or the https link of an outside video service. */
  joinHref: string | null;
  meetingRecordId: string | null;
  myRsvp: Rsvp | null;
  isOwner: boolean;
  organizerName: string | null;
  /** Other people in it. */
  others: number;
  /** Not settled yet: a draft, or a booking nobody confirmed. */
  tentative: boolean;
  /** The meeting was ended before its planned end. */
  over: boolean;
}

export interface EventPerson {
  name: string;
  email: string;
  rsvp: Rsvp;
  isOrganizer: boolean;
}

export interface NextMeeting extends HomeEvent {
  purpose: string;
  location: string;
  people: EventPerson[];
  agenda: string[];
  documents: number;
  openActions: { id: string; title: string }[];
  openActionCount: number;
  /** People in the room right now. */
  inRoom: number;
  /** The preparation service works for events of one's own. */
  canPrepare: boolean;
}

export interface DayPart {
  dayStartUtc: string;
  dayEndUtc: string;
  events: HomeEvent[];
  next: NextMeeting | null;
  /** What follows the next meeting, today. */
  then: HomeEvent | null;
  upcoming: HomeEvent[];
  /** Rooms with people in them that are not the next meeting. */
  live: { id: string; title: string; inRoom: number }[];
}

type Slot = Pick<HomeEvent, "startUtc" | "endUtc" | "isAllDay" | "myRsvp" | "others" | "joinHref" | "meetingRecordId" | "tentative" | "over">;
const ms = (iso: string) => Date.parse(iso);
const isMeeting = (event: Slot) => event.others > 0 || event.joinHref !== null;

/** Counts as time taken: declined events stay out of everything on Home. */
export const attends = (event: Pick<HomeEvent, "myRsvp">) => event.myRsvp !== "declined";
/** Something that still happens, or is happening. */
export const remains = (event: Slot, now: number) => !event.isAllDay && !event.over && attends(event) && ms(event.endUtc) > now;

/**
 * The one event to show first: what runs or starts next. Time blocked for
 * oneself gives way to a meeting with others that starts before it is over.
 */
export function pickNext<T extends Slot>(events: T[], now: number): T | null {
  const open = events
    .filter((event) => remains(event, now) && !event.tentative)
    .sort((a, b) => ms(a.startUtc) - ms(b.startUtc) || Number(isMeeting(b)) - Number(isMeeting(a)) || Number(b.meetingRecordId !== null) - Number(a.meetingRecordId !== null));
  const first = open[0];
  if (!first || isMeeting(first)) return first ?? null;
  return open.find((event) => isMeeting(event) && ms(event.startUtc) < ms(first.endUtc)) ?? first;
}

/** From ten minutes before the start, joining is what matters. */
export const SOON_MINUTES = 10;
export interface Timing {
  live: boolean;
  soon: boolean;
  minutes: number;
}
export function timingOf(event: Pick<HomeEvent, "startUtc" | "endUtc">, now: number): Timing {
  const minutes = Math.ceil((ms(event.startUtc) - now) / 60_000);
  const live = ms(event.startUtc) <= now && ms(event.endUtc) > now;
  return { live, soon: live || (minutes >= 0 && minutes <= SOON_MINUTES), minutes: Math.max(0, minutes) };
}

export function untilLabel(minutes: number): string {
  if (minutes < 1) return "now";
  if (minutes < 60) return `in ${minutes} min`;
  if (minutes < 24 * 60) return `in ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  const days = Math.round(minutes / 1440);
  return days === 1 ? "in 1 day" : `in ${days} days`;
}

/* ─── Commitments ───────────────────────────────────────────────────────── */

export type CommitmentSource = "meeting-action" | "follow-up" | "approval";
export type CommitmentGroup = "overdue" | "today" | "upcoming" | "waiting" | "others" | "completed";
export type Level = "urgent" | "high" | "normal" | "low";

export interface Commitment {
  /** `source:id`, the record it stands for. */
  key: string;
  source: CommitmentSource;
  title: string;
  /** Where it came from: a meeting's title, a person, the inbox. */
  from: string;
  href: string;
  dueAt: string | null;
  level: Level;
  status: string;
  group: CommitmentGroup;
  /** Found by AI in a conversation and not confirmed. Never ranked, never counted. */
  suggested: boolean;
  /** Assigned to the user, who has not said yes. */
  needsAccept: boolean;
  completedAt: string | null;
  can: { complete: boolean; reschedule: boolean; snooze: boolean; reopen: boolean };
}

export function groupOf(input: { dueAt: Date | null; status: string; dayStart: Date; dayEnd: Date }): CommitmentGroup {
  if (input.status === "completed" || input.status === "done") return "completed";
  if (input.status === "proposed" || input.status === "blocked" || input.status === "snoozed" || input.status === "pending-approval") return "waiting";
  if (!input.dueAt) return "upcoming";
  if (input.dueAt < input.dayStart) return "overdue";
  return input.dueAt < input.dayEnd ? "today" : "upcoming";
}

/* ─── What needs the user ───────────────────────────────────────────────── */

export type FocusKind = "approval" | "booking" | "invitation" | "call" | "mention" | "assignment" | "mail" | "commitment";

export interface FocusItem {
  key: string;
  kind: FocusKind;
  title: string;
  /** The quiet second line: who or where it came from. */
  from: string;
  href: string;
  /** The deadline; for invitations and requests, when the meeting starts. */
  dueAt: string | null;
  /** When it came in. */
  at: string | null;
  level: Level;
  /** Why it is here, in the words of the module that marked it. */
  because: string | null;
  eventId: string | null;
  commitment: Commitment | null;
}

export interface FocusPart {
  /** Ranked, most pressing first. */
  items: FocusItem[];
  commitments: Commitment[];
  counts: Record<CommitmentGroup, number>;
}

/**
 * The order is arithmetic on facts, never a model's opinion:
 *   what it is        somebody else is blocked, asked, or it is one's own work
 *   when it is due    the largest part
 *   how it was marked urgent, high, low
 */
const KIND_WEIGHT: Record<FocusKind, number> = { booking: 60, approval: 55, call: 50, mention: 50, invitation: 45, assignment: 45, mail: 40, commitment: 40 };
const LEVEL_WEIGHT: Record<Level, number> = { urgent: 20, high: 10, normal: 0, low: -15 };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function deadlineWeight(dueAt: string | null, now: number, dayStart: number, dayEnd: number): number {
  if (!dueAt) return 0;
  const due = ms(dueAt);
  if (due < dayStart) return 45 + Math.min(15, Math.ceil((dayStart - due) / DAY));
  if (due < now) return 50;
  if (due < now + 2 * HOUR) return 55;
  if (due < dayEnd) return 35;
  if (due < dayEnd + DAY) return 15;
  return due < dayEnd + 6 * DAY ? 5 : 0;
}

export const focusScore = (item: Pick<FocusItem, "kind" | "dueAt" | "level">, now: number, dayStart: number, dayEnd: number) =>
  KIND_WEIGHT[item.kind] + deadlineWeight(item.dueAt, now, dayStart, dayEnd) + LEVEL_WEIGHT[item.level];

export function rankFocus(items: FocusItem[], now: number, dayStart: number, dayEnd: number): FocusItem[] {
  const unique = [...new Map(items.map((item) => [item.key, item])).values()];
  return unique
    .map((item) => ({ item, score: focusScore(item, now, dayStart, dayEnd) }))
    .sort((a, b) => b.score - a.score || (a.item.dueAt ?? "9").localeCompare(b.item.dueAt ?? "9") || (b.item.at ?? "").localeCompare(a.item.at ?? "") || a.item.key.localeCompare(b.item.key))
    .map((entry) => entry.item);
}

/** A commitment belongs among what needs the user now, not only in the full list. */
export function pressing(item: Commitment, dayEnd: number): boolean {
  if (item.suggested || item.source === "approval" || item.group === "completed" || item.group === "others") return false;
  if (item.needsAccept) return true;
  if (item.group === "overdue" || item.group === "today") return true;
  return item.group === "upcoming" && item.dueAt !== null && ms(item.dueAt) < dayEnd + DAY && (item.level === "urgent" || item.level === "high");
}

/** The reason next to an entry, so the order can be understood. */
export function reasonFor(item: FocusItem, now: number, dayStart: number, dayEnd: number, clock: { time: (iso: string) => string; day: (iso: string) => string }): { text: string; tone: "danger" | "strong" | "quiet" } {
  const due = item.dueAt ? ms(item.dueAt) : null;
  if (item.kind === "invitation" || item.kind === "booking") {
    const ask = item.kind === "booking" ? "Wants to book" : "Invitation";
    if (due === null) return { text: ask, tone: "quiet" };
    const when = due < now + 2 * HOUR ? untilLabel(Math.ceil((due - now) / 60_000)) : due < dayEnd ? `today at ${clock.time(item.dueAt!)}` : `${clock.day(item.dueAt!)} at ${clock.time(item.dueAt!)}`;
    return { text: `${ask}, ${due < now + 2 * HOUR ? "starts " : ""}${when}`, tone: due < dayEnd ? "strong" : "quiet" };
  }
  if (item.kind === "approval") return { text: "Needs your approval", tone: "strong" };
  if (item.kind === "call") return { text: "Missed call", tone: "strong" };
  if (item.kind === "mention") return { text: item.because ?? "Mentioned you", tone: "strong" };
  if (item.kind === "mail") return { text: item.because ?? "Waiting for a reply", tone: "strong" };
  if (due !== null && due < dayStart) {
    const days = Math.ceil((dayStart - due) / DAY);
    return { text: days === 1 ? "Due yesterday" : `${days} days overdue`, tone: "danger" };
  }
  if (due !== null && due < now) return { text: `Was due at ${clock.time(item.dueAt!)}`, tone: "danger" };
  const when = due === null ? null : due < dayEnd ? `Due today at ${clock.time(item.dueAt!)}` : `Due ${clock.day(item.dueAt!)}`;
  if (item.kind === "assignment") return { text: when ? `Assigned to you, ${when.toLowerCase()}` : "Assigned to you", tone: "strong" };
  return { text: when ?? "No date", tone: due !== null && due < dayEnd ? "strong" : "quiet" };
}

/* ─── Messages ──────────────────────────────────────────────────────────── */

export interface ChatRow {
  id: string;
  kind: ConversationKind;
  visibility: Visibility;
  category: ChannelCategory;
  title: string;
  imageUrl: string | null;
  people: PersonView[];
  organizationName: string;
  asGuest: boolean;
  sender: string;
  preview: string;
  at: string;
  unread: number;
  mentions: number;
  quiet: boolean;
}

export interface MailRow {
  id: string;
  subject: string;
  sender: string;
  preview: string;
  at: string;
  unread: boolean;
  important: boolean;
  /** Somebody waits for an answer, by the inbox's own signals. */
  awaitsReply: boolean;
  because: string | null;
}

export type MessageRow = ({ source: "chat" } & ChatRow) | ({ source: "mail" } & MailRow);

export interface MessagesPart {
  rows: MessageRow[];
  chatUnread: number;
  mailUnread: number;
  mailConnected: boolean;
  /** Mail accounts that stopped working. */
  mailProblem: string | null;
}

/** At most this many of each move from Messages to what needs the user. */
export const ASKS = 3;
export const chatsThatAsk = (chats: ChatRow[]) => chats.filter((chat) => chat.mentions > 0 && !chat.quiet).slice(0, ASKS);
export const mailThatAsks = (mail: MailRow[]) => mail.filter((row) => row.unread && row.important && row.awaitsReply).slice(0, ASKS);

/** Meaning before volume: a person writing directly beats a busy channel. */
export function messageWeight(row: MessageRow): number {
  if (row.source === "mail") return !row.unread ? 0 : row.important ? 3 : 1;
  if (row.unread === 0 || row.quiet) return 0;
  if (row.mentions > 0) return 4;
  if (row.kind === "direct") return 3;
  return row.kind === "group" || row.category === "announcement" ? 2 : 1;
}

/** What already stands above, among what needs the user, is not repeated. */
export function orderMessages(chats: ChatRow[], mail: MailRow[], limit = 6): MessageRow[] {
  const above = new Set([...chatsThatAsk(chats), ...mailThatAsks(mail)].map((row) => row.id));
  return [...chats.map((row) => ({ source: "chat" as const, ...row })), ...mail.map((row) => ({ source: "mail" as const, ...row }))]
    .filter((row) => !above.has(row.id))
    .sort((a, b) => messageWeight(b) - messageWeight(a) || b.at.localeCompare(a.at))
    .slice(0, limit);
}

/* ─── Worth knowing ─────────────────────────────────────────────────────── */

export type InsightKind = "conflict" | "carry-over" | "late" | "owed" | "agenda" | "suggestion";

export interface Insight {
  key: string;
  kind: InsightKind;
  title: string;
  detail: string;
  /** A moment that belongs to it, shown in the reader's own format. */
  at: string | null;
  /** The record it is drawn from. */
  href: string;
  action: string;
  /** For a suggestion: the follow-up to add or dismiss. */
  followUpKey: string | null;
}
export interface InsightsPart {
  items: Insight[];
}
const INSIGHT_ORDER: Record<InsightKind, number> = { conflict: 0, "carry-over": 1, late: 2, owed: 3, agenda: 4, suggestion: 5 };
export const orderInsights = (items: Insight[]) => [...items].sort((a, b) => INSIGHT_ORDER[a.kind] - INSIGHT_ORDER[b.kind] || (a.at ?? "9").localeCompare(b.at ?? "9") || a.key.localeCompare(b.key));

/* ─── Around the user ───────────────────────────────────────────────────── */

export interface HomePerson {
  key: string;
  name: string;
  /** For the identity popover: `u_<account>` or an address. */
  ref: string | null;
  userId: string | null;
  why: { kind: "meeting" | "chat" | "contact"; at: string; title: string | null };
}

export interface HomeOutcome {
  id: string;
  title: string;
  at: string;
  decisions: number;
  actions: number;
  openActions: number;
  recording: boolean;
  /** The user ran it and has not looked through the results. */
  toReview: boolean;
}

export interface OrganizationNews {
  name: string;
  joined: { name: string; userId: string; at: string }[];
  /** Only for roles that manage invitations. */
  invitations: { open: number; nextExpiry: string | null } | null;
  /** Only for roles that administer meetings. */
  running: number | null;
}

export interface ActivityPart {
  people: HomePerson[];
  outcomes: HomeOutcome[];
  organization: OrganizationNews | null;
}

/* ─── The sentence at the top ───────────────────────────────────────────── */

export type SummaryPiece = { text: string; href?: string };
const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

/** Two sentences at most. `null` parts did not load and are not guessed at. */
export function summarize(input: { day: DayPart | null; focus: FocusPart | null; now: number; time: (iso: string) => string }): SummaryPiece[] {
  const pieces: SummaryPiece[] = [];
  if (input.day) {
    const left = input.day.events.filter((event) => remains(event, input.now));
    const had = input.day.events.some((event) => !event.isAllDay && attends(event));
    if (left.length > 0) {
      const last = left.reduce((latest, event) => (event.endUtc > latest.endUtc ? event : latest));
      pieces.push({ text: count(left.length, "event", "events"), href: "/calendar?view=day" }, { text: ` left today, until ${input.time(last.endUtc)}. ` });
    } else pieces.push({ text: had ? "Your meetings for today are done. " : "Your calendar is clear today. " });
  }
  if (input.focus) {
    const { counts, items } = input.focus;
    const of = (...kinds: FocusKind[]) => items.filter((item) => kinds.includes(item.kind)).length;
    const parts = [
      counts.overdue > 0 ? count(counts.overdue, "commitment is overdue", "commitments are overdue") : null,
      counts.today > 0 ? (counts.overdue > 0 ? `${counts.today} due today` : count(counts.today, "commitment is due today", "commitments are due today")) : null,
      of("approval") > 0 ? count(of("approval"), "decision needs your approval", "decisions need your approval") : null,
      of("booking") > 0 ? count(of("booking"), "booking needs your approval", "bookings need your approval") : null,
      of("invitation") > 0 ? count(of("invitation"), "invitation needs an answer", "invitations need an answer") : null,
    ].filter((part) => part !== null);
    const more = of("mention", "mail", "call");
    if (more > 0 && parts.length < 3) parts.push(count(more, "person is waiting for a reply", "people are waiting for a reply"));
    if (parts.length === 0) pieces.push({ text: items.length > 0 ? "Nothing is overdue." : "Nothing is overdue or waiting for you." });
    parts.slice(0, 3).forEach((text, index, shown) => {
      if (index > 0) pieces.push({ text: index === shown.length - 1 ? " and " : ", " });
      pieces.push({ text: index === 0 ? text[0]!.toUpperCase() + text.slice(1) : text, href: "#needs-you" });
      if (index === shown.length - 1) pieces.push({ text: "." });
    });
  }
  return pieces;
}
