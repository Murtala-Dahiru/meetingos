import type { Prisma } from "@prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import type { MailOutcome } from "@/lib/server/calendar/mail";
import { joinUrlFor, linkPending, mailGuest, type GuestMail } from "./messages";

/** What the host sees and does with bookings. Every query is bound to them. */

export interface HostMessage {
  id: string;
  kind: string;
  status: string;
  dueAt: string;
  sentAt: string | null;
}

export interface HostBooking {
  id: string;
  eventId: string;
  meetingId: string | null;
  contactId: string | null;
  guestName: string;
  guestEmail: string;
  guestTimeZone: string;
  typeName: string;
  typeSlug: string;
  status: string;
  startUtc: string;
  endUtc: string;
  createdAt: string;
  location: string;
  joinUrl: string | null;
  /** A video link the guest should have and doesn't. */
  video: "none" | "ready" | "waiting" | "failed";
  videoError: string | null;
  canRetryVideo: boolean;
  cancelledBy: string | null;
  cancelReason: string;
  answers: { label: string; answer: string }[];
  messages: HostMessage[];
}

const include = {
  meetingType: { select: { name: true, slug: true } },
  messages: { orderBy: { dueAt: "asc" } },
  event: { include: { conference: true, meetingRecord: { select: { id: true } }, participants: { where: { role: { not: "organizer" } }, select: { emailAddress: true, contactId: true } } } },
} satisfies Prisma.BookingInclude;
type Row = Prisma.BookingGetPayload<{ include: typeof include }>;

export function answersOf(booking: { responsesJson: string }): { label: string; answer: string }[] {
  try {
    const list = JSON.parse(booking.responsesJson) as unknown;
    return Array.isArray(list) ? list.flatMap((item: { label?: unknown; answer?: unknown }) => (typeof item?.label === "string" && typeof item.answer === "string" ? [{ label: item.label, answer: item.answer }] : [])) : [];
  } catch {
    return [];
  }
}

function viewOf(row: Row): HostBooking {
  const { event } = row;
  const waiting = row.status === "confirmed" && linkPending(event);
  const impossible = event.videoProvider !== "none" && !waiting && joinUrlFor(event) === null;
  return {
    id: row.id,
    eventId: event.id,
    meetingId: event.meetingRecord?.id ?? null,
    contactId: event.participants.find((person) => person.emailAddress === row.guestEmail)?.contactId ?? null,
    guestName: row.guestName,
    guestEmail: row.guestEmail,
    guestTimeZone: row.guestTimeZone,
    typeName: row.meetingType.name,
    typeSlug: row.meetingType.slug,
    status: row.status,
    startUtc: event.startUtc.toISOString(),
    endUtc: event.endUtc.toISOString(),
    createdAt: row.createdAt.toISOString(),
    location: event.location,
    joinUrl: joinUrlFor(event),
    video: event.videoProvider === "none" ? "none" : waiting ? (event.conference?.status === "failed" ? "failed" : "waiting") : impossible ? "failed" : "ready",
    canRetryVideo: waiting && event.conference !== null,
    videoError: waiting ? (event.conference?.lastError ?? null) : impossible ? "This video service isn't set up. Edit the event and add a link." : null,
    cancelledBy: row.cancelledBy,
    cancelReason: row.cancelReason ?? "",
    answers: answersOf(row),
    messages: row.messages.filter((item) => !item.kind.startsWith("host-")).map((item) => ({ id: item.id, kind: item.kind, status: item.status, dueAt: item.dueAt.toISOString(), sentAt: item.sentAt?.toISOString() ?? null })),
  };
}

export interface BookingLists {
  requests: HostBooking[];
  upcoming: HostBooking[];
  history: HostBooking[];
  moreHistory: boolean;
}

const HISTORY = 50;

export async function listBookings(userId: string, now = new Date()): Promise<BookingLists> {
  const mine = { organizerUserId: userId, event: { deletedAt: null } } satisfies Prisma.BookingWhereInput;
  const soonest = { eventStartUtc: "asc" } as const;
  const [requests, upcoming, history] = await Promise.all([
    prisma.booking.findMany({ where: { ...mine, status: "pending", eventStartUtc: { gt: now } }, include, orderBy: soonest, take: 100 }),
    prisma.booking.findMany({ where: { ...mine, status: "confirmed", event: { deletedAt: null, endUtc: { gt: now } } }, include, orderBy: soonest, take: 200 }),
    prisma.booking.findMany({
      where: {
        organizerUserId: userId,
        OR: [
          { status: { in: ["cancelled", "declined", "expired", "no-show"] } },
          { status: "confirmed", event: { endUtc: { lte: now } } },
        ],
      },
      include,
      orderBy: { eventStartUtc: "desc" },
      take: HISTORY + 1,
    }),
  ]);
  return { requests: requests.map(viewOf), upcoming: upcoming.map(viewOf), history: history.slice(0, HISTORY).map(viewOf), moreHistory: history.length > HISTORY };
}

