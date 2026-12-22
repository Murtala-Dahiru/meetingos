/**
 * Public booking service (Part 5) — profiles, slot computation, and the
 * transactional booking confirmation. Availability shown to a guest is a
 * preview; the reservation revalidates inside a database transaction, so
 * two guests racing for the final slot produce exactly one booking.
 *
 * Manage tokens are random values stored only as SHA-256 hashes and expire;
 * public responses expose slot grids only — never private event titles,
 * attendees, or calendar details.
 */

import { prisma } from "@/lib/server/db";
import { hashSessionToken, randomKey } from "@/lib/server/crypto";
import { writeAudit } from "@/lib/server/audit";
import { validateEmail } from "@/lib/validation";
import { MEETING_KINDS, type MeetingKind } from "@/lib/calendar/model";
import { computeSlots, isSlotAvailable, type AvailabilityRuleData } from "@/lib/server/availability/engine";
import { loadBusyIntervals } from "@/lib/server/calendar/busy";
import { getOrgId, ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { formatInZone } from "@/lib/calendar/tz";
import { sendDraft } from "@/lib/server/inbox/operations";

const TOKEN_DAYS = 30;

export interface PublicMeetingType {
  id: string;
  slug: string;
  name: string;
  description: string;
  durationMinutes: number;
  location: string;
  colorToken: string;
  sortOrder: number;
}

export interface PublicBookingProfile {
  slug: string;
  name: string;
  title: string;
  heading: string;
  bio: string;
  organizationName: string | null;
  showOrganization: boolean;
  timeZone: string;
  meetingTypes: PublicMeetingType[];
}

export type BookingOpResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string };

function kindForSlug(slug: string): MeetingKind {
  const normalized = slug.replace(/-/g, "-");
  const match = MEETING_KINDS.find((kind) => kind === normalized || normalized.startsWith(kind));
  return (match as MeetingKind) ?? "custom";
}

/** The public booking profile — only user-configured public fields. */
export async function getPublicBookingProfile(slug: string): Promise<PublicBookingProfile | null> {
  const preference = await prisma.schedulingPreference.findUnique({
    where: { bookingSlug: slug },
    include: { user: { include: { memberships: { include: { organization: true } } } } },
  });
  if (!preference) return null;

  const meetingTypes = await prisma.meetingType.findMany({
    where: { userId: preference.userId, isActive: true },
    orderBy: { sortOrder: "asc" },
  });

  const membership = preference.user.memberships[0];
  return {
    slug: preference.bookingSlug,
    name: preference.user.name,
    title: preference.bookingTitle || preference.user.name,
    heading: preference.bookingHeading,
    bio: preference.bookingBio,
    organizationName: membership?.organization.name ?? null,
    showOrganization: preference.showOrganization,
    timeZone: preference.timeZone,
    meetingTypes: meetingTypes.map((type) => ({
      id: type.id,
      slug: type.slug,
      name: type.name,
      description: type.description,
      durationMinutes: type.durationMinutes,
      location: type.location,
      colorToken: type.colorToken,
      sortOrder: type.sortOrder,
    })),
  };
}

async function loadAvailabilityContext(
  userId: string,
  profileId: string | null,
  durationMinutes: number,
  days: number,
) {
  const preference = await ensureSchedulingPreference(userId);
  const profile = profileId
    ? await prisma.availabilityProfile.findUnique({ where: { id: profileId }, include: { rules: true } })
    : null;
  const effectiveProfile = {
    timeZone: profile?.timeZone ?? preference.timeZone,
    bufferBeforeMinutes: profile?.bufferBeforeMinutes ?? 0,
    bufferAfterMinutes: profile?.bufferAfterMinutes ?? 0,
    minimumNoticeHours: profile?.minimumNoticeHours ?? 2,
    maximumAdvanceDays: Math.min(profile?.maximumAdvanceDays ?? 30, days),
    dailyBookingLimit: profile?.dailyBookingLimit ?? null,
  };
  const rules: AvailabilityRuleData[] = (profile?.rules ?? []).map((rule) => ({
    weekday: rule.weekday,
    startMinute: rule.startMinute,
    endMinute: rule.endMinute,
  }));
  const exceptions = await prisma.availabilityException.findMany({ where: { userId } });
  return {
    profile: effectiveProfile,
    rules,
    exceptions: exceptions.map((exception) => ({
      kind: exception.kind as "busy" | "free" | "holiday" | "time-off",
      startUtc: exception.startUtc,
      endUtc: exception.endUtc,
      title: exception.title,
    })),
    durationMinutes,
    days,
  };
}

