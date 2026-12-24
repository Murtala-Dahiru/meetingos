import type { Prisma, PrismaClient } from "@prisma/client";
import { formatInZone, isTimeZone } from "@/lib/calendar/tz";
import { writeAudit } from "@/lib/server/audit";
import {
  bookingWindowEnd,
  computeSlots,
  isSlotAvailable,
  type AvailabilityExceptionData,
  type AvailabilityProfileData,
  type AvailabilityRuleData,
  type BusyIntervalData,
} from "@/lib/server/availability/engine";
import { loadBusyIntervals } from "@/lib/server/calendar/busy";
import { getUserTimeZone, resolveOrCreateContact } from "@/lib/server/calendar/context";
import type { MailOutcome } from "@/lib/server/calendar/mail";
import { saveMeetingRecord } from "@/lib/server/calendar/operations";
import { getCalendarAdapter } from "@/lib/server/calendar/providers/registry";
import { pushEvent, queuePush } from "@/lib/server/calendar/push";
import { createReminders, scheduleReminders } from "@/lib/server/calendar/reminders";
import { refreshStaleCalendars } from "@/lib/server/calendar/sync";
import { linkToken } from "@/lib/server/calendar/tokens";
import { queueConference, syncConference } from "@/lib/server/conferencing/service";
import { zoomConnected } from "@/lib/server/conferencing/connections";
import { hashSessionToken, randomKey } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { livekitConfigured } from "@/lib/server/meetings/livekit";
import { personalOrganizationId } from "@/lib/server/tenant";
import { validateEmail } from "@/lib/validation";
import { closeCancelledRoom } from "@/lib/server/meetings/lifecycle";
import { notifyPeople } from "@/lib/server/settings/notices";
import { codeAccepted, linkInclude, takesBookings, waitsForHost, type LinkWithRules } from "./links";
import { guestJoinUrlFor, kindForSlug, linkPending, mailGuest, mailHost, manageTokenOf, planGuestMessages, queueGuestMail, queueHostMail } from "./messages";

export { getGuestIcs, guestJoinUrlFor } from "./messages";

/**
 * Public booking.
 *
 * What a guest sees is a preview. The reservation reads rules, time off, busy
 * events and other bookings again inside one transaction that holds a lock
 * per organizer, so two guests who want the same time can't both get it.
 *
 * A host can ask to approve bookings first. Such a request holds its time as a
 * tentative event; meeting record, video link and calendar push follow only
 * when it is confirmed.
 *
 * Guests never learn why a time is unavailable, only that it is. Manage links
 * carry a token derived from a random seed and the server's key; the table
 * holds its hash, so a copy of the table opens nothing.
 */

type Tx = Prisma.TransactionClient | PrismaClient;

const DAY_MS = 86_400_000;
/** One guest may wait for another at the lock, and the database can be far away. */
const TX = { timeout: 20_000, maxWait: 15_000 };
const WRONG_CODE = { ok: false as const, code: "code", message: "That code isn't right. Ask your host for it." };
const INVALID_LINK = { ok: false as const, code: "not-found", message: "This booking link is invalid or has expired." };

export interface PublicMeetingType {
  slug: string;
  name: string;
  description: string;
  durationMinutes: number;
  location: string;
  /** What the guest can rely on: a link only where one will exist. */
  hasVideo: boolean;
  colorToken: string;
  sortOrder: number;
  /** Not listed on the page and needs a code. */
  needsCode: boolean;
  requiresApproval: boolean;
  /** For a link that belongs to an organization. */
  organizationName: string | null;
}

export interface PublicBookingProfile {
  slug: string;
  name: string;
  title: string;
  heading: string;
  bio: string;
  avatarUrl: string | null;
  organizationName: string | null;
  showOrganization: boolean;
  timeZone: string;
  meetingTypes: PublicMeetingType[];
}

export interface BookingQuestion {
  id: string;
  label: string;
  required: boolean;
  kind: string;
}

export type BookingOpResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string };

export function questionsOf(meetingType: { questionsJson: string }): BookingQuestion[] {
  try {
    return JSON.parse(meetingType.questionsJson) as BookingQuestion[];
  } catch {
    return [];
  }
}

/** True only where a join link will exist: Meet and Teams links come from the
 *  calendar the booking is written to, Zoom's from the host's own account. */
export function providesVideo(videoProvider: string, calendarProvider: string | null, zoom: boolean): boolean {
  if (videoProvider === "zoom") return zoom;
  if (videoProvider === "meetingos") return livekitConfigured();
  if (videoProvider === "google-meet") return calendarProvider === "google";
  if (videoProvider === "teams") return calendarProvider === "outlook";
  return false;
}

/**
 * Only fields the organizer filled in for this page. Links that aren't listed
 * appear only when `direct` names them, and one that needs a code shows its
 * name and length, nothing else.
 */
