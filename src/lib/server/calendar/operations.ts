import { notifyPeople } from "@/lib/server/settings/notices";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  EVENT_VISIBILITIES,
  MEETING_KINDS,
  RECURRENCE_FREQS,
  REMINDER_KINDS,
  SHOW_AS,
  VIDEO_PROVIDERS,
} from "@/lib/calendar/model";
import {
  addDaysInZone,
  dayKeyInZone,
  dayKeyMinuteToUtc,
  daysBetween,
  isTimeZone,
  minutesOfDayInZone,
  shiftDayKey,
  weekdayOfDayKey,
} from "@/lib/calendar/tz";
import { writeAudit } from "@/lib/server/audit";
import { zoomConnected } from "@/lib/server/conferencing/connections";
import { queueConference, syncConference } from "@/lib/server/conferencing/service";
import { planGuestMessages } from "@/lib/server/booking/messages";
import { prisma } from "@/lib/server/db";
import { revokePersonalLink } from "@/lib/server/meetings/guest-access";
import { ownedEventsWhere } from "@/lib/server/tenant";
import { validateEmail } from "@/lib/validation";
import { loadBusyIntervals } from "./busy";
import { getOrgId, resolveOrCreateContact, type KnownContact } from "./context";
import { sendInvitations, type InvitationKind } from "./invitations";
import { expandRows, parsePatch } from "./occurrences";
import { getCalendarAdapter } from "./providers/registry";
import { pushEvent, queuePush } from "./push";
import { decodeRecurrence, isOccurrence, occurrencesBefore, type OccurrencePatch, type RecurrenceSpec } from "./recurrence";
import { createReminders, replaceReminders, scheduleReminders } from "./reminders";

/**
 * Calendar writes.
 *
 * Every write happens in one transaction; telling others (provider, mail,
 * notifications) starts after it committed. A failure there never undoes or
 * hides the change: it comes back as a warning and stays visible as the
 * event's sync or invitation state.
 *
 * Scope of a change to a repeating event
 *   single  this occurrence      stored as an exception of the series
 *   series  this and following   the series ends before it; a new one starts
 *   all     every occurrence     the series row changes
 */

export type OpResult<T = undefined> = { ok: true; data: T } | { ok: false; code: string; message: string };
export type EventScope = "single" | "series" | "all";

export interface ConflictWarning {
  message: string;
}

const MAX_DURATION_MS = 31 * 86_400_000;

/* ─── Input ───────────────────────────────────────────────────────────────── */

const participantSchema = z.object({
  emailAddress: z
    .string()
    .trim()
    .toLowerCase()
    .refine((value) => validateEmail(value) === null, "Check the guest's email address"),
  name: z.string().trim().max(120).optional(),
  role: z.enum(["required", "optional"]).default("required"),
});

const reminderSchema = z
  .object({ kind: z.enum(REMINDER_KINDS), minutesBefore: z.number().int().min(0).max(20_160).optional() })
  .refine((value) => value.kind !== "minutes-before" || value.minutesBefore !== undefined, {
    message: "Choose when to be reminded",
  })
  .transform((value) => (value.kind === "at-start" ? 0 : value.minutesBefore!));

const fields = {
  title: z.string().trim().min(1, "Add a title").max(200),
  description: z.string().max(8000),
  location: z.string().trim().max(300),
  meetingKind: z.enum(MEETING_KINDS),
  videoProvider: z.enum(VIDEO_PROVIDERS),
  videoUrl: z
    .url({ protocol: /^https$/, error: "Use a video link that starts with https://" })
    .max(1000)
    .nullable(),
  isAllDay: z.boolean(),
  startUtc: z.iso.datetime(),
  endUtc: z.iso.datetime(),
  timeZone: z.string().refine(isTimeZone, "Unknown time zone"),
  showAs: z.enum(SHOW_AS),
  visibility: z.enum(EVENT_VISIBILITIES),
  status: z.enum(["confirmed", "tentative"]),
  recurrence: z
    .object({
      freq: z.enum(RECURRENCE_FREQS),
      interval: z.number().int().min(1).max(60).default(1),
      byDay: z.array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"])).max(7).optional(),
      count: z.number().int().min(1).max(730).optional(),
      until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    })
    .nullable(),
  participants: z.array(participantSchema).max(100),
  agenda: z.array(z.string().trim().min(1).max(200)).max(30),
  reminders: z.array(reminderSchema).max(5),
  conversationId: z.string().nullable(),
  calendarId: z.string().nullable(),
};

export const eventInputSchema = z.object({
  ...fields,
  description: fields.description.default(""),
  location: fields.location.default(""),
  meetingKind: fields.meetingKind.default("other"),
  videoProvider: fields.videoProvider.default("none"),
  videoUrl: fields.videoUrl.default(null),
  isAllDay: fields.isAllDay.default(false),
  showAs: fields.showAs.default("busy"),
  visibility: fields.visibility.default("default"),
  status: fields.status.default("confirmed"),
  recurrence: fields.recurrence.default(null),
  participants: fields.participants.default([]),
  agenda: fields.agenda.default([]),
  reminders: fields.reminders.default([]),
  conversationId: fields.conversationId.default(null),
  calendarId: fields.calendarId.default(null),
  sendInvitations: z.boolean().default(false),
});
export type EventInput = z.infer<typeof eventInputSchema>;

// Without defaults: a missing field means "leave it as it is".
const patchSchema = z.object(fields).partial();
type EventPatch = z.infer<typeof patchSchema>;

const invalid = (message: string) => ({ ok: false as const, code: "invalid", message });
const notFound = { ok: false as const, code: "not-found", message: "Event not found." };
const issueOf = (error: z.ZodError) => invalid(error.issues[0]?.message ?? "Check the event details.");

function checkTimes(startUtc: Date, endUtc: Date, recurrence: RecurrenceSpec | null, timeZone: string): string | null {
  if (endUtc <= startUtc) return "The end time must be after the start time.";
  if (endUtc.getTime() - startUtc.getTime() > MAX_DURATION_MS) return "An event can last up to 31 days.";
  if (!recurrence) return null;
  if (recurrence.until && recurrence.until < dayKeyInZone(startUtc, timeZone)) {
    return "The repeat ends before the first event.";
  }
  if (!isOccurrence({ startUtc, endUtc, timeZone, recurrence }, startUtc)) {
    return "The first date doesn't match the days it repeats on.";
  }
  return null;
}