type HostResult<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const GONE = { ok: false as const, message: "This booking just changed. Reload the page." };

/** Only the host can know this, so nothing marks it on its own. */
export async function setNoShow(userId: string, bookingId: string, noShow: boolean): Promise<HostResult> {
  const changed = await prisma.booking.updateMany({
    where: { id: bookingId, organizerUserId: userId, status: noShow ? "confirmed" : "no-show", eventStartUtc: { lte: new Date() } },
    data: { status: noShow ? "no-show" : "confirmed" },
  });
  if (changed.count !== 1) return GONE;
  await writeAudit({ userId, action: noShow ? "calendar.booking.no-show" : "calendar.booking.no-show-undo", targetType: "booking", targetId: bookingId });
  return { ok: true };
}

/** Sends a mail the host asked for. Asking twice sends twice, on purpose. */
export async function mailAgain(userId: string, bookingId: string, kind: "confirm" | "rebook"): Promise<HostResult<{ outcome: MailOutcome }>> {
  const booking = await prisma.booking.findFirst({
    where: { id: bookingId, organizerUserId: userId, status: kind === "confirm" ? "confirmed" : "no-show" },
    include: { event: { select: { icsSequence: true } } },
  });
  if (!booking) return GONE;
  await prisma.bookingMessage.deleteMany({ where: { bookingId, dedupeKey: `${kind}:${booking.event.icsSequence}` } });
  const outcome = await mailGuest(bookingId, kind satisfies GuestMail);
  await writeAudit({ userId, action: "calendar.booking.mail", targetType: "booking", targetId: bookingId, metadata: { kind, outcome } });
  return { ok: true, outcome };
}

export interface BookingInsights {
  days: number;
  booked: number;
  cancelled: number;
  noShow: number;
  held: number;
  /** Median days between booking and meeting; null without bookings. */
  leadDays: number | null;
  byType: { name: string; booked: number; cancelled: number; noShow: number }[];
  byWeekday: number[];
}

/** Counted from bookings made in the last 90 days. A moved booking is one booking. */
export async function getInsights(userId: string, timeZone: string, now = new Date()): Promise<BookingInsights> {
  const days = 90;
  const rows = await prisma.booking.findMany({
    where: { organizerUserId: userId, status: { not: "rescheduled" }, createdAt: { gte: new Date(now.getTime() - days * 86_400_000) } },
    select: { status: true, eventStartUtc: true, createdAt: true, meetingTypeId: true, meetingType: { select: { name: true } }, event: { select: { endUtc: true } } },
    take: 5000,
  });
  const accepted = rows.filter((row) => !["pending", "declined", "expired"].includes(row.status));
  const count = (list: typeof rows, status: string) => list.filter((row) => row.status === status).length;
  const leads = accepted.map((row) => (row.eventStartUtc.getTime() - row.createdAt.getTime()) / 86_400_000).sort((a, b) => a - b);
  const types = new Map<string, typeof rows>();
  for (const row of accepted) types.set(row.meetingTypeId, [...(types.get(row.meetingTypeId) ?? []), row]);
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" });
  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const row of accepted) {
    const index = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(weekday.format(row.eventStartUtc));
    byWeekday[index]! += 1;
  }
  return {
    days,
    booked: accepted.length,
    cancelled: count(accepted, "cancelled"),
    noShow: count(accepted, "no-show"),
    held: accepted.filter((row) => row.status === "confirmed" && row.event.endUtc <= now).length,
    leadDays: leads.length ? leads[Math.floor(leads.length / 2)]! : null,
    byType: [...types.values()]
      .map((list) => ({ name: list[0]!.meetingType.name, booked: list.length, cancelled: count(list, "cancelled"), noShow: count(list, "no-show") }))
      .sort((a, b) => b.booked - a.booked),
    byWeekday,
  };
}