export async function getPublicBookingProfile(slug: string, direct?: string): Promise<PublicBookingProfile | null> {
  const owner = await prisma.schedulingPreference.findUnique({ where: { bookingSlug: slug }, select: { userId: true } });
  if (!owner) return null;
  const preference = await prisma.schedulingPreference.findUnique({
    where: { bookingSlug: slug },
    include: {
      user: {
        select: {
          name: true,
          photo: { select: { storageKey: true } },
          memberships: {
            where: { organization: { personal: false } },
            select: { organization: { select: { name: true } } },
            orderBy: { createdAt: "asc" },
            take: 1,
          },
          meetingTypes: { where: { isActive: true, archivedAt: null }, include: linkInclude(owner.userId), orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        },
      },
    },
  });
  if (!preference) return null;
  const { user } = preference;
  const [calendar, zoom] = await Promise.all([bookingCalendar(preference.userId, preference.defaultCalendarId), zoomConnected(preference.userId)]);
  return {
    slug: preference.bookingSlug,
    name: user.name,
    title: preference.bookingTitle === user.name ? "" : preference.bookingTitle,
    heading: preference.bookingHeading,
    bio: preference.bookingBio,
    avatarUrl: preference.bookingUsePhoto && user.photo ? `/api/book/${encodeURIComponent(slug)}/photo?v=${hashSessionToken(user.photo.storageKey).slice(0, 12)}` : preference.bookingAvatarUrl,
    organizationName: preference.showOrganization ? (user.memberships[0]?.organization.name ?? null) : null,
    showOrganization: preference.showOrganization,
    timeZone: preference.timeZone,
    meetingTypes: user.meetingTypes
      .filter((type) => takesBookings(type) && (type.visibility === "public" || type.slug === direct))
      .map((type) => {
        const needsCode = type.visibility === "restricted";
        return {
          slug: type.slug,
          name: type.name,
          description: needsCode ? "" : type.description,
          durationMinutes: type.durationMinutes,
          location: needsCode ? "" : type.location,
          hasVideo: providesVideo(type.videoProvider, calendar?.account.provider ?? null, zoom),
          colorToken: type.colorToken,
          sortOrder: type.sortOrder,
          needsCode,
          requiresApproval: type.requiresApproval,
          organizationName: type.organization?.name ?? null,
        };
      }),
  };
}

interface Policy {
  profile: AvailabilityProfileData;
  rules: AvailabilityRuleData[];
  exceptions: AvailabilityExceptionData[];
}

/** Rules as they are now. Takes the client so a booking reads them locked. */
async function loadPolicies(tx: Tx, userId: string): Promise<(profileId: string | null) => Policy> {
  const [preference, profiles, exceptions] = await Promise.all([
    tx.schedulingPreference.findUnique({ where: { userId }, select: { timeZone: true } }),
    tx.availabilityProfile.findMany({ where: { userId }, include: { rules: true }, orderBy: { createdAt: "asc" } }),
    tx.availabilityException.findMany({ where: { userId, endUtc: { gt: new Date() } } }),
  ]);
  return (profileId) => {
    const profile = profiles.find((item) => item.id === profileId) ?? profiles.find((item) => item.isDefault) ?? profiles[0];
    return {
      profile: {
        timeZone: profile?.timeZone ?? preference?.timeZone ?? "UTC",
        bufferBeforeMinutes: profile?.bufferBeforeMinutes ?? 0,
        bufferAfterMinutes: profile?.bufferAfterMinutes ?? 0,
        minimumNoticeHours: profile?.minimumNoticeHours ?? 2,
        maximumAdvanceDays: profile?.maximumAdvanceDays ?? 30,
        dailyBookingLimit: profile?.dailyBookingLimit ?? null,
        slotStepMinutes: profile?.slotStepMinutes,
      },
      rules: profile?.rules ?? [],
      exceptions: exceptions.map((item) => ({
        kind: item.kind as AvailabilityExceptionData["kind"],
        startUtc: item.startUtc,
        endUtc: item.endUtc,
      })),
    };
  };
}

interface TypeRules {
  id: string;
  durationMinutes: number;
  availabilityProfileId: string | null;
  bufferBeforeMinutes: number | null;
  bufferAfterMinutes: number | null;
  minimumNoticeHours: number | null;
  maximumAdvanceDays: number | null;
  dailyBookingLimit: number | null;
  weeklyBookingLimit: number | null;
  organization: Pick<NonNullable<LinkWithRules["organization"]>, "bookingPolicy"> | null;
}

/**
 * The hours' own rules, except where this link sets something else. What an
 * organization asks of its links can only make them stricter.
 */
function withLinkRules(policy: Policy, type: TypeRules): Policy {
  const { profile } = policy;
  const rules = type.organization?.bookingPolicy;
  return {
    ...policy,
    profile: {
      ...profile,
      bufferBeforeMinutes: type.bufferBeforeMinutes ?? profile.bufferBeforeMinutes,
      bufferAfterMinutes: type.bufferAfterMinutes ?? profile.bufferAfterMinutes,
      minimumNoticeHours: Math.max(type.minimumNoticeHours ?? profile.minimumNoticeHours, rules?.minimumNoticeHours ?? 0),
      maximumAdvanceDays: Math.min(type.maximumAdvanceDays ?? profile.maximumAdvanceDays, rules?.maximumAdvanceDays ?? Infinity),
    },
  };
}

/** The longest pause anything may ask for (see the settings' limits). */
const LONGEST_BUFFER_MS = 120 * 60_000;

interface OccupiedOptions {
  dayZone: string;
  email: string;
  replacing?: { eventId: string };
  /** The guest's own hold isn't in their way. */
  holdKey?: string;
  /** The host decides over their own time, whoever is filling in a form. */
  ignoreHolds?: boolean;
}

/**
 * Everything in the way of a new booking: the calendar, other bookings with
 * the pauses their own links ask for, and times held for other guests.
 */
async function loadOccupied(tx: Tx, userId: string, from: Date, to: Date, policies: (profileId: string | null) => Policy, options: OccupiedOptions): Promise<BusyIntervalData[]> {
  const [start, end] = [new Date(from.getTime() - LONGEST_BUFFER_MS), new Date(to.getTime() + LONGEST_BUFFER_MS)];
  const [busy, bookings, holds] = await Promise.all([
    loadBusyIntervals(tx, userId, start, end, { dayZone: options.dayZone, email: options.email, excludeEventIds: options.replacing ? [options.replacing.eventId] : undefined }),
    tx.booking.findMany({
      where: { organizerUserId: userId, status: { in: HOLDS_TIME }, event: { startUtc: { lt: end }, endUtc: { gt: start } } },
      select: { eventId: true, meetingType: { include: linkInclude(userId) } },
    }),
    options.ignoreHolds
      ? []
      : tx.slotHold.findMany({
          where: {
            organizerUserId: userId,
            expiresAt: { gt: new Date() },
            startUtc: { lt: end },
            endUtc: { gt: start },
            holderHash: options.holdKey ? { not: hashSessionToken(options.holdKey) } : undefined,
          },
          select: { startUtc: true, endUtc: true, meetingType: { include: linkInclude(userId) } },
        }),
  ]);
  const pauses = (type: TypeRules & { availabilityProfileId: string | null }) => {
    const { bufferBeforeMinutes, bufferAfterMinutes } = withLinkRules(policies(type.availabilityProfileId), type).profile;
    return { bufferBeforeMinutes, bufferAfterMinutes };
  };
  const booked = new Map(bookings.map((booking) => [booking.eventId, pauses(booking.meetingType)]));
  return [
    ...busy.map(({ eventId, startUtc, endUtc }) => ({ startUtc, endUtc, ...booked.get(eventId) })),
    ...holds.map(({ startUtc, endUtc, meetingType }) => ({ startUtc, endUtc, ...pauses(meetingType) })),
  ];
}

/** Statuses that hold a time. A request waiting for an answer holds it too. */
export const HOLDS_TIME = ["pending", "confirmed"];

/** Starts for the limits: all bookings of the host, and those of one type. */
async function loadBookingStarts(tx: Tx, userId: string, type: TypeRules, from: Date, to: Date, exceptBookingId?: string) {
  const rows = await tx.booking.findMany({
    where: {
      organizerUserId: userId,
      status: { in: HOLDS_TIME },
      eventStartUtc: { gte: from, lt: to },
      id: exceptBookingId ? { not: exceptBookingId } : undefined,
    },
    select: { eventStartUtc: true, meetingTypeId: true },
  });
  return {
    existingBookingStarts: rows.map((row) => row.eventStartUtc),
    typeLimits: {
      daily: type.dailyBookingLimit,
      weekly: type.weeklyBookingLimit,
      bookingStarts: rows.filter((row) => row.meetingTypeId === type.id).map((row) => row.eventStartUtc),
    },
  };
}

export interface BookingSlots {
  organizerTimeZone: string;
  durationMinutes: number;
  days: { dayKey: string; slots: { startUtc: string; endUtc: string }[] }[];
  questions: BookingQuestion[];
  /** Known to anyone who may book; a page behind a code learns them here. */
  description: string;
  location: string;
}

/** Slots shown to a guest. `replacing`: the booking that is being moved. */
export async function getBookingSlots(
  slug: string,
  meetingTypeSlug: string,
  days = 60,
  options: { replacing?: { bookingId: string; eventId: string }; code?: string; asHost?: boolean } = {},
): Promise<BookingOpResult<BookingSlots>> {
  const { replacing } = options;
  const preference = await prisma.schedulingPreference.findUnique({ where: { bookingSlug: slug }, select: { userId: true, user: { select: { email: true } } } });
  if (!preference) return { ok: false, code: "not-found", message: "Booking page not found." };
  const { userId } = preference;
  const [meetingType, policies] = await Promise.all([
    prisma.meetingType.findUnique({ where: { userId_slug: { userId, slug: meetingTypeSlug } }, include: linkInclude(userId) }),
    loadPolicies(prisma, userId),
    refreshStaleCalendars(userId, { maxAgeMs: 10 * 60_000, budgetMs: 2_500 }),
  ]);
  // A type that was switched off can still be rescheduled by people who booked it.
  if (!meetingType || (!takesBookings(meetingType) && !replacing)) {
    return { ok: false, code: "not-found", message: "This link isn't taking bookings right now." };
  }
  if (!replacing && !options.asHost && !codeAccepted(meetingType, options.code)) return WRONG_CODE;

  const now = new Date();
  const policy = withLinkRules(policies(meetingType.availabilityProfileId), meetingType);
  const windowEnd = bookingWindowEnd(now, policy.profile);
  const end = new Date(Math.min(windowEnd.getTime(), now.getTime() + (days + 1) * DAY_MS) + DAY_MS);
  const [busy, starts] = await Promise.all([
    loadOccupied(prisma, userId, now, end, policies, { dayZone: policy.profile.timeZone, email: preference.user.email, replacing, ignoreHolds: options.asHost }),
    // A week back: this week's bookings count towards a weekly limit.
    loadBookingStarts(prisma, userId, meetingType, new Date(now.getTime() - 8 * DAY_MS), new Date(end.getTime() + 7 * DAY_MS), replacing?.bookingId),
  ]);
  const slots = computeSlots({
    ...policy,
    busy,
    ...starts,
    durationMinutes: meetingType.durationMinutes,
    nowUtc: now,
    days: Math.min(days, policy.profile.maximumAdvanceDays),
  });
  const byDay = new Map<string, { startUtc: string; endUtc: string }[]>();
  for (const slot of slots) {
    const list = byDay.get(slot.localDayKey) ?? [];
    list.push({ startUtc: slot.startUtc.toISOString(), endUtc: slot.endUtc.toISOString() });
    byDay.set(slot.localDayKey, list);
  }
  return {
    ok: true,
    data: {
      organizerTimeZone: policy.profile.timeZone,
      durationMinutes: meetingType.durationMinutes,
      days: [...byDay].map(([dayKey, daySlots]) => ({ dayKey, slots: daySlots })),
      questions: questionsOf(meetingType),
      description: meetingType.description,
      location: meetingType.location,
    },
  };
}

/** Judges the slot on current data. The caller holds the organizer's booking lock. */
export async function reserve(
  tx: Prisma.TransactionClient,
  organizer: { id: string; email: string },
  meetingType: TypeRules,
  slot: { startUtc: Date; endUtc: Date },
  options: { replacing?: { bookingId: string; eventId: string }; holdKey?: string; ignoreHolds?: boolean } = {},
): Promise<{ ok: true; policy: Policy } | { ok: false; code: string; message: string }> {
  const userId = organizer.id;
  const { replacing } = options;
  const policies = await loadPolicies(tx, userId);
  const policy = withLinkRules(policies(meetingType.availabilityProfileId), meetingType);
  const busy = await loadOccupied(tx, userId, slot.startUtc, slot.endUtc, policies, { dayZone: policy.profile.timeZone, email: organizer.email, ...options });
  const around = [new Date(slot.startUtc.getTime() - 8 * DAY_MS), new Date(slot.startUtc.getTime() + 8 * DAY_MS)] as const;
  const verdict = isSlotAvailable(slot, {
    ...policy,
    busy,
    ...(await loadBookingStarts(tx, userId, meetingType, ...around, replacing?.bookingId)),
    durationMinutes: meetingType.durationMinutes,
    nowUtc: new Date(),
  });
  if (!verdict.ok) return { ok: false, code: "conflict", message: `${verdict.reason}. Please choose another time.` };
  return { ok: true, policy };
}

export const lockOrganizer = (tx: Prisma.TransactionClient, userId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"booking:" + userId}))`;

export function parseSlot(startUtc: string, endUtc: string): { startUtc: Date; endUtc: Date } | null {
  const slot = { startUtc: new Date(startUtc), endUtc: new Date(endUtc) };
  return slot.endUtc.getTime() > slot.startUtc.getTime() ? slot : null;
}

/** The link works until the day after the meeting, and at least 30 days. */
const tokenExpiry = (endUtc: Date) => new Date(Math.max(endUtc.getTime() + DAY_MS, Date.now() + 30 * DAY_MS));

/** The calendar new bookings are written to, when it can be written to. */
async function bookingCalendar(userId: string, calendarId: string | null) {
  if (!calendarId) return null;
  return prisma.calendar.findFirst({
    where: { id: calendarId, isWritable: true, account: { userId, status: { not: "disconnected" } } },
    select: { id: true, account: { select: { provider: true } } },
  });
}

async function warnAboutStaleCalendars(userId: string, eventId: string, stale: { emailAddress: string }[]): Promise<void> {
  if (stale.length === 0) return;
  await prisma.notification.create({
    data: {
      userId,
      kind: "calendar",
      title: "Check this booking for overlaps",
      body: `${stale.map((item) => item.emailAddress).join(", ")} couldn't be read when it was made, so recent changes there may be missing.`,
      href: `/calendar?event=${eventId}`,
    },
  });
}