/** All-day events run from midnight to midnight in their own zone. */
function normalizeAllDay<T extends { startUtc: Date; endUtc: Date }>(times: T, timeZone: string): T {
  const startKey = dayKeyInZone(times.startUtc, timeZone);
  const lastKey = dayKeyInZone(new Date(times.endUtc.getTime() - 1), timeZone);
  return {
    ...times,
    startUtc: dayKeyMinuteToUtc(startKey, 0, timeZone),
    endUtc: dayKeyMinuteToUtc(shiftDayKey(lastKey < startKey ? startKey : lastKey, 1), 0, timeZone),
  };
}

async function checkReferences(
  userId: string,
  input: { conversationId?: string | null; calendarId?: string | null; videoProvider?: string; videoUrl?: string | null },
): Promise<{ ok: false; code: string; message: string } | null> {
  if (input.conversationId) {
    const conversation = await prisma.conversation.findFirst({ where: { id: input.conversationId, userId }, select: { id: true } });
    if (!conversation) return invalid("The linked conversation wasn't found.");
  }
  const calendar = input.calendarId
    ? await prisma.calendar.findFirst({
        where: { id: input.calendarId, account: { userId, status: { not: "disconnected" } } },
        select: { isWritable: true, account: { select: { provider: true } } },
      })
    : null;
  if (input.calendarId && !calendar?.isWritable) return invalid("That calendar can't be changed from here.");
  if (input.videoUrl) return null;
  if (input.videoProvider === "google-meet" && calendar?.account.provider !== "google") {
    return invalid("Google Meet needs an event on a Google calendar. Choose one, or paste a link.");
  }
  if (input.videoProvider === "teams" && calendar?.account.provider !== "outlook") {
    return invalid("Teams needs an event on an Outlook calendar. Choose one, or paste a link.");
  }
  if (input.videoProvider === "zoom" && !(await zoomConnected(userId))) return invalid("Connect Zoom first, or paste a link.");
  return null;
}

/* ─── Shared steps ────────────────────────────────────────────────────────── */

async function overlapWarnings(userId: string, startUtc: Date, endUtc: Date, timeZone: string, exclude: string[] = []) {
  const busy = await loadBusyIntervals(prisma, userId, startUtc, endUtc, { excludeEventIds: exclude, dayZone: timeZone });
  return busy
    .filter((interval) => !interval.isAllDay)
    .slice(0, 5)
    .map((interval) => ({ message: `Overlaps “${interval.title}”.` }));
}

async function notifyMembers(
  event: { id: string; title: string; ownerUserId: string },
  emails: string[],
  label: "Invitation" | "Updated" | "Cancelled",
): Promise<void> {
  if (emails.length === 0) return;
  const users = await prisma.user.findMany({
    where: { email: { in: emails }, emailVerifiedAt: { not: null }, id: { not: event.ownerUserId } },
    select: { id: true },
  });
  if (users.length === 0) return;
  await notifyPeople("invitations", users.map((user) => ({
    userId: user.id,
    kind: "calendar",
    title: `${label}: ${event.title}`,
    href: label === "Cancelled" ? "/calendar" : `/calendar?event=${event.id}`,
  })));
}

interface GuestChanges {
  added: string[];
  removed: { emailAddress: string; name: string; wasInvited: boolean }[];
}

async function saveGuests(
  tx: Prisma.TransactionClient,
  organizer: { id: string; email: string; name: string },
  eventId: string,
  guests: z.infer<typeof participantSchema>[],
  contacts: Map<string, KnownContact | null>,
): Promise<GuestChanges> {
  const own = organizer.email.toLowerCase();
  const wanted = new Map(guests.filter((guest) => guest.emailAddress !== own).map((guest) => [guest.emailAddress, guest]));
  const current = await tx.eventParticipant.findMany({ where: { eventId } });
  const removed = current.filter((person) => person.role !== "organizer" && !wanted.has(person.emailAddress));
  if (removed.length) await tx.eventParticipant.deleteMany({ where: { id: { in: removed.map((person) => person.id) } } });
  for (const person of current) {
    const guest = wanted.get(person.emailAddress);
    if (!guest || person.role === "organizer") continue;
    wanted.delete(person.emailAddress);
    const name = guest.name || person.name;
    if (person.role !== guest.role || person.name !== name) {
      await tx.eventParticipant.update({ where: { id: person.id }, data: { role: guest.role, name } });
    }
  }
  const added = [...wanted.values()];
  if (added.length) {
    await tx.eventParticipant.createMany({
      data: added.map((guest) => ({
        eventId,
        emailAddress: guest.emailAddress,
        name: guest.name || contacts.get(guest.emailAddress)?.name || guest.emailAddress.split("@")[0]!,
        role: guest.role,
        contactId: contacts.get(guest.emailAddress)?.id ?? null,
      })),
    });
  }
  const hasOrganizer = current.some((person) => person.role === "organizer");
  if (!hasOrganizer) {
    await tx.eventParticipant.create({
      data: {
        eventId,
        emailAddress: own,
        name: organizer.name,
        role: "organizer",
        rsvp: "accepted",
        rsvpSource: "meetingos",
        rsvpAt: new Date(),
      },
    });
  }
  return {
    added: added.map((guest) => guest.emailAddress),
    removed: removed.map((person) => ({
      emailAddress: person.emailAddress,
      name: person.name,
      wasInvited: person.inviteStatus !== "none",
    })),
  };
}

async function contactsFor(userId: string, guests: { emailAddress: string; name?: string }[]) {
  const entries = guests.map(
    async (guest) =>
      [guest.emailAddress, await resolveOrCreateContact(userId, guest.emailAddress, guest.name).catch(() => null)] as const,
  );
  return new Map<string, KnownContact | null>(await Promise.all(entries));
}