/** Slots shown on the public page (a preview; the booking revalidates). */
export async function getBookingSlots(
  slug: string,
  meetingTypeSlug: string,
  days = 14,
): Promise<
  BookingOpResult<{
    organizerTimeZone: string;
    durationMinutes: number;
    days: { dayKey: string; slots: { startUtc: string; endUtc: string }[] }[];
    questions: { id: string; label: string; required: boolean; kind: string }[];
  }>
> {
  const preference = await prisma.schedulingPreference.findUnique({ where: { bookingSlug: slug } });
  if (!preference) return { ok: false, code: "not-found", message: "Booking page not found." };
  const meetingType = await prisma.meetingType.findUnique({
    where: { userId_slug: { userId: preference.userId, slug: meetingTypeSlug } },
  });
  if (!meetingType || !meetingType.isActive) {
    return { ok: false, code: "not-found", message: "Meeting type not found." };
  }

  const now = new Date();
  const context = await loadAvailabilityContext(
    preference.userId,
    meetingType.availabilityProfileId,
    meetingType.durationMinutes,
    days,
  );
  const busy = await loadBusyIntervals(
    prisma,
    preference.userId,
    now,
    new Date(now.getTime() + days * 86_400_000),
  );
  const bookingStarts = await prisma.booking.findMany({
    where: {
      organizerUserId: preference.userId,
      status: "confirmed",
      eventStartUtc: { gte: now },
    },
    select: { eventStartUtc: true },
  });

  const slots = computeSlots({
    profile: context.profile,
    rules: context.rules,
    exceptions: context.exceptions,
    busy: busy.map((interval) => ({ ...interval, showAs: "busy" as const })),
    existingBookingStarts: bookingStarts.map((booking) => booking.eventStartUtc),
    durationMinutes: meetingType.durationMinutes,
    nowUtc: now,
    days,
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
      organizerTimeZone: context.profile.timeZone,
      durationMinutes: meetingType.durationMinutes,
      days: [...byDay.entries()].map(([dayKey, daySlots]) => ({ dayKey, slots: daySlots })),
      questions: JSON.parse(meetingType.questionsJson) as { id: string; label: string; required: boolean; kind: string }[],
    },
  };
}

export interface BookingInput {
  meetingTypeSlug: string;
  slotStartUtc: string;
  slotEndUtc: string;
  guestName: string;
  guestEmail: string;
  guestTimeZone: string;
  answers: { questionId: string; answer: string }[];
}

/**
 * Confirms a reservation. Everything is revalidated inside one interactive
 * transaction: availability rules, busy intervals (with buffers), daily
 * limits, and duplicate bookings. Only when all checks pass does the event
 * and booking row commit — concurrent racers lose cleanly.
 */
export async function bookSlot(
  slug: string,
  input: BookingInput,
): Promise<
  BookingOpResult<{
    bookingId: string;
    eventStartUtc: string;
    manageToken: string;
    meetingTypeName: string;
    organizerName: string;
    organizerTimeZone: string;
  }>