export interface BookingInput {
  meetingTypeSlug: string;
  slotStartUtc: string;
  slotEndUtc: string;
  guestName: string;
  guestEmail: string;
  guestTimeZone: string;
  answers: { questionId: string; answer: string }[];
  /** For links that need one. */
  code?: string;
  /** The same key always leads to the same booking. */
  idempotencyKey?: string;
  /** Names the time held for this guest, if one was. */
  holdKey?: string;
}

export interface BookingConfirmation {
  bookingId: string;
  eventStartUtc: string;
  eventEndUtc: string;
  manageToken: string;
  meetingTypeName: string;
  organizerName: string;
  organizerTimeZone: string;
  location: string;
  confirmationMessage: string;
  /** "pending": the host still has to say yes. */
  status: "confirmed" | "pending";
  /** "sent" only when the organizer's mail provider accepted the message. */
  guestEmailStatus: MailOutcome;
  /** A video link was promised and will follow by mail. */
  linkPending: boolean;
  joinUrl: string | null;
  icsUrl: string;
}

export const guestIcsPath = (eventId: string) => `/api/calendar/ics/${eventId}?token=${linkToken("booking-ics", eventId)}`;

/** What the guest sees, read back from what is stored. */
async function confirmationOf(bookingId: string, manageToken: string): Promise<BookingConfirmation> {
  const booking = await prisma.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: { meetingType: true, organizer: { select: { name: true } }, event: { include: { meetingRecord: { select: { id: true } } } } },
  });
  const { event, meetingType } = booking;
  const pending = booking.status === "pending";
  return {
    bookingId,
    status: pending ? "pending" : "confirmed",
    eventStartUtc: event.startUtc.toISOString(),
    eventEndUtc: event.endUtc.toISOString(),
    manageToken,
    meetingTypeName: meetingType.name,
    organizerName: booking.organizer.name,
    organizerTimeZone: event.timeZone,
    location: meetingType.location,
    confirmationMessage: pending ? "" : meetingType.confirmationMessage,
    guestEmailStatus: booking.guestEmailStatus as MailOutcome,
    linkPending: !pending && linkPending(event),
    joinUrl: pending ? null : await guestJoinUrlFor(event),
    icsUrl: guestIcsPath(event.id),
  };
}