/** The canonical meeting behind an event: agenda, workspace and native room. */
export async function saveMeetingRecord(
  tx: Prisma.TransactionClient,
  event: { id: string; orgId: string; ownerUserId: string; title: string; description: string; startUtc: Date; videoProvider: string; status: string },
  options: { agenda?: string[]; hasGuests?: boolean; source?: string; /** Guests wait to be let in, unless this is false. */ waitingRoom?: boolean; /** The event was just created, so there is nothing to look up. */ fresh?: boolean },
): Promise<string | null> {
  const existing = options.fresh
    ? null
    : await tx.meetingRecord.findUnique({
        where: { calendarEventId: event.id },
        include: { agendaItems: true, room: { select: { id: true } } },
      });
  const native = event.videoProvider === "meetingos";
  let id = existing?.id ?? null;
  if (existing) {
    await tx.meetingRecord.update({
      where: { id: existing.id },
      data: {
        title: event.title,
        scheduledStartUtc: event.startUtc,
        ...(options.agenda ? { agendaJson: JSON.stringify(options.agenda) } : {}),
      },
    });
    if (options.agenda && existing.agendaItems.length > 0) {
      // The workspace turned the list into items with notes and owners: keep
      // those that are still on the list, and never drop one already started.
      const kept = new Map(existing.agendaItems.map((item) => [item.title, item]));
      const gone = existing.agendaItems.filter((item) => item.status === "planned" && !options.agenda!.includes(item.title));
      if (gone.length) await tx.meetingAgendaItem.deleteMany({ where: { id: { in: gone.map((item) => item.id) } } });
      for (const [position, title] of options.agenda.entries()) {
        const item = kept.get(title);
        if (!item) await tx.meetingAgendaItem.create({ data: { meetingRecordId: existing.id, position, title } });
        else if (item.position !== position) await tx.meetingAgendaItem.update({ where: { id: item.id }, data: { position } });
      }
    }
  } else if (native || options.hasGuests || options.agenda?.length || options.source === "inbox") {
    const created = await tx.meetingRecord.create({
      data: {
        userId: event.ownerUserId,
        organizationId: event.orgId,
        calendarEventId: event.id,
        title: event.title,
        purpose: event.description.slice(0, 2000),
        scheduledStartUtc: event.startUtc,
        agendaJson: JSON.stringify(options.agenda ?? []),
        source: options.source ?? "calendar",
      },
    });
    id = created.id;
  }
  if (native && id && !existing?.room) {
    await tx.meetingAccessPolicy.upsert({
      where: { meetingRecordId: id },
      create: { meetingRecordId: id, waitingRoomEnabled: options.waitingRoom ?? true },
      update: {},
    });
  }
  return id;
}

/**
 * Tells the outside world about a committed change and reports honestly what
 * happened. Google and Outlook invite guests themselves; everything else goes
 * out as mail from the user's mailbox.
 */
async function announce(
  userId: string,
  event: { id: string; title: string; calendarId: string | null },
  options: {
    kind: InvitationKind;
    invite: boolean;
    memberEmails?: string[];
    removed?: GuestChanges["removed"];
    occurrenceStartUtc?: Date | null;
  },
): Promise<{ warnings: ConflictWarning[]; invited: number }> {
  const warnings: ConflictWarning[] = [];
  let invited = 0;
  // First, so that the calendar entry and the invitations carry the link.
  const conference = await syncConference(event.id).catch(() => "pending" as const);
  if (options.kind !== "cancel" && (conference === "pending" || conference === "failed")) {
    warnings.push({ message: "Saved, but Zoom hasn't made the link yet. You'll find it under Scheduling, Bookings and in the event once it exists." });
  }
  const pushed = event.calendarId ? await pushEvent(userId, event.id) : { ok: true as const };
  if (!pushed.ok) warnings.push({ message: `Saved here, but not in the connected calendar yet. ${pushed.message}` });

  if (options.memberEmails?.length) {
    const label = { invite: "Invitation", update: "Updated", cancel: "Cancelled" } as const;
    await notifyMembers({ ...event, ownerUserId: userId }, options.memberEmails, label[options.kind]);
  }
  const calendar = event.calendarId
    ? await prisma.calendar.findUnique({ where: { id: event.calendarId }, select: { account: { select: { provider: true } } } })
    : null;
  const providerInvites = calendar ? getCalendarAdapter(calendar.account.provider).invites !== "never" : false;
  if (providerInvites) {
    if (options.invite && pushed.ok) {
      invited = await prisma.eventParticipant.count({ where: { eventId: event.id, inviteStatus: "sent" } });
    }
    return { warnings, invited };
  }
  if (options.invite) {
    const result = await sendInvitations(userId, event.id, options.kind, { occurrenceStartUtc: options.occurrenceStartUtc });
    if (!result.ok) warnings.push({ message: `Guests weren't emailed. ${result.message}` });
    else {
      invited = result.sent;
      if (result.sample > 0) warnings.push({ message: "Your mailbox is a sample, so no guest was emailed." });
      if (result.failed > 0) warnings.push({ message: `${result.failed} invitation${result.failed === 1 ? "" : "s"} couldn't be sent.` });
    }
  }
  const uninvite = options.removed?.filter((person) => person.wasInvited) ?? [];
  if (uninvite.length) {
    const result = await sendInvitations(userId, event.id, "cancel", { only: uninvite });
    if (!result.ok || result.sent < uninvite.length) warnings.push({ message: "Removed guests couldn't be told by email." });
  }
  return { warnings, invited };
}

const bookings = () => import("@/lib/server/booking/service");

/* ─── Create ──────────────────────────────────────────────────────────────── */