> {
  const guestEmail = input.guestEmail.trim().toLowerCase();
  const guestName = input.guestName.trim();
  if (guestName.length < 1 || guestName.length > 120) {
    return { ok: false, code: "invalid", message: "Please enter your name." };
  }
  if (validateEmail(guestEmail) !== null) {
    return { ok: false, code: "invalid", message: "Please enter a valid email address." };
  }
  const slotStart = new Date(input.slotStartUtc);
  const slotEnd = new Date(input.slotEndUtc);
  if (Number.isNaN(slotStart.getTime()) || Number.isNaN(slotEnd.getTime()) || slotEnd <= slotStart) {
    return { ok: false, code: "invalid", message: "That time slot is invalid." };
  }

  const preference = await prisma.schedulingPreference.findUnique({ where: { bookingSlug: slug } });
  if (!preference) return { ok: false, code: "not-found", message: "Booking page not found." };
  const organizerId = preference.userId;
  const meetingType = await prisma.meetingType.findUnique({
    where: { userId_slug: { userId: organizerId, slug: input.meetingTypeSlug } },
  });
  if (!meetingType || !meetingType.isActive) {
    return { ok: false, code: "not-found", message: "Meeting type not found." };
  }

  // Required booking questions must be answered.
  const questions = JSON.parse(meetingType.questionsJson) as { id: string; label: string; required: boolean }[];
  for (const question of questions) {
    if (question.required && !(input.answers.find((answer) => answer.questionId === question.id)?.answer ?? "").trim()) {
      return { ok: false, code: "invalid", message: `Please answer: ${question.label}` };
    }
  }

  const context = await loadAvailabilityContext(
    organizerId,
    meetingType.availabilityProfileId,
    meetingType.durationMinutes,
    14,
  );

  const orgId = await getOrgId(organizerId);
  if (!orgId) return { ok: false, code: "invalid", message: "The organizer has no active workspace." };

  const manageToken = randomKey();
  const tokenHash = hashSessionToken(manageToken);

  const result = await prisma.$transaction(async (tx) => {
    // Serialize bookings per organizer for the length of this transaction.
    // Postgres runs READ COMMITTED, so two concurrent check-then-insert
    // transactions could both pass revalidation and double-book the slot.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'booking:' + organizerId}))`;
    const now = new Date();

    // Duplicate guard: same guest, same start, confirmed or recent.
    const duplicate = await tx.booking.findFirst({
      where: {
        organizerUserId: organizerId,
        guestEmail,
        eventStartUtc: slotStart,
        status: { in: ["confirmed", "rescheduled"] },
      },
      select: { id: true },
    });
    if (duplicate) {
      return { ok: false as const, code: "duplicate", message: "You already have a booking at this time." };
    }

    // Live revalidation: rules, exceptions, busy with buffers, limits.
    const busy = await loadBusyIntervals(tx, organizerId, slotStart, slotEnd);
    const confirmedBookings = await tx.booking.findMany({
      where: { organizerUserId: organizerId, status: "confirmed" },
      select: { eventStartUtc: true },
    });
    const exceptions = await tx.availabilityException.findMany({ where: { userId: organizerId } });
    const rules = context.rules;
    const availability = isSlotAvailable(
      { startUtc: slotStart, endUtc: slotEnd },
      {
        profile: context.profile,
        rules,
        exceptions: exceptions.map((exception) => ({
          kind: exception.kind as "busy" | "free" | "holiday" | "time-off",
          startUtc: exception.startUtc,
          endUtc: exception.endUtc,
        })),
        busy: busy.map((interval) => ({ ...interval, showAs: "busy" as const })),
        existingBookingStarts: confirmedBookings.map((booking) => booking.eventStartUtc),
        durationMinutes: meetingType.durationMinutes,
        nowUtc: now,
      },
    );
    if (!availability.ok) {
      return { ok: false as const, code: "conflict", message: `That time is no longer available — ${availability.reason}.` };
    }

    const organizer = await tx.user.findUnique({ where: { id: organizerId } });
    if (!organizer) return { ok: false as const, code: "not-found", message: "Organizer not found." };

    const event = await tx.calendarEvent.create({
      data: {
        orgId,
        ownerUserId: organizerId,
        calendarId: null,
        provider: "meetingos",
        title: `${meetingType.name} — ${guestName}`,
        description: [
          `Booked via your public booking page (${meetingType.slug}).`,
          guestName ? `Guest: ${guestName} <${guestEmail}>` : "",
          ...input.answers
            .filter((answer) => answer.answer.trim())
            .map((answer) => {
              const question = questions.find((q) => q.id === answer.questionId);
              return `${question?.label ?? answer.questionId}: ${answer.answer.trim().slice(0, 500)}`;
            }),
        ]
          .filter(Boolean)
          .join("\n"),
        location: meetingType.location,
        meetingKind: kindForSlug(meetingType.slug),
        videoProvider: (meetingType.videoProvider as "none") ?? "none",
        startUtc: slotStart,
        endUtc: slotEnd,
        timeZone: context.profile.timeZone,
        showAs: "busy",
        status: "confirmed",
        source: "booking",
      },
    });
    await tx.eventParticipant.createMany({
      data: [
        {
          eventId: event.id,
          emailAddress: organizer.email,
          name: organizer.name,
          role: "organizer",
          rsvp: "accepted",
          rsvpSource: "meetingos",
          rsvpAt: now,
        },
        {
          eventId: event.id,
          emailAddress: guestEmail,
          name: guestName,
          role: "required",
          rsvp: "accepted",
          rsvpSource: "meetingos",
          rsvpAt: now,
        },
      ],
    });
    await tx.eventReminder.create({
      data: {
        userId: organizerId,
        eventId: event.id,
        kind: "minutes-before",
        minutesBefore: 30,
        dueAt: new Date(slotStart.getTime() - 30 * 60_000),
      },
    });
    const booking = await tx.booking.create({
      data: {
        orgId,
        organizerUserId: organizerId,
        meetingTypeId: meetingType.id,
        eventId: event.id,
        eventStartUtc: slotStart,
        guestName,
        guestEmail,
        guestTimeZone: input.guestTimeZone,
        responsesJson: JSON.stringify(
          input.answers
            .filter((answer) => answer.answer.trim())
            .map((answer) => ({
              questionId: answer.questionId,
              label: questions.find((q) => q.id === answer.questionId)?.label ?? answer.questionId,
              answer: answer.answer.trim().slice(0, 500),
            })),
        ),
        status: "confirmed",
        manageTokenHash: tokenHash,
        tokenExpiresAt: new Date(now.getTime() + TOKEN_DAYS * 86_400_000),
      },
    });
    await tx.meetingRecord.create({
      data: {
        userId: organizerId,
        organizationId: orgId,
        calendarEventId: event.id,
        title: event.title,
        purpose: meetingType.description || "Booked meeting",
        scheduledStartUtc: slotStart,
        agendaJson: "[]",
        source: "calendar",
      },
    });
    return { ok: true as const, booking, event };
  });

  if (!result.ok) return result;

  await writeAudit({
    userId: organizerId,
    action: "calendar.booking.create",
    targetType: "booking",
    targetId: result.booking.id,
    metadata: { meetingType: meetingType.slug, guestEmailHashLength: guestEmail.length },
  });
  await prisma.notification.create({
    data: {
      userId: organizerId,
      kind: "calendar",
      title: `New booking: ${meetingType.name} with ${guestName}`,
      body: formatInZone(slotStart, context.profile.timeZone, { dateStyle: "medium", timeStyle: "short" }),
      href: `/calendar?event=${result.event.id}`,
    },
  });
  await sendBookingEmail("confirm", result.booking.id, manageToken).catch(() => undefined);

  return {
    ok: true,
    data: {
      bookingId: result.booking.id,
      eventStartUtc: slotStart.toISOString(),
      manageToken,
      meetingTypeName: meetingType.name,
      organizerName: preference.bookingTitle || "Your host",
      organizerTimeZone: context.profile.timeZone,
    },
  };
}