/** Everything that makes a booking real, inside the transaction. */
export async function confirmInside(
  tx: Prisma.TransactionClient,
  booking: { id: string },
  event: Prisma.CalendarEventGetPayload<object>,
  type: { guestReminders: string; followUpMessage: string } & Parameters<typeof waitsForHost>[0],
): Promise<void> {
  await createReminders(tx, event, [30]);
  await saveMeetingRecord(tx, event, { hasGuests: true, fresh: true, waitingRoom: waitsForHost(type) });
  await planGuestMessages(tx, booking, event, type);
  await queueConference(tx, event.id);
  await queuePush(tx, event);
}

/**
 * What follows once a booking is certain. The video link comes first, so that
 * calendar and mail can carry it. Nothing here may undo the booking.
 */
export async function carryOut(userId: string, event: { id: string; calendarId: string | null }): Promise<void> {
  await syncConference(event.id).catch(() => undefined);
  if (event.calendarId) await pushEvent(userId, event.id).catch(() => undefined);
}

/** Connects the guest to People. Identity is the email address, never the name. */
export async function linkGuest(userId: string, eventId: string, email: string, name: string): Promise<void> {
  const contact = await resolveOrCreateContact(userId, email, name);
  if (contact) await prisma.eventParticipant.updateMany({ where: { eventId, emailAddress: email }, data: { contactId: contact.id } });
}