export async function createEvent(
  userId: string,
  rawInput: unknown,
  options: { source?: "user" | "inbox" | "assistant" } = {},
): Promise<OpResult<{ eventId: string; warnings: ConflictWarning[]; invitationsSent: number }>> {
  const parsed = eventInputSchema.safeParse(rawInput);
  if (!parsed.success) return issueOf(parsed.error);
  const input = parsed.data;
  let times = { startUtc: new Date(input.startUtc), endUtc: new Date(input.endUtc) };
  if (input.isAllDay) times = normalizeAllDay(times, input.timeZone);
  const problem = checkTimes(times.startUtc, times.endUtc, input.recurrence, input.timeZone);
  if (problem) return invalid(problem);
  // Independent reads go out together: each is a round trip to the database.
  const [reference, orgId, user, overlaps] = await Promise.all([
    checkReferences(userId, input),
    getOrgId(userId),
    prisma.user.findUnique({ where: { id: userId } }),
    input.isAllDay || input.showAs === "free" ? [] : overlapWarnings(userId, times.startUtc, times.endUtc, input.timeZone),
  ]);
  if (reference) return reference;
  if (!orgId || !user) return invalid("Your workspace wasn't found.");
  const warnings: ConflictWarning[] = overlaps;
  const contacts = await contactsFor(userId, input.participants);

  const result = await prisma.$transaction(async (tx) => {
    // A double click arrives as two requests: serialize them per user.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"calendar-create:" + userId}))`;
    const duplicate = await tx.calendarEvent.findFirst({
      where: { ownerUserId: userId, title: input.title, ...times, deletedAt: null, createdAt: { gte: new Date(Date.now() - 10_000) } },
      select: { id: true },
    });
    if (duplicate) return null;
    const event = await tx.calendarEvent.create({
      data: {
        orgId,
        ownerUserId: userId,
        calendarId: input.calendarId,
        title: input.title,
        description: input.description,
        location: input.location,
        meetingKind: input.meetingKind,
        videoProvider: input.videoProvider,
        videoUrl: input.videoProvider === "meetingos" ? null : input.videoUrl,
        ...times,
        isAllDay: input.isAllDay,
        timeZone: input.timeZone,
        showAs: input.showAs,
        visibility: input.visibility,
        status: input.status,
        recurrenceFreq: input.recurrence?.freq ?? null,
        recurrenceInterval: input.recurrence?.interval ?? 1,
        recurrenceByDay: input.recurrence?.byDay?.join(",") || null,
        recurrenceCount: input.recurrence?.count ?? null,
        recurrenceUntil: input.recurrence?.until ?? null,
        conversationId: input.conversationId,
        source: options.source ?? "user",
      },
    });
    const guests = await saveGuests(tx, user, event.id, input.participants, contacts);
    if (input.sendInvitations) {
      await tx.eventParticipant.updateMany({ where: { eventId: event.id, role: { not: "organizer" } }, data: { inviteStatus: "queued" } });
    }
    // Only a series or a past event needs its next occurrence worked out.
    if (event.recurrenceFreq || event.startUtc <= new Date()) await replaceReminders(tx, event, input.reminders);
    else await createReminders(tx, event, input.reminders);
    await saveMeetingRecord(tx, event, {
      fresh: true,
      agenda: input.agenda,
      hasGuests: input.participants.length > 0,
      source: options.source === "inbox" || options.source === "assistant" ? options.source : "calendar",
    });
    await queueConference(tx, event.id);
    await queuePush(tx, event);
    return { event, guests };
  });
  if (!result) return { ok: false, code: "duplicate", message: "This event was just created." };

  const { event, guests } = result;
  // A tentative draft is private until it is confirmed or invitations go out.
  const tell = input.status === "confirmed" || input.sendInvitations;
  const audited = writeAudit({
    userId,
    action: "calendar.event.create",
    targetType: "calendarEvent",
    targetId: event.id,
    metadata: { recurring: Boolean(input.recurrence), participants: input.participants.length, source: event.source },
  });
  const announced = await announce(userId, event, {
    kind: "invite",
    invite: input.sendInvitations && input.participants.length > 0,
    memberEmails: tell ? guests.added : [],
  });
  await audited;
  return {
    ok: true,
    data: { eventId: event.id, warnings: [...warnings, ...announced.warnings], invitationsSent: announced.invited },
  };
}

/* ─── Update ──────────────────────────────────────────────────────────────── */

const updateInclude = { exceptions: true, participants: true, reminders: true, meetingRecord: true } satisfies Prisma.CalendarEventInclude;
type UpdateRow = Prisma.CalendarEventGetPayload<{ include: typeof updateInclude }>;

async function loadOwned(userId: string, eventId: string): Promise<{ ok: true; row: UpdateRow } | { ok: false; code: string; message: string }> {
  const where = { id: eventId, ...ownedEventsWhere(userId), deletedAt: null };
  const [event, exceptions, participants, reminders, meetingRecord] = await Promise.all([
    prisma.calendarEvent.findFirst({ where, include: { calendar: { select: { isWritable: true } } } }),
    prisma.eventException.findMany({ where: { seriesEvent: where } }),
    prisma.eventParticipant.findMany({ where: { event: where } }),
    prisma.eventReminder.findMany({ where: { event: where } }),
    prisma.meetingRecord.findFirst({ where: { calendarEvent: where } }),
  ]);
  if (!event) return notFound;
  const { calendar, ...columns } = event;
  if (calendar && !calendar.isWritable) {
    return { ok: false, code: "read-only", message: "This calendar is shared with you read-only." };
  }
  return { ok: true, row: { ...columns, exceptions, participants, reminders, meetingRecord } };
}

const seriesOf = (row: UpdateRow, recurrence: RecurrenceSpec) => ({
  startUtc: row.startUtc,
  endUtc: row.endUtc,
  timeZone: row.timeZone,
  recurrence,
});

/** The occurrence as it is now, with any earlier change applied. */
function currentOccurrence(row: UpdateRow, recurrence: RecurrenceSpec, original: Date) {
  if (!isOccurrence(seriesOf(row, recurrence), original)) return null;
  const exception = row.exceptions.find((item) => item.occurrenceStartUtc.getTime() === original.getTime());
  if (exception?.kind === "cancelled") return null;
  const patch = exception ? parsePatch(exception.patchJson) : {};
  const startUtc = patch.startUtc ? new Date(patch.startUtc) : original;
  const lengthMs = row.endUtc.getTime() - row.startUtc.getTime();
  const endUtc = patch.endUtc
    ? new Date(patch.endUtc)
    : row.isAllDay
      ? addDaysInZone(startUtc, Math.max(1, Math.round(lengthMs / 86_400_000)), row.timeZone)
      : new Date(startUtc.getTime() + lengthMs);
  return { startUtc, endUtc, patch };
}

