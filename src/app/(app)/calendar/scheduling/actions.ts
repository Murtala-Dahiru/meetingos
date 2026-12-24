"use server";

/** What the host does with booking links, bookings and their Zoom account. */

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/server/audit";
import { mailAgain, setNoShow } from "@/lib/server/booking/host";
import { mayPublishFor, saveBookingPolicy, setOrganizationLinkActive } from "@/lib/server/booking/organization";
import { deliverOwedLinks } from "@/lib/server/booking/messages";
import { suggestQuestions } from "@/lib/server/booking/questions";
import { approveBooking, bookSlot, declineBooking, getBookingSlots, HOLDS_TIME, hostCancel, hostReschedule } from "@/lib/server/booking/service";
import { ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { pushEvent } from "@/lib/server/calendar/push";
import { disconnectZoom } from "@/lib/server/conferencing/connections";
import { retryConference } from "@/lib/server/conferencing/service";
import { prisma } from "@/lib/server/db";
import { rateLimit } from "@/lib/server/rate-limit";
import { getSessionUser } from "@/lib/server/session";

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };
type Days = { dayKey: string; slots: { startUtc: string; endUtc: string }[] }[];

const SIGN_IN = { ok: false as const, message: "Your session has ended. Sign in again." };
const INVALID = { ok: false as const, message: "Invalid request." };
const userId = async () => (await getSessionUser())?.id ?? null;
const refresh = () => revalidatePath("/calendar/scheduling");
const idSchema = z.string().min(1).max(60);
const reasonSchema = z.string().trim().max(500);

/* ─── Booking links ───────────────────────────────────────────────────────── */

export async function setLinkStateAction(typeId: string, state: "live" | "paused" | "archived"): Promise<Result> {
  const user = await userId();
  if (!user) return SIGN_IN;
  if (!idSchema.safeParse(typeId).success || !["live", "paused", "archived"].includes(state)) return INVALID;
  const type = await prisma.meetingType.findFirst({ where: { id: typeId, userId: user }, select: { id: true, expiresAt: true, organizationId: true } });
  if (!type) return { ok: false, message: "This link no longer exists." };
  if (state === "live" && type.organizationId && !(await mayPublishFor(user, type.organizationId))) return { ok: false, message: "Only owners and admins can put this organization's links online." };
  if (state === "live" && type.expiresAt && type.expiresAt <= new Date()) return { ok: false, message: "This link has expired. Edit it and choose a later end date." };
  await prisma.meetingType.update({ where: { id: type.id }, data: { isActive: state === "live", archivedAt: state === "archived" ? new Date() : null } });
  await writeAudit({ userId: user, action: "calendar.settings.link-state", targetId: type.id, metadata: { state } });
  refresh();
  return { ok: true };
}

/** The copy starts paused, so nothing goes public by accident. */
export async function duplicateLinkAction(typeId: string): Promise<Result> {
  const user = await userId();
  if (!user) return SIGN_IN;
  if (!idSchema.safeParse(typeId).success) return INVALID;
  const [type, all] = await Promise.all([
    prisma.meetingType.findFirst({ where: { id: typeId, userId: user } }),
    prisma.meetingType.findMany({ where: { userId: user }, select: { slug: true, sortOrder: true } }),
  ]);
  if (!type) return { ok: false, message: "This link no longer exists." };
  const slugs = new Set(all.map((item) => item.slug));
  let slug = `${type.slug.slice(0, 50)}-copy`;
  for (let count = 2; slugs.has(slug); count += 1) slug = `${type.slug.slice(0, 50)}-copy-${count}`;
  const { id: _id, createdAt: _created, updatedAt: _updated, ...copy } = type;
  await prisma.meetingType.create({
    data: { ...copy, slug, name: `${type.name} (copy)`.slice(0, 120), isActive: false, archivedAt: null, sortOrder: Math.min(999, Math.max(...all.map((item) => item.sortOrder)) + 1) },
  });
  refresh();
  return { ok: true };
}