/** `asHost`: the host books for someone, so code and approval don't apply. */
export async function bookSlot(slug: string, input: BookingInput, options: { asHost?: boolean } = {}): Promise<BookingOpResult<BookingConfirmation>> {
  const guestEmail = input.guestEmail.trim().toLowerCase();
  // One line only: the name becomes part of titles and mail subjects.
  const guestName = input.guestName.replace(/\s+/g, " ").trim();
  const guestTimeZone = isTimeZone(input.guestTimeZone) ? input.guestTimeZone : "UTC";
  if (guestName.length < 1 || guestName.length > 120) return { ok: false, code: "invalid", message: "Please enter your name." };
  if (validateEmail(guestEmail) !== null) return { ok: false, code: "invalid", message: "Please enter a valid email address." };
  const slot = parseSlot(input.slotStartUtc, input.slotEndUtc);
  if (!slot) return { ok: false, code: "invalid", message: "That time slot is invalid." };

  const preference = await prisma.schedulingPreference.findUnique({ where: { bookingSlug: slug }, include: { user: true } });
  if (!preference) return { ok: false, code: "not-found", message: "Booking page not found." };
  const organizer = preference.user;
  const idempotencyKey = input.idempotencyKey || null;
  const [preview, personalOrgId, { stale }, calendar] = await Promise.all([
    prisma.meetingType.findUnique({ where: { userId_slug: { userId: organizer.id, slug: input.meetingTypeSlug } }, include: linkInclude(organizer.id) }),
    personalOrganizationId(organizer.id),
    refreshStaleCalendars(organizer.id, { maxAgeMs: 2 * 60_000, budgetMs: 6_000 }),
    bookingCalendar(organizer.id, preference.defaultCalendarId),
  ]);
  if (!preview || !takesBookings(preview)) return { ok: false, code: "not-found", message: "This link isn't taking bookings right now." };
  if (!options.asHost && !codeAccepted(preview, input.code)) return WRONG_CODE;

  const questions = questionsOf(preview);
  const answers = questions.flatMap((question) => {
    const answer = input.answers.find((item) => item.questionId === question.id)?.answer.trim().slice(0, 2000);
    return answer ? [{ questionId: question.id, label: question.label, answer }] : [];
  });
  const missing = options.asHost ? undefined : questions.find((question) => question.required && !answers.some((item) => item.questionId === question.id));
  if (missing) return { ok: false, code: "invalid", message: `Please answer: ${missing.label}` };

  const providerInvites = calendar ? getCalendarAdapter(calendar.account.provider).invites !== "never" : false;

  const manageSeed = idempotencyKey ? `${organizer.id}:${idempotencyKey}` : randomKey();
  const manageToken = manageTokenOf(manageSeed);
  const result = await prisma.$transaction(async (tx) => {
    await lockOrganizer(tx, organizer.id);
    if (idempotencyKey) {
      const made = await tx.booking.findUnique({ where: { organizerUserId_idempotencyKey: { organizerUserId: organizer.id, idempotencyKey } }, select: { id: true, guestEmail: true, eventStartUtc: true } });
      if (made) {
        return made.guestEmail === guestEmail && made.eventStartUtc.getTime() === slot.startUtc.getTime()
          ? { ok: true as const, repeated: made.id }
          : { ok: false as const, code: "invalid", message: "This page was already used for another booking. Reload it and try again." };
      }
    }
    const duplicate = await tx.booking.findFirst({
      where: { organizerUserId: organizer.id, guestEmail, eventStartUtc: slot.startUtc, status: { in: HOLDS_TIME } },
      select: { id: true },
    });
    if (duplicate) return { ok: false as const, code: "duplicate", message: "You already have a booking at this time." };
    const meetingType = await tx.meetingType.findUnique({ where: { id: preview.id }, include: linkInclude(organizer.id) });
    if (!meetingType || !takesBookings(meetingType)) return { ok: false as const, code: "not-found", message: "This link isn't taking bookings right now." };
    const reserved = await reserve(tx, organizer, meetingType, slot, { holdKey: input.holdKey, ignoreHolds: options.asHost });
    if (!reserved.ok) return reserved;
    if (input.holdKey) await tx.slotHold.deleteMany({ where: { holderHash: hashSessionToken(input.holdKey) } });
    const orgId = meetingType.organizationId ?? personalOrgId;

    const pending = meetingType.requiresApproval && !options.asHost;
    const now = new Date();
    const event = await tx.calendarEvent.create({
      data: {
        orgId,
        ownerUserId: organizer.id,
        calendarId: calendar?.id ?? null,
        title: `${meetingType.name} with ${guestName}`,
        description: answers.map((item) => `${item.label}\n${item.answer}`).join("\n\n"),
        location: meetingType.location,
        meetingKind: kindForSlug(meetingType.slug),
        videoProvider: meetingType.videoProvider,
        ...slot,
        timeZone: reserved.policy.profile.timeZone,
        source: "booking",
        status: pending ? "tentative" : "confirmed",
      },
    });
    await tx.eventParticipant.createMany({
      data: [
        { emailAddress: organizer.email.toLowerCase(), name: organizer.name, role: "organizer" },
        { emailAddress: guestEmail, name: guestName, role: "required", inviteStatus: providerInvites ? "queued" : "none" },
      ].map((person) => ({ ...person, eventId: event.id, rsvp: "accepted", rsvpSource: "meetingos", rsvpAt: now })),
      skipDuplicates: true,
    });
    const booking = await tx.booking.create({
      data: {
        orgId,
        organizerUserId: organizer.id,
        meetingTypeId: meetingType.id,
        eventId: event.id,
        eventStartUtc: slot.startUtc,
        guestName,
        guestEmail,
        guestTimeZone,
        responsesJson: JSON.stringify(answers),
        status: pending ? "pending" : "confirmed",
        idempotencyKey,
        manageSeed,
        manageTokenHash: hashSessionToken(manageToken),
        tokenExpiresAt: tokenExpiry(slot.endUtc),
      },
    });
    if (!pending) await confirmInside(tx, booking, event, meetingType);
    // Recorded with the booking, so both are told even if this server stops here.
    await queueGuestMail(tx, booking.id, event, pending ? "request" : "confirm");
    if (!options.asHost) await queueHostMail(tx, booking, event, pending ? "host-request" : "host-booked");
    return { ok: true as const, repeated: null, booking, event, meetingType, pending };
  }, TX);
  if (!result.ok) return result;
  if (result.repeated !== null) return { ok: true, data: await confirmationOf(result.repeated, manageToken) };

  // The booking stands from here on; nothing below may turn it into an error.
  const { booking, event, meetingType, pending } = result;
  if (!pending) await carryOut(organizer.id, event);
  await Promise.all([
    mailGuest(booking.id, pending ? "request" : "confirm"),
    options.asHost ? undefined : mailHost(booking.id, pending ? "host-request" : "host-booked"),
    pending ? undefined : linkGuest(organizer.id, event.id, guestEmail, guestName).catch(() => undefined),
    options.asHost
      ? undefined
      : notifyOrganizer(organizer.id, event.id, pending ? `${guestName} asks for ${meetingType.name}` : `New booking: ${event.title}`, slot.startUtc, preference.timeZone, pending ? "/calendar/scheduling?tab=bookings" : undefined),
    warnAboutStaleCalendars(organizer.id, event.id, stale).catch(() => undefined),
    writeAudit({
      userId: organizer.id,
      action: pending ? "calendar.booking.request" : "calendar.booking.create",
      targetType: "booking",
      targetId: booking.id,
      metadata: { meetingType: meetingType.slug, by: options.asHost ? "host" : "guest" },
    }),
  ]);
  return { ok: true, data: await confirmationOf(booking.id, manageToken) };
}