const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

/** Moving a weekly series from Tuesday to Thursday moves the rule with it. */
function shiftByDay(byDay: string | null, fromKey: string, toKey: string): string | null {
  const days = daysBetween(fromKey, toKey);
  if (!byDay || days === 0) return byDay;
  const from = WEEKDAY_CODES[weekdayOfDayKey(fromKey)]!;
  const to = WEEKDAY_CODES[weekdayOfDayKey(toKey)]!;
  return [...new Set(byDay.split(",").map((code) => (code === from ? to : code)))].join(",");
}

const recurrenceColumns = (recurrence: RecurrenceSpec | null) => ({
  recurrenceFreq: recurrence?.freq ?? null,
  recurrenceInterval: recurrence?.interval ?? 1,
  recurrenceByDay: recurrence?.byDay?.join(",") || null,
  recurrenceCount: recurrence?.count ?? null,
  recurrenceUntil: recurrence?.until ?? null,
});

function plainColumns(patch: EventPatch): Prisma.CalendarEventUncheckedUpdateInput {
  const { title, description, location, meetingKind, videoProvider, videoUrl, isAllDay, timeZone, showAs, visibility, status, conversationId } =
    patch;
  return {
    title,
    description,
    location,
    meetingKind,
    videoProvider,
    // Changing the provider drops the link that belonged to the old one.
    videoUrl: videoUrl !== undefined ? videoUrl : videoProvider !== undefined ? null : undefined,
    isAllDay,
    timeZone,
    showAs,
    visibility,
    status,
    conversationId,
  };
}