function contextProfileWindow(): number {
  return 14;
}
void contextProfileWindow;

/** Booking data for a manage token (follows reschedule chains). */
export async function getBookingByToken(token: string) {
  const tokenHash = hashSessionToken(token);
  const initial = await prisma.booking.findUnique({ where: { manageTokenHash: tokenHash } });
  if (!initial || initial.tokenExpiresAt < new Date()) return null;

  // Follow the chain to the active booking after reschedules.
  let booking = initial;
  for (let hop = 0; hop < 8; hop += 1) {
    if (booking.status !== "rescheduled") break;
    const next: typeof initial | null = await prisma.booking.findFirst({
      where: { previousBookingId: booking.id, status: "confirmed" },
    });
    if (!next) break;
    booking = next;
  }

  const [meetingType, event] = await Promise.all([
    prisma.meetingType.findUnique({ where: { id: booking.meetingTypeId } }),
    prisma.calendarEvent.findUnique({ where: { id: booking.eventId } }),
  ]);
  if (!meetingType || !event) return null;
  return {
    booking,
    meetingType,
    event,
    organizer: await prisma.user.findUnique({ where: { id: booking.organizerUserId } }),
  };
}

/** Reschedules through a manage token — same transactional revalidation. */
export async function rescheduleBooking(
  token: string,
  newSlotStartUtc: string,
  newSlotEndUtc: string,
): Promise<BookingOpResult<{ eventStartUtc: string; meetingTypeName: string }>> {
  const context = await getBookingByToken(token);
  if (!context) return { ok: false, code: "not-found", message: "This booking link is invalid or has expired." };
  const { booking, meetingType } = context;
  if (booking.status === "cancelled") {
    return { ok: false, code: "invalid", message: "This booking was cancelled." };
  }

  const slotStart = new Date(newSlotStartUtc);
  const slotEnd = new Date(newSlotEndUtc);
  if (Number.isNaN(slotStart.getTime()) || slotEnd <= slotStart) {
    return { ok: false, code: "invalid", message: "That time slot is invalid." };
  }

  // Policy: rescheduling closes N minutes before the current start.
  const noticeMs = meetingType.rescheduleNoticeMinutes * 60_000;
  if (booking.eventStartUtc.getTime() - noticeMs < Date.now()) {
    return {
      ok: false,
      code: "invalid",
      message: `Rescheduling requires ${meetingType.rescheduleNoticeMinutes} minutes' notice — cancel instead if needed.`,
    };
  }

  const preference = await ensureSchedulingPreference(booking.organizerUserId);
  const availabilityContext = await loadAvailabilityContext(
    booking.organizerUserId,
    meetingType.availabilityProfileId,
    meetingType.durationMinutes,
    30,
  );

  const result = await prisma.$transaction(async (tx) => {
    // Serialize bookings per organizer for the length of this transaction.
    // Postgres runs READ COMMITTED, so two concurrent check-then-insert
    // transactions could both pass revalidation and double-book the slot.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'booking:' + booking.organizerUserId}))`;
    const now = new Date();
    const busy = await loadBusyIntervals(tx, booking.organizerUserId, slotStart, slotEnd, [booking.eventId]);
    const confirmedBookings = await tx.booking.findMany({
      where: { organizerUserId: booking.organizerUserId, status: "confirmed" },
      select: { eventStartUtc: true },
    });
    const exceptions = await tx.availabilityException.findMany({ where: { userId: booking.organizerUserId } });
    const availability = isSlotAvailable(
      { startUtc: slotStart, endUtc: slotEnd },
      {
        profile: availabilityContext.profile,
        rules: availabilityContext.rules,
        exceptions: exceptions.map((exception) => ({
          kind: exception.kind as "busy" | "free" | "holiday" | "time-off",
          startUtc: exception.startUtc,
          endUtc: exception.endUtc,
        })),
        busy: busy.map((interval) => ({ ...interval, showAs: "busy" as const })),
        existingBookingStarts: confirmedBookings
          .filter((existing) => existing.eventStartUtc.getTime() !== booking.eventStartUtc.getTime())
          .map((existing) => existing.eventStartUtc),
        durationMinutes: meetingType.durationMinutes,
        nowUtc: now,
      },
    );
    if (!availability.ok) {
      return { ok: false as const, code: "conflict", message: `That time is not available — ${availability.reason}.` };
    }

    await tx.calendarEvent.update({
      where: { id: booking.eventId },
      data: { startUtc: slotStart, endUtc: slotEnd },
    });
    await tx.eventReminder.updateMany({
      where: { eventId: booking.eventId },
      data: { dueAt: new Date(slotStart.getTime() - 30 * 60_000), deliveredAt: null },
    });
    await tx.booking.update({
      where: { id: booking.id },
      data: { status: "rescheduled", eventStartUtc: slotStart },
    });
    const chained = await tx.booking.create({
      data: {
        orgId: booking.orgId,
        organizerUserId: booking.organizerUserId,
        meetingTypeId: meetingType.id,
        eventId: booking.eventId,
        eventStartUtc: slotStart,
        guestName: booking.guestName,
        guestEmail: booking.guestEmail,
        guestTimeZone: booking.guestTimeZone,
        responsesJson: booking.responsesJson,
        status: "confirmed",
        manageTokenHash: hashSessionToken(randomKey()), // new token; old link follows the chain
        tokenExpiresAt: new Date(now.getTime() + TOKEN_DAYS * 86_400_000),
        previousBookingId: booking.id,
      },
    });
    return { ok: true as const, chained };
  });

  if (!result.ok) return result;

  await writeAudit({
    userId: booking.organizerUserId,
    action: "calendar.booking.reschedule",
    targetType: "booking",
    targetId: booking.id,
    metadata: { newStart: slotStart.toISOString() },
  });
  await prisma.notification.create({
    data: {
      userId: booking.organizerUserId,
      kind: "calendar",
      title: `Rescheduled: ${meetingType.name} with ${booking.guestName}`,
      body: formatInZone(slotStart, preference.timeZone, { dateStyle: "medium", timeStyle: "short" }),
      href: `/calendar?event=${booking.eventId}`,
    },
  });
  await sendBookingEmail("reschedule", result.chained.id, token).catch(() => undefined);

  return { ok: true, data: { eventStartUtc: slotStart.toISOString(), meetingTypeName: meetingType.name } };
}

