import type { Prisma } from "@prisma/client";
import { MEETING_KINDS } from "@/lib/calendar/model";
import { appUrl, parseReminderMinutes } from "@/lib/server/calendar/context";
import { buildIcs, icsInputFor } from "@/lib/server/calendar/ics";
import { describeWhen } from "@/lib/server/calendar/invitations";
import { mailAccountFor, sendCalendarMail, type MailOutcome } from "@/lib/server/calendar/mail";
import { startsLabel } from "@/lib/server/calendar/reminders";
import { linkToken } from "@/lib/server/calendar/tokens";
import { prisma } from "@/lib/server/db";
import { meetUrl } from "@/lib/server/meetings/guest-access";
import { mailServiceReady, sendServiceMail } from "@/lib/server/mail/service";
import { livekitConfigured } from "@/lib/server/meetings/livekit";

/**
 * Mail about bookings. Each one is a row that says when it is due and how it
 * went: "sent" means a mail provider accepted it. Failed mail is tried again;
 * mail that no longer makes sense is skipped, not sent late.
 *
 * Guests hear from the host's own mailbox, or from the app's mail service when
 * the host has none. Hosts hear only from the mail service, and always from
 * their notifications.
 */

export type GuestMail = "request" | "confirm" | "reschedule" | "cancel" | "decline" | "link" | "reminder" | "follow-up" | "rebook";
export type HostMail = "host-booked" | "host-request" | "host-moved" | "host-cancelled";
type AnyMail = GuestMail | HostMail;
const isHostMail = (kind: AnyMail): kind is HostMail => kind.startsWith("host-");

const RETRY_MIN = [2, 10, 30, 120, 360];
const LEASE_MS = 3 * 60_000;
const FOLLOW_UP_DELAY_MS = 60 * 60_000;
/** Whoever queued the mail sends it. After this long the regular run does. */
const HEAD_START_MS = 60_000;

const include = {
  meetingType: true,
  organizer: { select: { id: true, name: true, email: true, schedulingPreference: { select: { bookingSlug: true, timeZone: true, bookingEmails: true } } } },
  event: { include: { participants: true, exceptions: true, meetingRecord: { select: { id: true } } } },
} satisfies Prisma.BookingInclude;
type BookingForMail = Prisma.BookingGetPayload<{ include: typeof include }>;

export const manageTokenOf = (seed: string) => linkToken("booking-manage", seed);

/** For the host, who has an account. */
export function joinUrlFor(event: { videoProvider: string; videoUrl: string | null; meetingRecord: { id: string } | null }): string | null {
  if (event.videoProvider === "meetingos") {
    return event.meetingRecord && livekitConfigured() ? appUrl(`/meetings/join/${event.meetingRecord.id}`) : null;
  }
  return event.videoUrl;
}

/** For the guest: the meeting's own link, which needs no account and which the host can take back. */
export async function guestJoinUrlFor(event: Parameters<typeof joinUrlFor>[0]): Promise<string | null> {
  if (event.videoProvider !== "meetingos") return joinUrlFor(event);
  return event.meetingRecord && livekitConfigured() ? meetUrl(event.meetingRecord.id) : null;
}

/**
 * There is no link yet, but one will come: Zoom's from the queue, Meet's and
 * Teams' from the calendar the event is written to. A room this server can't
 * provide is not promised to anyone.
 */
export const linkPending = (event: Parameters<typeof joinUrlFor>[0] & { calendarId: string | null }) =>
  joinUrlFor(event) === null && (event.videoProvider === "zoom" || (event.calendarId !== null && ["google-meet", "teams"].includes(event.videoProvider)));

async function guestIcs(booking: BookingForMail, method?: "REQUEST" | "CANCEL"): Promise<string> {
  const { event, meetingType } = booking;
  return buildIcs(
    icsInputFor(
      { ...event, title: `${meetingType.name} with ${booking.organizer.name}`, description: meetingType.confirmationMessage },
      { method, url: await guestJoinUrlFor(event), attendee: booking.guestEmail },
    ),
  );
}

/** Calendar file for the guest, in their wording and without private notes. */
export async function getGuestIcs(eventId: string): Promise<string | null> {
  const booking = await prisma.booking.findFirst({
    where: { eventId, status: { notIn: ["pending", "declined", "expired"] }, event: { deletedAt: null } },
    orderBy: { createdAt: "desc" },
    include,
  });
  return booking ? guestIcs(booking) : null;
}