export async function updateEvent(
  userId: string,
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
  rawPatch: unknown,
  options: { sendInvitations?: boolean } = {},
): Promise<OpResult<{ eventId: string; warnings: ConflictWarning[]; invitationsSent: number }>> {
  const parsed = patchSchema.safeParse(rawPatch);
  if (!parsed.success) return issueOf(parsed.error);
  const patch = parsed.data;
  const loaded = await loadOwned(userId, eventId);
  if (!loaded.ok) return loaded;
  const { row } = loaded;
  if (row.source === "booking" && row.status === "tentative") {
    return invalid("This is a booking request. Accept, decline or move it under Scheduling, Bookings.");
  }
  if (patch.calendarId !== undefined && patch.calendarId !== row.calendarId) {
    return invalid("Moving an event to another calendar isn't supported. Duplicate it there instead.");
  }
  if (patch.videoProvider === row.videoProvider && patch.videoUrl === undefined) delete patch.videoProvider;
  const reference = await checkReferences(userId, {
    conversationId: patch.conversationId,
    calendarId: row.calendarId,
    videoProvider: patch.videoProvider,
    videoUrl: patch.videoUrl,
  });
  if (reference) return reference;

  const recurrence = decodeRecurrence(row);
  const original = recurrence && occurrenceStartUtc ? new Date(occurrenceStartUtc) : null;
  const occurrence = recurrence && original ? currentOccurrence(row, recurrence, original) : null;
  if (original && !occurrence) return { ok: false, code: "not-found", message: "This date is no longer part of the series." };
  const timeZone = patch.timeZone ?? row.timeZone;
  const isAllDay = patch.isAllDay ?? row.isAllDay;
  const base = occurrence ?? row;
  const timesChanged = patch.startUtc !== undefined || patch.endUtc !== undefined || patch.isAllDay !== undefined || patch.timeZone !== undefined;
  let next = {
    startUtc: patch.startUtc ? new Date(patch.startUtc) : base.startUtc,
    endUtc: patch.endUtc
      ? new Date(patch.endUtc)
      : patch.startUtc
        ? new Date(new Date(patch.startUtc).getTime() + base.endUtc.getTime() - base.startUtc.getTime())
        : base.endUtc,
  };
  if (isAllDay && timesChanged) next = normalizeAllDay(next, timeZone);
  const problem = checkTimes(next.startUtc, next.endUtc, null, timeZone);
  if (problem) return invalid(problem);
  const moved = next.startUtc.getTime() !== base.startUtc.getTime() || next.endUtc.getTime() !== base.endUtc.getTime();
  const [overlaps, contacts, user] = await Promise.all([
    moved && !isAllDay && (patch.showAs ?? row.showAs) === "busy"
      ? overlapWarnings(userId, next.startUtc, next.endUtc, timeZone, [row.id])
      : [],
    contactsFor(userId, patch.participants ?? []),
    prisma.user.findUniqueOrThrow({ where: { id: userId } }),
  ]);
  const warnings: ConflictWarning[] = overlaps;

  // "This and following" from the first occurrence is the whole series.
  const effective: EventScope =
    !recurrence || !original
      ? "all"
      : scope === "series" && original.getTime() === row.startUtc.getTime()
        ? "all"
        : scope;

  let targetId = row.id;
  let guests: GuestChanges = { added: [], removed: [] };

  if (effective === "single") {
    const unsupported = (["recurrence", "participants", "reminders", "agenda", "showAs", "visibility", "status", "meetingKind", "videoProvider", "timeZone", "isAllDay"] as const).filter(
      (key) => patch[key] !== undefined,
    );
    if (unsupported.length > 0) {
      return invalid("Guests, reminders, repeat and similar settings apply to the whole series. Choose “All events” to change them.");
    }
    const change: OccurrencePatch = { ...occurrence!.patch };
    if (patch.title !== undefined) change.title = patch.title;
    if (patch.location !== undefined) change.location = patch.location;
    if (patch.description !== undefined) change.description = patch.description;
    if (patch.videoUrl !== undefined) change.videoUrl = patch.videoUrl;
    if (timesChanged) {
      change.startUtc = next.startUtc.toISOString();
      change.endUtc = next.endUtc.toISOString();
    }
    await prisma.$transaction(async (tx) => {
      const patchJson = JSON.stringify(change);
      await tx.eventException.upsert({
        where: { seriesEventId_occurrenceStartUtc: { seriesEventId: row.id, occurrenceStartUtc: original! } },
        create: { seriesEventId: row.id, occurrenceStartUtc: original!, kind: "modified", patchJson },
        update: { kind: "modified", patchJson },
      });
      await tx.calendarEvent.update({ where: { id: row.id }, data: { icsSequence: { increment: 1 } } });
      await scheduleReminders(tx, row.id);
      await queuePush(tx, row);
    });
  } else if (effective === "series") {
    const splitKey = dayKeyInZone(original!, row.timeZone);
    const before = occurrencesBefore(seriesOf(row, recurrence!), original!);
    const continued: RecurrenceSpec | null =
      patch.recurrence !== undefined
        ? patch.recurrence
        : { ...recurrence!, count: recurrence!.count ? recurrence!.count - before : undefined };
    const columns = recurrenceColumns(continued);
    if (patch.recurrence === undefined) {
      columns.recurrenceByDay = shiftByDay(row.recurrenceByDay, splitKey, dayKeyInZone(next.startUtc, timeZone));
    }
    const rule = decodeRecurrence(columns);
    const ruleProblem = checkTimes(next.startUtc, next.endUtc, rule, timeZone);
    if (ruleProblem) return invalid(ruleProblem);
    const keepsDates = !timesChanged && patch.recurrence === undefined;

    targetId = await prisma.$transaction(async (tx) => {
      const { id: _id, createdAt: _c, updatedAt: _u, exceptions: _e, participants: _p, reminders: _r, meetingRecord: _m, calendar: _cal, ...copy } =
        row as UpdateRow & { calendar?: unknown };
      const created = await tx.calendarEvent.create({
        data: {
          ...copy,
          ...(Object.fromEntries(Object.entries(plainColumns(patch)).filter(([, value]) => value !== undefined)) as object),
          ...next,
          ...columns,
          providerEventId: null,
          providerEtag: null,
          icsSequence: 0,
        },
      });
      await tx.calendarEvent.update({
        where: { id: row.id },
        data: { recurrenceUntil: shiftDayKey(splitKey, -1), recurrenceCount: null, icsSequence: { increment: 1 } },
      });
      const later = { seriesEventId: row.id, occurrenceStartUtc: { gte: original! } };
      if (keepsDates) await tx.eventException.updateMany({ where: later, data: { seriesEventId: created.id } });
      else await tx.eventException.deleteMany({ where: later });
      if (row.participants.length) {
        await tx.eventParticipant.createMany({
          data: row.participants.map(({ id: _pid, eventId: _eid, ...person }) => ({
            ...person,
            eventId: created.id,
            ...(person.role === "organizer" || keepsDates ? {} : { rsvp: "pending", rsvpAt: null, rsvpSource: "unknown" }),
          })),
        });
      }
      if (patch.participants) guests = await saveGuests(tx, user, created.id, patch.participants, contacts);
      await replaceReminders(tx, created, patch.reminders ?? row.reminders.map((item) => (item.kind === "at-start" ? 0 : (item.minutesBefore ?? 0))));
      const agenda = patch.agenda ?? (row.meetingRecord ? (JSON.parse(row.meetingRecord.agendaJson) as string[]) : undefined);
      await saveMeetingRecord(tx, created, { agenda, hasGuests: row.participants.length > 1 });
      if (options.sendInvitations) {
        await tx.eventParticipant.updateMany({ where: { eventId: created.id, role: { not: "organizer" } }, data: { inviteStatus: "queued" } });
      }
      await scheduleReminders(tx, row.id);
      await queuePush(tx, row);
      await queuePush(tx, created);
      return created.id;
    });
    await pushEvent(userId, row.id);
  } else {
    // The whole series moves by as much as the edited occurrence did.
    let seriesTimes = next;
    const fromKey = dayKeyInZone(base.startUtc, row.timeZone);
    const toKey = dayKeyInZone(next.startUtc, timeZone);
    const dayShift = daysBetween(fromKey, toKey);
    const minute = isAllDay ? 0 : minutesOfDayInZone(next.startUtc, timeZone);
    const lengthMs = next.endUtc.getTime() - next.startUtc.getTime();
    const place = (instant: Date) => dayKeyMinuteToUtc(shiftDayKey(dayKeyInZone(instant, row.timeZone), dayShift), minute, timeZone);
    if (original) {
      const startUtc = timesChanged ? place(row.startUtc) : row.startUtc;
      seriesTimes = { startUtc, endUtc: timesChanged ? new Date(startUtc.getTime() + lengthMs) : row.endUtc };
      if (isAllDay && timesChanged) seriesTimes.endUtc = addDaysInZone(startUtc, Math.max(1, Math.round(lengthMs / 86_400_000)), timeZone);
    }
    const columns =
      patch.recurrence !== undefined
        ? recurrenceColumns(patch.recurrence)
        : recurrence && dayShift !== 0
          ? {
              recurrenceByDay: shiftByDay(row.recurrenceByDay, fromKey, toKey),
              ...(row.recurrenceUntil ? { recurrenceUntil: shiftDayKey(row.recurrenceUntil, dayShift) } : {}),
            }
          : {};
    const rule = decodeRecurrence({ ...row, ...columns });
    const ruleProblem = checkTimes(seriesTimes.startUtc, seriesTimes.endUtc, rule, timeZone);
    if (ruleProblem) return invalid(ruleProblem);

    await prisma.$transaction(async (tx) => {
      const updated = await tx.calendarEvent.update({
        where: { id: row.id },
        data: { ...plainColumns(patch), ...seriesTimes, ...columns, icsSequence: { increment: 1 } },
      });
      if (recurrence && timesChanged && row.exceptions.length > 0) {
        // Exceptions are addressed by the original start: move the address too.
        await tx.eventException.deleteMany({ where: { seriesEventId: row.id } });
        await tx.eventException.createMany({
          data: row.exceptions.map(({ kind, patchJson, occurrenceStartUtc: at }) => ({
            seriesEventId: row.id,
            kind,
            patchJson,
            occurrenceStartUtc: place(at),
          })),
          skipDuplicates: true,
        });
      }
      if (patch.participants) guests = await saveGuests(tx, user, row.id, patch.participants, contacts);
      if (moved) {
        // Yes to one time isn't yes to another.
        await tx.eventParticipant.updateMany({
          where: { eventId: row.id, role: { not: "organizer" } },
          data: { rsvp: "pending", rsvpAt: null, rsvpSource: "unknown" },
        });
        const booking = await tx.booking.findFirst({ where: { eventId: row.id, status: "confirmed" }, include: { meetingType: true } });
        if (booking) {
          await tx.booking.update({ where: { id: booking.id }, data: { eventStartUtc: seriesTimes.startUtc } });
          await planGuestMessages(tx, booking, updated, booking.meetingType);
        }
      }
      if (options.sendInvitations) {
        await tx.eventParticipant.updateMany({ where: { eventId: row.id, role: { not: "organizer" } }, data: { inviteStatus: "queued" } });
      }
      if (patch.reminders) await replaceReminders(tx, updated, patch.reminders);
      else await scheduleReminders(tx, row.id);
      await saveMeetingRecord(tx, updated, {
        agenda: patch.agenda,
        hasGuests: Boolean(patch.participants?.length),
      });
      await queueConference(tx, updated.id);
      await queuePush(tx, updated);
    });
  }

  const participants =
    row.participants.length || patch.participants
      ? await prisma.eventParticipant.findMany({ where: { eventId: targetId, role: { not: "organizer" } } })
      : [];
  // Whoever was taken off the list can't come in with their own link any more.
  const record = guests.removed.length ? await prisma.meetingRecord.findUnique({ where: { calendarEventId: targetId }, select: { id: true } }) : null;
  if (record) for (const person of guests.removed) await revokePersonalLink(record.id, person.emailAddress);
  const target = { id: targetId, title: patch.title ?? row.title, calendarId: row.calendarId };
  const booked = moved && row.source === "booking";
  const visible = moved || patch.title !== undefined || patch.location !== undefined || patch.videoUrl !== undefined || patch.videoProvider !== undefined;
  const audited = writeAudit({
    userId,
    action: "calendar.event.update",
    targetType: "calendarEvent",
    targetId,
    metadata: { scope: effective, fields: Object.keys(patch).slice(0, 16) },
  });
  const announced = await announce(userId, target, {
    kind: row.participants.some((person) => person.inviteStatus !== "none") ? "update" : "invite",
    invite: Boolean(options.sendInvitations) && participants.length > 0 && !booked,
    memberEmails: row.status === "tentative" && patch.status !== "confirmed" && !options.sendInvitations
      ? []
      : visible || patch.status
        ? participants.map((person) => person.emailAddress)
        : guests.added,
    removed: guests.removed,
    occurrenceStartUtc: effective === "single" ? next.startUtc : null,
  });
  // The guest of a booking always hears about a new time.
  if (booked) {
    const outcome = await (await bookings()).emailBookingGuest(row.id, "reschedule");
    if (outcome !== "sent") warnings.push({ message: "The guest who booked couldn't be told by email. Let them know about the new time." });
  }
  await audited;
  return { ok: true, data: { eventId: targetId, warnings: [...warnings, ...announced.warnings], invitationsSent: announced.invited } };
}