const policySchema = z.object({
  createLinks: z.enum(["everyone", "admins"]),
  minimumNoticeHours: z.number().int().min(0).max(168).nullable(),
  maximumAdvanceDays: z.number().int().min(1).max(120).nullable(),
  requireWaitingRoom: z.boolean(),
});

export async function saveBookingPolicyAction(organizationId: string, input: z.input<typeof policySchema>): Promise<Result> {
  const user = await userId();
  if (!user) return SIGN_IN;
  const parsed = policySchema.safeParse(input);
  if (!idSchema.safeParse(organizationId).success || !parsed.success) return { ok: false, message: "Check the numbers and try again." };
  const result = await saveBookingPolicy(user, organizationId, parsed.data);
  if (result.ok) refresh();
  return result;
}

export async function setOrganizationLinkAction(linkId: string, active: boolean): Promise<Result> {
  const user = await userId();
  if (!user) return SIGN_IN;
  if (!idSchema.safeParse(linkId).success) return INVALID;
  const result = await setOrganizationLinkActive(user, linkId, active === true);
  if (result.ok) refresh();
  return result;
}

export async function suggestQuestionsAction(input: { name: string; description: string; existing: string[] }): Promise<Result<{ questions: string[]; source: "ai" | "template" }>> {
  const user = await userId();
  if (!user) return SIGN_IN;
  const parsed = z.object({ name: z.string().max(120), description: z.string().max(600), existing: z.array(z.string().max(160)).max(10) }).safeParse(input);
  if (!parsed.success) return INVALID;
  if (!rateLimit(`booking-questions:${user}`, 10, 60_000).allowed) return { ok: false, message: "Try again in a minute." };
  return { ok: true, ...(await suggestQuestions(user, parsed.data)) };
}

/* ─── Bookings ────────────────────────────────────────────────────────────── */

const answer = (result: { ok: true; data: { guestEmailStatus: string } } | { ok: false; message: string }): Result<{ mail: string }> => {
  if (!result.ok) return { ok: false, message: result.message };
  refresh();
  return { ok: true, mail: result.data.guestEmailStatus };
};

export async function approveBookingAction(bookingId: string): Promise<Result<{ mail: string }>> {
  const user = await userId();
  if (!user) return SIGN_IN;
  return idSchema.safeParse(bookingId).success ? answer(await approveBooking(user, bookingId, { later: after })) : INVALID;
}

export async function endBookingAction(bookingId: string, mode: "decline" | "cancel", reason: string): Promise<Result<{ mail: string }>> {
  const user = await userId();
  if (!user) return SIGN_IN;
  const text = reasonSchema.safeParse(reason);
  if (!idSchema.safeParse(bookingId).success || !text.success) return INVALID;
  return answer(await (mode === "decline" ? declineBooking : hostCancel)(user, bookingId, text.data));
}

export async function bookingTimesAction(bookingId: string): Promise<Result<{ days: Days }>> {
  const user = await userId();
  if (!user) return SIGN_IN;
  if (!idSchema.safeParse(bookingId).success) return INVALID;
  const [booking, preference] = await Promise.all([
    prisma.booking.findFirst({ where: { id: bookingId, organizerUserId: user, status: { in: HOLDS_TIME } }, select: { id: true, eventId: true, eventStartUtc: true, meetingType: { select: { slug: true } } } }),
    ensureSchedulingPreference(user),
  ]);
  if (!booking) return { ok: false, message: "This booking just changed. Reload the page." };
  const result = await getBookingSlots(preference.bookingSlug, booking.meetingType.slug, 120, { replacing: { bookingId: booking.id, eventId: booking.eventId } });
  if (!result.ok) return { ok: false, message: result.message };
  const current = booking.eventStartUtc.toISOString();
  return { ok: true, days: result.data.days.map((day) => ({ ...day, slots: day.slots.filter((slot) => slot.startUtc !== current) })) };
}