async function notifyOrganizer(userId: string, eventId: string | null, title: string, startUtc: Date, timeZone: string, href?: string) {
  await notifyPeople("bookings", [{
    userId,
    kind: "calendar",
    title,
    body: formatInZone(startUtc, timeZone, { dateStyle: "medium", timeStyle: "short" }),
    href: href ?? (eventId ? `/calendar?event=${eventId}` : "/calendar"),
  }]).catch(() => undefined);
}

const contextInclude = {
  meetingType: { include: { organization: { select: { bookingPolicy: true } } } },
  event: { include: { meetingRecord: { select: { id: true } } } },
  organizer: { select: { id: true, name: true, email: true } },
} satisfies Prisma.BookingInclude;
type BookingWithContext = Prisma.BookingGetPayload<{ include: typeof contextInclude }>;

/** The current booking behind a manage link. Older links follow reschedules. */
export async function getBookingByToken(token: string) {
  let booking: BookingWithContext | null = await prisma.booking.findUnique({ where: { manageTokenHash: hashSessionToken(token) }, include: contextInclude });
  if (!booking) return null;
  for (let hop = 0; hop < 50 && booking.status === "rescheduled"; hop += 1) {
    const next: BookingWithContext | null = await prisma.booking.findFirst({
      where: { previousBookingId: booking.id },
      include: contextInclude,
      orderBy: { createdAt: "desc" },
    });
    if (!next) break;
    booking = next;
  }
  // The current booking decides: moving a meeting further out keeps its link.
  if (booking.tokenExpiresAt < new Date()) return null;
  const { meetingType, event, organizer, ...row } = booking;
  return { booking: row, meetingType, event, organizer };
}

const noticeText = (minutes: number) =>
  minutes % 1440 === 0 && minutes > 0
    ? `${minutes / 1440} day${minutes === 1440 ? "" : "s"}`
    : minutes % 60 === 0 && minutes > 0
      ? `${minutes / 60} hour${minutes === 60 ? "" : "s"}`
      : `${minutes} minutes`;

function tooLate(startUtc: Date, noticeMinutes: number, action: string): string | null {
  if (startUtc.getTime() <= Date.now()) return "This meeting has already started.";
  if (startUtc.getTime() - noticeMinutes * 60_000 >= Date.now()) return null;
  return `${action} closes ${noticeText(noticeMinutes)} before the meeting. Please contact your host directly.`;
}

type Actor = "guest" | "host";
type MailedResult = { eventStartUtc: string; meetingTypeName: string; guestEmailStatus: MailOutcome };

/** Moves a booking. Only the guest is held to the notice rules. */
async function move(
  current: { bookingId: string; meetingType: BookingWithContext["meetingType"]; organizer: { id: string; email: string } },
  startUtc: string,
  endUtc: string,
  actor: Actor,
  guestSide: { token?: string; timeZone?: string } = {},
): Promise<BookingOpResult<MailedResult>> {
  const { meetingType, organizer } = current;
  const slot = parseSlot(startUtc, endUtc);
  if (!slot) return { ok: false, code: "invalid", message: "That time slot is invalid." };
  const { stale } = await refreshStaleCalendars(organizer.id, { maxAgeMs: 2 * 60_000, budgetMs: 6_000 });

  const result = await prisma.$transaction(async (tx) => {
    await lockOrganizer(tx, organizer.id);
    // Read again under the lock: a second tab may have changed it meanwhile.
    const booking = await tx.booking.findUnique({ where: { id: current.bookingId } });
    if (!booking || !HOLDS_TIME.includes(booking.status)) {
      const message = booking?.status === "cancelled" ? "This booking was cancelled." : "This booking just changed. Reload the page.";
      return { ok: false as const, code: "invalid", message };
    }
    const late = tooLate(booking.eventStartUtc, actor === "guest" ? meetingType.rescheduleNoticeMinutes : 0, "Rescheduling");
    if (late) return { ok: false as const, code: "invalid", message: late };
    if (booking.eventStartUtc.getTime() === slot.startUtc.getTime()) {
      return { ok: false as const, code: "invalid", message: "That's the time you already have." };
    }
    const reserved = await reserve(tx, organizer, meetingType, slot, { replacing: { bookingId: booking.id, eventId: booking.eventId }, ignoreHolds: actor === "host" });
    if (!reserved.ok) return reserved;

    const event = await tx.calendarEvent.update({
      where: { id: booking.eventId },
      data: { ...slot, icsSequence: { increment: 1 } },
    });
    // The old row keeps the time it was made for.
    await tx.booking.update({ where: { id: booking.id }, data: { status: "rescheduled", linkOwed: false } });
    const { id: _id, createdAt: _created, updatedAt: _updated, ...copy } = booking;
    const next = await tx.booking.create({
      data: {
        ...copy,
        eventStartUtc: slot.startUtc,
        // The zone the guest chose the new time in is the one they are told it in.
        guestTimeZone: guestSide.timeZone && isTimeZone(guestSide.timeZone) ? guestSide.timeZone : booking.guestTimeZone,
        guestEmailStatus: "none",
        idempotencyKey: null,
        manageTokenHash: hashSessionToken(randomKey()), // the guest's link follows the chain
        tokenExpiresAt: tokenExpiry(slot.endUtc),
        previousBookingId: booking.id,
      },
    });
    if (booking.status === "confirmed") {
      await tx.meetingRecord.updateMany({ where: { calendarEventId: event.id }, data: { scheduledStartUtc: slot.startUtc, status: "scheduled" } });
      // Somebody may have tried the room and ended it. The same link has to open for the new time.
      await tx.meetingRoom.updateMany({ where: { meetingRecord: { calendarEventId: event.id }, status: "ended" }, data: { status: "reserved", endedAt: null } });
      await scheduleReminders(tx, event.id);
      await planGuestMessages(tx, next, event, meetingType);
      await queueConference(tx, event.id);
      await queuePush(tx, event);
    }
    await queueGuestMail(tx, next.id, event, booking.status === "confirmed" ? "reschedule" : "request");
    if (actor === "guest") await queueHostMail(tx, next, event, "host-moved");
    return { ok: true as const, booking: next, event, timeZone: reserved.policy.profile.timeZone };
  }, TX);
  if (!result.ok) return result;

  const { booking, event } = result;
  const confirmed = booking.status === "confirmed";
  if (confirmed) await carryOut(organizer.id, event);
  const [guestEmailStatus] = await Promise.all([
    mailGuest(booking.id, confirmed ? "reschedule" : "request", guestSide.token),
    actor === "guest" ? mailHost(booking.id, "host-moved") : undefined,
    actor === "guest" ? notifyOrganizer(organizer.id, event.id, `${booking.guestName} moved: ${meetingType.name}`, slot.startUtc, result.timeZone) : undefined,
    warnAboutStaleCalendars(organizer.id, event.id, stale).catch(() => undefined),
    writeAudit({ userId: organizer.id, action: "calendar.booking.reschedule", targetType: "booking", targetId: booking.id, metadata: { by: actor } }),
  ]);
  return { ok: true, data: { eventStartUtc: slot.startUtc.toISOString(), meetingTypeName: meetingType.name, guestEmailStatus } };
}