/** Drag and resize: only the time changes. */
export async function moveEvent(
  userId: string,
  eventId: string,
  occurrenceStartUtc: string | null,
  newStartUtc: string,
  newEndUtc: string,
  options: { scope?: EventScope; sendInvitations?: boolean } = {},
) {
  return updateEvent(
    userId,
    eventId,
    occurrenceStartUtc,
    options.scope ?? (occurrenceStartUtc ? "single" : "all"),
    { startUtc: newStartUtc, endUtc: newEndUtc },
    { sendInvitations: options.sendInvitations },
  );
}

/* ─── Cancel and delete ───────────────────────────────────────────────────── */

async function endEvent(
  userId: string,
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
  mode: "cancel" | "delete",
  options: { notifyParticipants?: boolean },
): Promise<OpResult<{ warnings: ConflictWarning[] }>> {
  const loaded = await loadOwned(userId, eventId);
  if (!loaded.ok) return loaded;
  const { row } = loaded;
  const recurrence = decodeRecurrence(row);
  const original = recurrence && occurrenceStartUtc ? new Date(occurrenceStartUtc) : null;
  const occurrence = recurrence && original ? currentOccurrence(row, recurrence, original) : null;
  if (original && !occurrence) return { ok: false, code: "not-found", message: "This date is no longer part of the series." };
  const effective: EventScope =
    !recurrence || !original ? "all" : scope === "series" && original.getTime() === row.startUtc.getTime() ? "all" : scope;

  await prisma.$transaction(async (tx) => {
    if (effective === "single") {
      await tx.eventException.upsert({
        where: { seriesEventId_occurrenceStartUtc: { seriesEventId: row.id, occurrenceStartUtc: original! } },
        create: { seriesEventId: row.id, occurrenceStartUtc: original!, kind: "cancelled" },
        update: { kind: "cancelled", patchJson: "{}" },
      });
      await tx.calendarEvent.update({ where: { id: row.id }, data: { icsSequence: { increment: 1 } } });
    } else if (effective === "series") {
      await tx.eventException.deleteMany({ where: { seriesEventId: row.id, occurrenceStartUtc: { gte: original! } } });
      await tx.calendarEvent.update({
        where: { id: row.id },
        data: {
          recurrenceUntil: shiftDayKey(dayKeyInZone(original!, row.timeZone), -1),
          recurrenceCount: null,
          icsSequence: { increment: 1 },
        },
      });
    } else {
      await tx.calendarEvent.update({
        where: { id: row.id },
        data: { status: "cancelled", icsSequence: { increment: 1 }, ...(mode === "delete" ? { deletedAt: new Date() } : {}) },
      });
      await tx.booking.updateMany({ where: { eventId: row.id, status: { in: ["pending", "confirmed"] } }, data: { status: "cancelled", cancelledBy: "host", linkOwed: false } });
      await queueConference(tx, row.id);
      await tx.meetingRecord.updateMany({ where: { calendarEventId: row.id, status: "scheduled" }, data: { status: "cancelled" } });
    }
    await scheduleReminders(tx, row.id);
    await queuePush(tx, row);
  });

  if (effective === "all") {
    const { closeCancelledRoom } = await import("@/lib/server/meetings/lifecycle");
    await closeCancelledRoom(row.id).catch(() => undefined);
  }

  const guests = row.participants.filter((person) => person.role !== "organizer");
  const wasInvited = guests.some((person) => person.inviteStatus !== "none");
  const booked = row.source === "booking" && effective === "all";
  const audited = writeAudit({
    userId,
    action: `calendar.event.${mode}`,
    targetType: "calendarEvent",
    targetId: row.id,
    metadata: { scope: effective },
  });
  const { warnings } = await announce(userId, row, {
    kind: effective === "all" || effective === "single" ? "cancel" : "update",
    // People who were never invited have nothing to be told.
    invite: Boolean(options.notifyParticipants) && wasInvited && !booked,
    memberEmails: row.status === "tentative" && !wasInvited ? [] : guests.map((person) => person.emailAddress),
    occurrenceStartUtc: effective === "single" ? occurrence!.startUtc : null,
  });
  if (booked) {
    const outcome = await (await bookings()).emailBookingGuest(row.id, "cancel");
    if (outcome !== "sent") warnings.push({ message: "The guest who booked couldn't be told by email. Let them know yourself." });
  }
  await audited;
  return { ok: true, data: { warnings } };
}