async function compose(booking: BookingForMail, kind: GuestMail, fallbackToken?: string) {
  const { event, meetingType, organizer } = booking;
  const name = `${meetingType.name} with ${organizer.name}`;
  const joinUrl = await guestJoinUrlFor(event);
  const token = booking.manageSeed ? manageTokenOf(booking.manageSeed) : fallbackToken;
  const manageUrl = token ? appUrl(`/book/manage?token=${token}`) : null;
  const bookAgain = organizer.schedulingPreference ? appUrl(`/book/${organizer.schedulingPreference.bookingSlug}/${meetingType.slug}`) : null;
  const when = `When: ${describeWhen(event.startUtc, event.endUtc, booking.guestTimeZone, false)}`;
  const where = meetingType.location ? `Where: ${meetingType.location}` : null;
  const join = joinUrl ? `Join: ${joinUrl}` : linkPending(event) ? "Join: the video link isn't ready yet. We'll send it in a separate email." : null;
  const can = [meetingType.guestCanReschedule ? "reschedule" : null, meetingType.guestCanCancel ? "cancel" : null].filter(Boolean).join(" or ");
  const change = manageUrl ? `\n${can ? can[0]!.toUpperCase() + can.slice(1) : "See your booking"}:\n${manageUrl}` : null;
  const again = bookAgain && meetingType.isActive && !meetingType.archivedAt ? `\nChoose another time:\n${bookAgain}` : null;
  const reason = booking.cancelReason ? `\nFrom ${organizer.name}: ${booking.cancelReason}` : null;
  switch (kind) {
    case "request":
      return { subject: `Request sent: ${name}`, lines: [`${organizer.name} has been asked to confirm your ${meetingType.name}. The time is held for you until they answer.`, "", when, manageUrl ? `\nWithdraw or change your request:\n${manageUrl}` : null] };
    case "confirm":
      return { subject: `Confirmed: ${name}`, ics: "REQUEST" as const, lines: [`You're booked: ${name}.`, "", when, where, join, meetingType.confirmationMessage ? `\n${meetingType.confirmationMessage}` : null, change] };
    case "reschedule":
      return { subject: `New time: ${name}`, ics: "REQUEST" as const, lines: [`Your ${name} has a new time.`, "", when, where, join, change ?? "\nTo change it again, use the link in your confirmation email."] };
    case "link":
      return { subject: `Video link: ${name}`, ics: "REQUEST" as const, lines: [`Here is the link for your ${name}.`, "", when, join, change] };
    case "reminder":
      return { subject: `Reminder: ${name}`, lines: [`Your ${name} ${startsLabel(event.startUtc, new Date())}.`, "", when, where, join, change] };
    case "cancel":
      return { subject: `Cancelled: ${name}`, ics: "CANCEL" as const, lines: [`Your ${name} is cancelled.`, "", when, booking.cancelledBy === "host" ? reason : null, again] };
    case "decline":
      return { subject: `Not confirmed: ${name}`, lines: [`${organizer.name} couldn't confirm your ${meetingType.name}.`, "", when, reason, again] };
    case "follow-up":
      return { subject: `Thank you: ${name}`, lines: [meetingType.followUpMessage] };
    case "rebook":
      return { subject: `We missed you: ${name}`, lines: [`We didn't manage to meet for your ${name}.`, "", when, again] };
  }
}

function composeForHost(booking: BookingForMail, kind: HostMail) {
  const { event, meetingType, organizer } = booking;
  const headline = {
    "host-booked": `${booking.guestName} booked ${meetingType.name}`,
    "host-request": `${booking.guestName} asks for ${meetingType.name}`,
    "host-moved": `${booking.guestName} moved ${meetingType.name}`,
    "host-cancelled": `${booking.guestName} cancelled ${meetingType.name}`,
  }[kind];
  const answers = (JSON.parse(booking.responsesJson) as { label: string; answer: string }[]).map((item) => `${item.label}\n${item.answer}\n`);
  const joinUrl = joinUrlFor(event);
  return {
    subject: headline,
    lines: [
      `${headline}.`,
      "",
      `When: ${describeWhen(event.startUtc, event.endUtc, organizer.schedulingPreference?.timeZone ?? "UTC", false)}`,
      `Guest: ${booking.guestName}, ${booking.guestEmail}`,
      kind !== "host-cancelled" && kind !== "host-request" && joinUrl ? `Join: ${joinUrl}` : null,
      kind === "host-booked" || kind === "host-request" ? `\n${answers.join("\n")}`.trimEnd() : null,
      kind === "host-request" ? "\nThe time is held until you answer:" : "\nSee the booking:",
      appUrl(`/calendar/scheduling?tab=bookings&booking=${booking.id}`),
    ],
  };
}