const askHost = (action: string, name: string) => ({ ok: false as const, code: "invalid", message: `This booking can't be ${action} here. Please contact ${name} directly.` });

export async function rescheduleBooking(token: string, newSlotStartUtc: string, newSlotEndUtc: string, timeZone?: string): Promise<BookingOpResult<MailedResult>> {
  const context = await getBookingByToken(token);
  if (!context) return INVALID_LINK;
  if (!context.meetingType.guestCanReschedule) return askHost("moved", context.organizer.name);
  return move({ bookingId: context.booking.id, meetingType: context.meetingType, organizer: context.organizer }, newSlotStartUtc, newSlotEndUtc, "guest", { token, timeZone });
}

/** Ends a booking and frees its time. The rows stay as history. */
async function end(
  current: { bookingId: string; meetingType: BookingWithContext["meetingType"]; organizer: { id: string } },
  actor: Actor,
  options: { reason?: string; declined?: boolean } = {},
): Promise<BookingOpResult<{ meetingTypeName: string; guestEmailStatus: MailOutcome }>> {
  const { meetingType, organizer } = current;
  const result = await prisma.$transaction(async (tx) => {
    await lockOrganizer(tx, organizer.id);
    const booking = await tx.booking.findUnique({ where: { id: current.bookingId } });
    if (!booking || !(options.declined ? ["pending"] : HOLDS_TIME).includes(booking.status)) {
      const message = booking?.status === "cancelled" ? "This booking is already cancelled." : "This booking just changed. Reload the page.";
      return { ok: false as const, code: "invalid", message };
    }
    const late = tooLate(booking.eventStartUtc, actor === "guest" ? meetingType.cancelNoticeMinutes : 0, "Cancelling");
    if (late) return { ok: false as const, code: "invalid", message: late };
    await tx.booking.update({
      where: { id: booking.id },
      data: { status: options.declined ? "declined" : "cancelled", cancelledBy: actor, cancelReason: options.reason ?? "", linkOwed: false },
    });
    const event = await tx.calendarEvent.update({
      where: { id: booking.eventId },
      data: { status: "cancelled", icsSequence: { increment: 1 } },
    });
    if (booking.status === "confirmed") {
      await tx.meetingRecord.updateMany({ where: { calendarEventId: event.id }, data: { status: "cancelled" } });
      await scheduleReminders(tx, event.id);
      await queueConference(tx, event.id);
      await queuePush(tx, event);
    }
    await queueGuestMail(tx, booking.id, event, options.declined ? "decline" : "cancel");
    if (actor === "guest") await queueHostMail(tx, booking, event, "host-cancelled");
    return { ok: true as const, booking, event };
  }, TX);
  if (!result.ok) return result;

  const { booking, event } = result;
  if (booking.status === "confirmed") await Promise.all([carryOut(organizer.id, event), closeCancelledRoom(event.id).catch(() => undefined)]);
  // Already ended: a failure from here on may not say otherwise.
  const timeZone = await getUserTimeZone(organizer.id).catch(() => "UTC");
  const [guestEmailStatus] = await Promise.all([
    mailGuest(booking.id, options.declined ? "decline" : "cancel"),
    actor === "guest" ? mailHost(booking.id, "host-cancelled") : undefined,
    actor === "guest" ? notifyOrganizer(organizer.id, null, `${booking.guestName} cancelled: ${meetingType.name}`, booking.eventStartUtc, timeZone) : undefined,
    writeAudit({ userId: organizer.id, action: options.declined ? "calendar.booking.decline" : "calendar.booking.cancel", targetType: "booking", targetId: booking.id, metadata: { by: actor } }),
  ]);
  return { ok: true, data: { meetingTypeName: meetingType.name, guestEmailStatus } };
}