/** Cancelled events leave the calendar but stay on record. */
export function cancelEvent(
  userId: string,
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
  options: { notifyParticipants?: boolean } = {},
) {
  return endEvent(userId, eventId, occurrenceStartUtc, scope, "cancel", options);
}

export function deleteEvent(
  userId: string,
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
  options: { notifyParticipants?: boolean } = {},
) {
  return endEvent(userId, eventId, occurrenceStartUtc, scope, "delete", options);
}

/* ─── Duplicate ───────────────────────────────────────────────────────────── */

/**
 * Copies one event to the same time a week later, or to `startUtc`. Guests
 * are copied but nobody is told; repeat, booking and conversation stay behind.
 */
export async function duplicateEvent(
  userId: string,
  eventId: string,
  options: { occurrenceStartUtc?: string | null; startUtc?: string } = {},
): Promise<OpResult<{ eventId: string }>> {
  const row = await prisma.calendarEvent.findFirst({
    where: { id: eventId, ...ownedEventsWhere(userId), deletedAt: null },
    include: updateInclude,
  });
  if (!row) return notFound;
  const at = options.occurrenceStartUtc ? new Date(options.occurrenceStartUtc) : row.startUtc;
  const source = expandRows([row], row.exceptions, at, new Date(at.getTime() + 1)).find(
    (item) => item.occurrenceStartUtc.getTime() === at.getTime(),
  );
  const base = source ?? { startUtc: row.startUtc, endUtc: row.endUtc, patch: {} as OccurrencePatch };
  const weekLater = shiftDayKey(dayKeyInZone(base.startUtc, row.timeZone), 7);
  const startUtc = options.startUtc
    ? new Date(options.startUtc)
    : dayKeyMinuteToUtc(weekLater, minutesOfDayInZone(base.startUtc, row.timeZone), row.timeZone);
  if (Number.isNaN(startUtc.getTime())) return invalid("Choose a valid time.");
  const result = await createEvent(userId, {
    title: base.patch.title ?? row.title,
    description: base.patch.description ?? row.description,
    location: base.patch.location ?? row.location,
    meetingKind: row.meetingKind,
    // A copied link would send both meetings to the same call.
    videoProvider: row.videoProvider === "meetingos" ? "meetingos" : "none",
    startUtc: startUtc.toISOString(),
    endUtc: new Date(startUtc.getTime() + base.endUtc.getTime() - base.startUtc.getTime()).toISOString(),
    isAllDay: row.isAllDay,
    timeZone: row.timeZone,
    showAs: row.showAs,
    visibility: row.visibility,
    status: "tentative",
    participants: row.participants
      .filter((person) => person.role !== "organizer")
      .map((person) => ({ emailAddress: person.emailAddress, name: person.name, role: person.role as "required" | "optional" })),
    agenda: row.meetingRecord ? (JSON.parse(row.meetingRecord.agendaJson) as string[]) : [],
    reminders: row.reminders.map((item) => ({ kind: item.kind, minutesBefore: item.minutesBefore ?? undefined })),
    calendarId: row.calendarId,
  });
  return result.ok ? { ok: true, data: { eventId: result.data.eventId } } : result;
}

/* ─── Replies ─────────────────────────────────────────────────────────────── */

/** Records a guest's answer and tells the organizer. */
export async function recordRsvp(
  participantId: string,
  response: "accepted" | "declined" | "tentative",
): Promise<OpResult<{ title: string }>> {
  const participant = await prisma.eventParticipant.findUnique({ where: { id: participantId }, include: { event: true } });
  if (!participant || participant.role === "organizer" || participant.event.deletedAt) return notFound;
  const { event } = participant;
  if (event.status === "cancelled") return invalid("This meeting was cancelled.");
  const changed = await prisma.eventParticipant.updateMany({
    where: { id: participantId, NOT: { rsvp: response, rsvpSource: "meetingos" } },
    data: { rsvp: response, rsvpSource: "meetingos", rsvpAt: new Date() },
  });
  if (changed.count === 1) {
    const verb = { accepted: "accepted", declined: "declined", tentative: "might attend" }[response];
    await notifyPeople("responses", [{ userId: event.ownerUserId, kind: "calendar", title: `${participant.name} ${verb}: ${event.title}`, href: `/calendar?event=${event.id}` }]);
    await writeAudit({ action: "calendar.event.rsvp", targetType: "calendarEvent", targetId: event.id, metadata: { response } });
  }
  return { ok: true, data: { title: event.title } };
}

export async function setRsvp(
  userId: string,
  eventId: string,
  response: "accepted" | "declined" | "tentative",
): Promise<OpResult<{ title: string }>> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
  const participant = user?.emailVerifiedAt
    ? await prisma.eventParticipant.findFirst({
        where: { eventId, emailAddress: user.email.toLowerCase(), event: { deletedAt: null } },
        select: { id: true },
      })
    : null;
  if (!participant) return { ok: false, code: "forbidden", message: "You aren't invited to this event." };
  return recordRsvp(participant.id, response);
}