/** Is this mail still true and useful at this moment? */
function stillRelevant(booking: BookingForMail, kind: AnyMail, now: Date): boolean {
  const upcoming = booking.event.startUtc > now;
  switch (kind) {
    case "host-booked":
      return booking.status === "confirmed" && upcoming;
    case "host-request":
      return booking.status === "pending" && upcoming;
    case "host-moved":
      return ["pending", "confirmed"].includes(booking.status) && upcoming;
    case "host-cancelled":
      return booking.status === "cancelled";
    case "request":
      return booking.status === "pending" && upcoming;
    case "confirm":
    case "reschedule":
    case "link":
    case "reminder":
      return booking.status === "confirmed" && upcoming;
    case "cancel":
      return booking.status === "cancelled";
    case "decline":
      return booking.status === "declined" || booking.status === "expired";
    case "rebook":
      return booking.status === "no-show";
    case "follow-up":
      return booking.status === "confirmed" && booking.event.status === "confirmed" && Boolean(booking.meetingType.followUpMessage.trim());
  }
}

/** The host's own mailbox if it can really send, else the app's mail service. */
async function sendToGuest(messageId: string, booking: BookingForMail, kind: GuestMail, fallbackToken?: string): Promise<MailOutcome> {
  const mail = await compose(booking, kind, fallbackToken);
  const message = {
    to: booking.guestEmail,
    subject: mail.subject,
    ics: "ics" in mail && mail.ics ? await guestIcs(booking, mail.ics) : undefined,
    lines: [...mail.lines, "", "Sent with MeetingOS"],
  };
  const account = mailServiceReady() ? await mailAccountFor(booking.organizerUserId) : null;
  if (mailServiceReady() && (!account || account.provider === "dev")) {
    return sendServiceMail({ ...message, key: messageId, fromName: `${booking.organizer.name} via MeetingOS`, replyTo: booking.organizer.email });
  }
  return sendCalendarMail(booking.organizerUserId, message);
}