/** Cancels through a manage token, respecting the notice policy. */
export async function cancelBooking(token: string): Promise<BookingOpResult<{ meetingTypeName: string }>> {
  const context = await getBookingByToken(token);
  if (!context) return { ok: false, code: "not-found", message: "This booking link is invalid or has expired." };
  const { booking, meetingType } = context;
  if (booking.status === "cancelled") {
    return { ok: false, code: "invalid", message: "This booking is already cancelled." };
  }

  const noticeMs = meetingType.cancelNoticeMinutes * 60_000;
  if (booking.eventStartUtc.getTime() - noticeMs < Date.now()) {
    return {
      ok: false,
      code: "invalid",
      message: `Cancellation requires ${meetingType.cancelNoticeMinutes} minutes' notice. Contact your host directly.`,
    };
  }

  await prisma.$transaction(async (tx) => {
    await tx.booking.update({ where: { id: booking.id }, data: { status: "cancelled" } });
    await tx.calendarEvent.update({
      where: { id: booking.eventId },
      data: { status: "cancelled" },
    });
    await tx.eventReminder.deleteMany({ where: { eventId: booking.eventId } });
    await tx.meetingRecord.updateMany({
      where: { calendarEventId: booking.eventId },
      data: { status: "cancelled" },
    });
  });

  await writeAudit({
    userId: booking.organizerUserId,
    action: "calendar.booking.cancel",
    targetType: "booking",
    targetId: booking.id,
    metadata: {},
  });
  await prisma.notification.create({
    data: {
      userId: booking.organizerUserId,
      kind: "calendar",
      title: `Cancelled: ${meetingType.name} with ${booking.guestName}`,
      href: `/calendar`,
    },
  });
  await sendBookingEmail("cancel", booking.id).catch(() => undefined);

  return { ok: true, data: { meetingTypeName: meetingType.name } };
}