export async function cancelBooking(token: string) {
  const context = await getBookingByToken(token);
  if (!context) return INVALID_LINK;
  if (!context.meetingType.guestCanCancel) return askHost("cancelled", context.organizer.name);
  return end({ bookingId: context.booking.id, meetingType: context.meetingType, organizer: context.organizer }, "guest");
}

/* ─── The host's side ─────────────────────────────────────────────────────── */

const GONE = { ok: false as const, code: "not-found", message: "Booking not found." };
const ownBooking = (userId: string, bookingId: string) => prisma.booking.findFirst({ where: { id: bookingId, organizerUserId: userId }, include: contextInclude });

export async function hostReschedule(userId: string, bookingId: string, startUtc: string, endUtc: string) {
  const booking = await ownBooking(userId, bookingId);
  return booking ? move({ bookingId, ...booking }, startUtc, endUtc, "host") : GONE;
}

export async function hostCancel(userId: string, bookingId: string, reason: string) {
  const booking = await ownBooking(userId, bookingId);
  return booking ? end({ bookingId, ...booking }, "host", { reason }) : GONE;
}

export async function declineBooking(userId: string, bookingId: string, reason: string) {
  const booking = await ownBooking(userId, bookingId);
  return booking ? end({ bookingId, ...booking }, "host", { reason, declined: true }) : GONE;
}

/** The request already holds its time, so yes needs no new availability check. */
/**
 * With `later`, the answer comes as soon as the booking is confirmed, and the
 * video link, the calendar and the guest's mail follow. All three are queued
 * with the confirmation, so they also happen if this server stops in between.
 */
export async function approveBooking(
  userId: string,
  bookingId: string,
  { later }: { later?: (work: () => Promise<void>) => void } = {},
): Promise<BookingOpResult<{ guestEmailStatus: MailOutcome | "queued" }>> {
  const result = await prisma.$transaction(async (tx) => {
    await lockOrganizer(tx, userId);
    const booking = await tx.booking.findFirst({ where: { id: bookingId, organizerUserId: userId }, include: { meetingType: { include: linkInclude(userId) } } });
    if (!booking) return GONE;
    if (booking.status !== "pending") return { ok: false as const, code: "invalid", message: "This request was already answered or withdrawn." };
    if (booking.eventStartUtc <= new Date()) return { ok: false as const, code: "invalid", message: "This time has passed." };
    await tx.booking.update({ where: { id: booking.id }, data: { status: "confirmed" } });
    const event = await tx.calendarEvent.update({ where: { id: booking.eventId }, data: { status: "confirmed", icsSequence: { increment: 1 } } });
    await confirmInside(tx, booking, event, booking.meetingType);
    await queueGuestMail(tx, booking.id, event, "confirm");
    return { ok: true as const, booking, event };
  }, TX);
  if (!result.ok) return result;
  const { booking, event } = result;
  const follow = async () => {
    await carryOut(userId, event);
    const [guestEmailStatus] = await Promise.all([
      mailGuest(booking.id, "confirm"),
      linkGuest(userId, event.id, booking.guestEmail, booking.guestName).catch(() => undefined),
    ]);
    return guestEmailStatus;
  };
  const audit = writeAudit({ userId, action: "calendar.booking.approve", targetType: "booking", targetId: booking.id });
  if (!later) {
    const [guestEmailStatus] = await Promise.all([follow(), audit]);
    return { ok: true, data: { guestEmailStatus } };
  }
  await audit;
  later(async () => {
    try {
      await follow();
      await tellIfNotMailed(userId, booking);
    } catch (error) {
      console.error("[booking] after confirming", error instanceof Error ? error.message : error);
    }
  });
  return { ok: true, data: { guestEmailStatus: "queued" } };
}

const NOT_MAILED: Record<string, string> = {
  sample: "Only a sample mailbox is connected.",
  "no-account": "No mailbox is connected.",
  unconfirmed: "It's unclear if the confirmation was sent.",
  queued: "The confirmation couldn't be sent yet. We'll try again.",
};

/** The host has moved on by now, so a confirmation that didn't go out is news. */
async function tellIfNotMailed(userId: string, booking: { id: string; guestName: string }): Promise<void> {
  const mail = await prisma.bookingMessage.findFirst({ where: { bookingId: booking.id, kind: "confirm" }, orderBy: { createdAt: "desc" }, select: { status: true, attempts: true } });
  // Not tried yet means that another run has it in hand.
  if (!mail || mail.status === "sent" || mail.status === "skipped" || mail.attempts === 0) return;
  await prisma.notification.create({
    data: {
      userId,
      kind: "calendar",
      title: `${booking.guestName} was not emailed`,
      body: `The booking is confirmed. ${NOT_MAILED[mail.status] ?? "The confirmation couldn't be sent."} Tell them yourself.`,
      href: "/calendar/scheduling?tab=bookings",
    },
  });
}

/** Requests nobody answered before their time. */
export async function expireRequests(userId?: string): Promise<number> {
  const old = await prisma.booking.findMany({
    where: { status: "pending", eventStartUtc: { lte: new Date() }, ...(userId ? { organizerUserId: userId } : {}) },
    select: { id: true, eventId: true },
    take: 100,
  });
  let expired = 0;
  for (const { id, eventId } of old) {
    const done = await prisma.$transaction(async (tx) => {
      const claimed = await tx.booking.updateMany({ where: { id, status: "pending" }, data: { status: "expired" } });
      if (claimed.count === 1) await tx.calendarEvent.update({ where: { id: eventId }, data: { status: "cancelled" } });
      return claimed.count === 1;
    });
    if (!done) continue;
    await mailGuest(id, "decline");
    expired += 1;
  }
  return expired;
}

/** For changes the organizer makes in the calendar. */
export async function emailBookingGuest(eventId: string, kind: "reschedule" | "cancel"): Promise<MailOutcome> {
  const booking = await prisma.booking.findFirst({
    where: { eventId, status: kind === "cancel" ? "cancelled" : "confirmed" },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  return booking ? mailGuest(booking.id, kind) : "failed";
}