async function deliver(messageId: string, fallbackToken?: string): Promise<MailOutcome | "skipped"> {
  const now = new Date();
  const claim = await prisma.bookingMessage.updateMany({
    where: { id: messageId, status: "queued", OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    data: { leaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  const message = await prisma.bookingMessage.findUniqueOrThrow({ where: { id: messageId }, include: { booking: { include } } });
  if (claim.count !== 1) return message.status === "queued" ? "failed" : (message.status as MailOutcome);
  const { booking } = message;
  const kind = message.kind as AnyMail;
  if (!stillRelevant(booking, kind, now)) {
    await prisma.bookingMessage.update({ where: { id: messageId }, data: { status: "skipped", leaseUntil: null } });
    return "skipped";
  }
  let outcome: MailOutcome;
  const promised = (kind === "confirm" || kind === "reschedule") && linkPending(booking.event);
  try {
    outcome = isHostMail(kind)
      ? await sendServiceMail({ ...composeForHost(booking, kind), to: booking.organizer.email, key: messageId, fromName: "MeetingOS" })
      : await sendToGuest(messageId, booking, kind, fallbackToken);
  } catch {
    outcome = "failed";
  }
  const attempts = message.attempts + 1;
  const pause = outcome === "failed" ? RETRY_MIN[attempts - 1] : undefined;
  await prisma.$transaction([
    prisma.bookingMessage.update({
      where: { id: messageId },
      data: {
        status: pause === undefined ? outcome : "queued",
        attempts,
        leaseUntil: null,
        sentAt: outcome === "sent" || outcome === "sample" ? new Date() : null,
        ...(pause === undefined ? {} : { nextAttemptAt: new Date(Date.now() + pause * 60_000) }),
      },
    }),
    // The booking's own state is about the guest.
    ...(isHostMail(kind) ? [] : [prisma.booking.update({ where: { id: booking.id }, data: { guestEmailStatus: outcome, ...(promised ? { linkOwed: true } : {}) } })]),
  ]);
  return outcome;
}

const newsKey = (kind: AnyMail, event: { icsSequence: number }) => `${kind}:${event.icsSequence}`;

/** Mail to the host is recorded only where it can be sent and the host wants it. */
export async function queueHostMail(tx: Prisma.TransactionClient, booking: { id: string; organizerUserId: string }, event: { icsSequence: number }, kind: HostMail): Promise<void> {
  if (!mailServiceReady()) return;
  const preference = await tx.schedulingPreference.findUnique({ where: { userId: booking.organizerUserId }, select: { bookingEmails: true } });
  if (preference?.bookingEmails) await queueMail(tx, booking.id, event, kind);
}

/** Records the mail with the change it is about, for mailGuest to send afterwards. */
export const queueGuestMail = (tx: Prisma.TransactionClient, bookingId: string, event: { icsSequence: number }, kind: GuestMail) => queueMail(tx, bookingId, event, kind);

async function queueMail(tx: Prisma.TransactionClient, bookingId: string, event: { icsSequence: number }, kind: AnyMail): Promise<void> {
  const now = new Date();
  await tx.bookingMessage.create({ data: { bookingId, kind, dedupeKey: newsKey(kind, event), dueAt: now, nextAttemptAt: new Date(now.getTime() + HEAD_START_MS) } });
}

/** Sends what queueHostMail recorded. Does nothing when it recorded nothing. */
export async function mailHost(bookingId: string, kind: HostMail): Promise<void> {
  try {
    const message = await prisma.bookingMessage.findFirst({ where: { bookingId, kind, status: "queued" }, orderBy: { createdAt: "desc" }, select: { id: true } });
    if (message) await deliver(message.id);
  } catch (error) {
    console.error("[booking] mail to host", error instanceof Error ? error.message : error); // It stays queued.
  }
}

/** Mail about something that just happened: recorded, then sent at once. */
export async function mailGuest(bookingId: string, kind: GuestMail, fallbackToken?: string): Promise<MailOutcome> {
  try {
    const { event } = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { event: { select: { icsSequence: true } } } });
    const dedupeKey = newsKey(kind, event);
    const now = new Date();
    const message = await prisma.bookingMessage.upsert({
      where: { bookingId_dedupeKey: { bookingId, dedupeKey } },
      create: { bookingId, kind, dedupeKey, dueAt: now, nextAttemptAt: now },
      update: {},
    });
    const outcome = await deliver(message.id, fallbackToken);
    return outcome === "skipped" ? "failed" : outcome;
  } catch {
    return "failed";
  }
}

/** Reminders and the follow-up, aimed at the booking's current time. */
export async function planGuestMessages(
  tx: Prisma.TransactionClient,
  booking: { id: string },
  event: { startUtc: Date; endUtc: Date },
  type: { guestReminders: string; followUpMessage: string },
): Promise<void> {
  await tx.bookingMessage.deleteMany({ where: { bookingId: booking.id, kind: { in: ["reminder", "follow-up"] }, status: "queued" } });
  const now = Date.now();
  const at = event.startUtc.toISOString();
  const rows = parseReminderMinutes(type.guestReminders)
    .map((minutes) => ({ kind: "reminder", dedupeKey: `reminder:${minutes}:${at}`, dueAt: new Date(event.startUtc.getTime() - minutes * 60_000) }))
    // Someone who books for this afternoon needs no reminder "a day before".
    .filter((row) => row.dueAt.getTime() > now);
  if (type.followUpMessage.trim()) rows.push({ kind: "follow-up", dedupeKey: `follow-up:${at}`, dueAt: new Date(event.endUtc.getTime() + FOLLOW_UP_DELAY_MS) });
  if (rows.length) await tx.bookingMessage.createMany({ data: rows.map((row) => ({ ...row, bookingId: booking.id, nextAttemptAt: row.dueAt })), skipDuplicates: true });
}

/** Sends video links that were promised and exist now. */
export async function deliverOwedLinks(userId?: string): Promise<number> {
  const owed = await prisma.booking.findMany({
    where: { linkOwed: true, status: "confirmed", eventStartUtc: { gt: new Date() }, ...(userId ? { organizerUserId: userId } : {}) },
    include: { event: { include: { meetingRecord: { select: { id: true } } } } },
    take: 50,
  });
  let sent = 0;
  for (const booking of owed) {
    if (linkPending(booking.event)) continue;
    const claimed = await prisma.booking.updateMany({ where: { id: booking.id, linkOwed: true }, data: { linkOwed: false } });
    if (claimed.count !== 1) continue;
    await mailGuest(booking.id, "link");
    sent += 1;
  }
  return sent;
}

export async function deliverDueMessages(options: { userId?: string; limit?: number } = {}): Promise<number> {
  const now = new Date();
  const due = await prisma.bookingMessage.findMany({
    where: {
      status: "queued",
      nextAttemptAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
      ...(options.userId ? { booking: { organizerUserId: options.userId } } : {}),
    },
    orderBy: { nextAttemptAt: "asc" },
    take: options.limit ?? 30,
    select: { id: true },
  });
  let sent = 0;
  for (const { id } of due) {
    const outcome = await deliver(id);
    if (outcome === "sent" || outcome === "sample") sent += 1;
  }
  return sent;
}

/** What kind of meeting a type describes, judged by its address. */
export const kindForSlug = (slug: string) => MEETING_KINDS.find((kind) => slug.startsWith(kind)) ?? "custom";