/* ─── Guest emails (real, through the organizer's connected account) ─────── */

async function sendBookingEmail(
  kind: "confirm" | "reschedule" | "cancel",
  bookingId: string,
  manageToken?: string,
): Promise<void> {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: { meetingType: true, event: true },
  });
  if (!booking) return;
  const account = await prisma.connectedAccount.findFirst({
    where: { userId: booking.organizerUserId, status: { not: "disconnected" } },
  });
  if (!account) return; // honestly skipped — surfaced in the organizer UI

  const organizer = await prisma.user.findUnique({ where: { id: booking.organizerUserId } });
  const preference = await ensureSchedulingPreference(booking.organizerUserId);
  const when = formatInZone(booking.eventStartUtc, preference.timeZone, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const manageUrl = manageToken ? `\nManage this booking: /book/manage?token=${manageToken}\n` : "";
  const subjects: Record<typeof kind, string> = {
    confirm: `Confirmed: ${booking.meetingType.name} with ${organizer?.name ?? "your host"}`,
    reschedule: `Rescheduled: ${booking.meetingType.name}`,
    cancel: `Cancelled: ${booking.meetingType.name}`,
  };
  const body = [
    kind === "cancel"
      ? `Your ${booking.meetingType.name} has been cancelled.`
      : `${kind === "confirm" ? "You're booked" : "Your booking moved"}. Details:`,
    "",
    `What: ${booking.meetingType.name} (${booking.meetingType.durationMinutes} minutes)`,
    `When: ${when}`,
    booking.meetingType.location ? `Where: ${booking.meetingType.location}` : "",
    manageUrl,
    booking.meetingType.confirmationMessage,
    "",
    "— Sent by MeetingOS",
  ]
    .filter((line) => line !== "")
    .join("\n");

  const draft = await prisma.draft.create({
    data: {
      userId: booking.organizerUserId,
      connectedAccountId: account.id,
      composeKind: "to",
      toAddresses: JSON.stringify([booking.guestEmail]),
      subject: subjects[kind],
      bodyPlain: body,
      state: "draft",
      sendKey: `booking-${booking.id}-${kind}-${randomKey(6)}`,
    },
  });
  await sendDraft(booking.organizerUserId, draft.id);
}