export async function moveBookingAction(bookingId: string, slot: { startUtc: string; endUtc: string }): Promise<Result<{ mail: string }>> {
  const user = await userId();
  if (!user) return SIGN_IN;
  const parsed = z.object({ startUtc: z.iso.datetime(), endUtc: z.iso.datetime() }).safeParse(slot);
  if (!idSchema.safeParse(bookingId).success || !parsed.success) return INVALID;
  return answer(await hostReschedule(user, bookingId, parsed.data.startUtc, parsed.data.endUtc));
}

export async function noShowAction(bookingId: string, noShow: boolean): Promise<Result> {
  const user = await userId();
  if (!user) return SIGN_IN;
  if (!idSchema.safeParse(bookingId).success) return INVALID;
  const result = await setNoShow(user, bookingId, noShow === true);
  if (result.ok) refresh();
  return result;
}

export async function mailAgainAction(bookingId: string, kind: "confirm" | "rebook"): Promise<Result<{ mail: string }>> {
  const user = await userId();
  if (!user) return SIGN_IN;
  if (!idSchema.safeParse(bookingId).success || !["confirm", "rebook"].includes(kind)) return INVALID;
  if (!rateLimit(`booking-mail:${bookingId}`, 3, 10 * 60_000).allowed) return { ok: false, message: "You just sent this. Try again in a few minutes." };
  const result = await mailAgain(user, bookingId, kind);
  if (!result.ok) return result;
  refresh();
  return { ok: true, mail: result.outcome };
}

export async function retryLinkAction(eventId: string): Promise<Result> {
  const user = await userId();
  if (!user) return SIGN_IN;
  if (!idSchema.safeParse(eventId).success) return INVALID;
  const state = await retryConference(user, eventId);
  if (state === "ready") {
    await pushEvent(user, eventId).catch(() => undefined);
    await deliverOwedLinks(user);
  }
  refresh();
  if (state === "ready") return { ok: true };
  const row = await prisma.eventConference.findFirst({ where: { eventId, event: { ownerUserId: user } }, select: { lastError: true } });
  return { ok: false, message: row?.lastError ?? "There is still no link. Check your Zoom connection." };
}

const hostBooking = z.object({
  typeSlug: z.string().min(1).max(80),
  startUtc: z.iso.datetime(),
  endUtc: z.iso.datetime(),
  guestName: z.string().trim().min(1).max(120),
  guestEmail: z.email().max(200),
  key: z.string().regex(/^[A-Za-z0-9-]{16,64}$/),
});

/** Books one of the host's own meeting types for someone they named. */
export async function bookForGuestAction(input: z.input<typeof hostBooking>): Promise<Result<{ eventId: string; mail: string }>> {
  const user = await userId();
  if (!user) return SIGN_IN;
  const parsed = hostBooking.safeParse(input);
  if (!parsed.success) return INVALID;
  const { data } = parsed;
  const preference = await ensureSchedulingPreference(user);
  const result = await bookSlot(
    preference.bookingSlug,
    { meetingTypeSlug: data.typeSlug, slotStartUtc: data.startUtc, slotEndUtc: data.endUtc, guestName: data.guestName, guestEmail: data.guestEmail, guestTimeZone: preference.timeZone, answers: [], idempotencyKey: data.key },
    { asHost: true },
  );
  if (!result.ok) return { ok: false, message: result.message };
  const booking = await prisma.booking.findUniqueOrThrow({ where: { id: result.data.bookingId }, select: { eventId: true } });
  refresh();
  return { ok: true, eventId: booking.eventId, mail: result.data.guestEmailStatus };
}

/* ─── Connections ─────────────────────────────────────────────────────────── */

export async function disconnectZoomAction(): Promise<Result> {
  const user = await userId();
  if (!user) return SIGN_IN;
  await disconnectZoom(user);
  refresh();
  return { ok: true };
}
