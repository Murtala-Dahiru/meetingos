"use server";

/**
 * Scheduling settings actions — availability profiles, rules, exceptions,
 * meeting types, and the public booking page configuration.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";
import { ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { isTimeZone } from "@/lib/calendar/tz";
import { encryptSecret } from "@/lib/server/crypto";
import { VIDEO_PROVIDERS } from "@/lib/calendar/model";
import { mayPublishFor } from "@/lib/server/booking/organization";
import { rulesOverlap } from "@/lib/calendar/hours";

async function requireUserId(): Promise<string | null> {
  const user = await getSessionUser();
  return user?.id ?? null;
}

function refresh() {
  revalidatePath("/calendar/scheduling");
}

/* ─── Booking page ───────────────────────────────────────────────────────── */

const bookingPageSchema = z.object({
  bookingTitle: z.string().trim().max(120),
  bookingHeading: z.string().trim().min(1, "Enter a heading").max(120),
  bookingBio: z.string().trim().max(600),
  bookingAvatarUrl: z.union([z.literal(""), z.url({ protocol: /^https$/, message: "Use a picture address that starts with https://" }).max(500)]),
  bookingSlug: z
    .string()
    .trim()
    .min(2, "Use at least 2 characters for the address")
    .max(40)
    .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, "Use lowercase letters, numbers and hyphens for the address"),
  showOrganization: z.boolean(),
  bookingUsePhoto: z.boolean().default(false),
});

const RESERVED_SLUGS = new Set(["manage"]);

export async function saveBookingPageAction(input: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const parsed = bookingPageSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid settings." };
  const { bookingAvatarUrl, ...data } = parsed.data;
  await ensureSchedulingPreference(userId);
  const taken = { ok: false as const, message: "That address is taken. Try another." };
  if (RESERVED_SLUGS.has(data.bookingSlug)) return taken;
  try {
    await prisma.schedulingPreference.update({ where: { userId }, data: { ...data, bookingAvatarUrl: bookingAvatarUrl || null } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return taken;
    throw error;
  }
  await writeAudit({ userId, action: "calendar.settings.booking-page", metadata: {} });
  refresh();
  return { ok: true };
}

/* ─── Calendar preferences ───────────────────────────────────────────────── */

const minuteOfDay = z.number().int().min(0).max(1439);
const preferencesSchema = z.object({
  timeZone: z.string().refine(isTimeZone, "Unknown time zone"),
  defaultDurationMinutes: z.number().int().min(5).max(480),
  defaultReminders: z.array(z.number().int().min(0).max(40320)).max(5),
  defaultCalendarId: z.string().max(60).nullable(),
  quietHoursEnabled: z.boolean(),
  quietStartMinute: minuteOfDay,
  quietEndMinute: minuteOfDay,
  shareFreeBusy: z.boolean(),
  bookingEmails: z.boolean().default(true),
});

export async function savePreferencesAction(input: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const parsed = preferencesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid settings." };
  const { defaultReminders, ...data } = parsed.data;
  if (data.quietHoursEnabled && data.quietStartMinute === data.quietEndMinute) {
    return { ok: false, message: "Quiet hours need a different start and end." };
  }
  if (data.defaultCalendarId) {
    const calendar = await prisma.calendar.findFirst({
      where: { id: data.defaultCalendarId, isWritable: true, account: { userId, status: { not: "disconnected" } } },
      select: { id: true },
    });
    if (!calendar) return { ok: false, message: "That calendar can't be written to any more. Choose another." };
  }
  await ensureSchedulingPreference(userId);
  await prisma.schedulingPreference.update({
    where: { userId },
    data: { ...data, defaultReminders: [...new Set(defaultReminders)].join(","), timeZoneSetAt: new Date() },
  });
  await writeAudit({ userId, action: "calendar.settings.preferences", metadata: { shareFreeBusy: data.shareFreeBusy } });
  refresh();
  return { ok: true };
}

/* ─── Availability profiles ──────────────────────────────────────────────── */

const ruleSchema = z.object({
  weekday: z.number().int().min(0).max(6),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(0).max(1440),
});

const profileSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(300).optional(),
  timeZone: z.string().refine(isTimeZone, "Unknown time zone").nullable().default(null),
  bufferBeforeMinutes: z.number().int().min(0).max(120).default(0),
  bufferAfterMinutes: z.number().int().min(0).max(120).default(0),
  minimumNoticeHours: z.number().int().min(0).max(168).default(2),
  maximumAdvanceDays: z.number().int().min(1).max(120).default(30),
  dailyBookingLimit: z.number().int().min(1).max(30).nullable().default(null),
  slotStepMinutes: z.number().int().min(5).max(240).default(15),
  preferredStartMinute: z.number().int().min(0).max(1439).nullable().default(null),
  preferredEndMinute: z.number().int().min(1).max(1440).nullable().default(null),
  rules: z.array(ruleSchema).max(21).default([]),
  isDefault: z.boolean().default(false),
});

export async function saveAvailabilityProfileAction(
  profileId: string | null,
  input: unknown,
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid profile." };
  }
  const data = parsed.data;

  if (rulesOverlap(data.rules)) return { ok: false, message: "Some hours overlap. Adjust them so each day's times are separate." };
  const { preferredStartMinute: from, preferredEndMinute: to } = data;
  if ((from === null) !== (to === null) || (from !== null && to !== null && to <= from)) {
    return { ok: false, message: "Preferred hours need a start before their end." };
  }

  const { rules, description, isDefault, ...fields } = data;
  const result = await prisma.$transaction(async (tx) => {
    // One writer at a time, so there is always exactly one default.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"availability-default:" + userId}))`;
    const profiles = await tx.availabilityProfile.findMany({ where: { userId }, select: { id: true, isDefault: true } });
    const existing = profiles.find((item) => item.id === profileId);
    if (profileId && !existing) return { ok: false as const, message: "These hours no longer exist." };
    if (!profileId && profiles.length >= 10) return { ok: false as const, message: "You can have up to 10 sets of hours." };
    const makeDefault = isDefault || existing?.isDefault === true || !profiles.some((item) => item.isDefault);
    if (makeDefault) await tx.availabilityProfile.updateMany({ where: { userId, id: { not: profileId ?? "" } }, data: { isDefault: false } });
    const values = { ...fields, description: description ?? "", isDefault: makeDefault };
    const saved = existing
      ? await tx.availabilityProfile.update({ where: { id: existing.id }, data: values })
      : await tx.availabilityProfile.create({ data: { ...values, userId } });
    await tx.availabilityRule.deleteMany({ where: { profileId: saved.id } });
    if (rules.length) await tx.availabilityRule.createMany({ data: rules.map((rule) => ({ ...rule, profileId: saved.id })) });
    return { ok: true as const, id: saved.id };
  });
  if (!result.ok) return result;

  await writeAudit({ userId, action: "calendar.settings.profile", targetId: result.id, metadata: { rules: rules.length } });
  refresh();
  return result;
}

export async function deleteAvailabilityProfileAction(
  profileId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const profile = await prisma.availabilityProfile.findFirst({ where: { id: profileId, userId } });
  if (!profile) return { ok: false, message: "These hours no longer exist." };

  if (profile.isDefault) return { ok: false, message: "These are your default hours. Make another set the default first." };

  const inUse = await prisma.meetingType.count({ where: { availabilityProfileId: profileId } });
  if (inUse > 0) {
    return { ok: false, message: "A meeting type still uses these hours. Change it first." };
  }
  await prisma.availabilityProfile.delete({ where: { id: profileId } });
  await writeAudit({ userId, action: "calendar.settings.profile-delete", targetId: profileId, metadata: {} });
  refresh();
  return { ok: true };
}

/* ─── Availability exceptions ────────────────────────────────────────────── */

const exceptionSchema = z.object({
  kind: z.enum(["busy", "free", "holiday", "time-off"]),
  title: z.string().trim().max(120).optional(),
  startUtc: z.string().datetime(),
  endUtc: z.string().datetime(),
});

export async function saveExceptionAction(input: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const parsed = exceptionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid time off." };
  }
  if (new Date(parsed.data.endUtc) <= new Date(parsed.data.startUtc)) {
    return { ok: false, message: "The end must be after the start." };
  }
  await prisma.availabilityException.create({
    data: {
      userId,
      kind: parsed.data.kind,
      title: parsed.data.title ?? "",
      startUtc: new Date(parsed.data.startUtc),
      endUtc: new Date(parsed.data.endUtc),
    },
  });
  await writeAudit({ userId, action: "calendar.settings.exception", metadata: { kind: parsed.data.kind } });
  refresh();
  return { ok: true };
}

export async function deleteExceptionAction(id: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const existing = await prisma.availabilityException.findFirst({ where: { id, userId } });
  if (!existing) return { ok: false, message: "Not found." };
  await prisma.availabilityException.delete({ where: { id } });
  refresh();
  return { ok: true };
}

/* ─── Meeting types ──────────────────────────────────────────────────────── */

const questionSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().trim().min(1).max(160),
  required: z.boolean().default(false),
  kind: z.enum(["text", "paragraph"]).default("text"),
});

const meetingTypeSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, "Use lowercase letters, numbers and hyphens for the address"),
  description: z.string().max(600).optional(),
  durationMinutes: z.number().int().min(5).max(480),
  location: z.string().max(300).optional(),
  videoProvider: z.enum(VIDEO_PROVIDERS).default("none"),
  colorToken: z.string().max(30).default("brand"),
  availabilityProfileId: z.string().nullable().optional(),
  questions: z.array(questionSchema).max(10).default([]),
  confirmationMessage: z.string().max(600).optional(),
  cancelNoticeMinutes: z.number().int().min(0).max(10080).default(60),
  rescheduleNoticeMinutes: z.number().int().min(0).max(10080).default(120),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
  visibility: z.enum(["public", "unlisted", "restricted"]).default("public"),
  accessCode: z.string().trim().max(40).default(""),
  requiresApproval: z.boolean().default(false),
  expiresAt: z.iso.datetime().nullable().default(null),
  bufferBeforeMinutes: z.number().int().min(0).max(120).nullable().default(null),
  bufferAfterMinutes: z.number().int().min(0).max(120).nullable().default(null),
  minimumNoticeHours: z.number().int().min(0).max(168).nullable().default(null),
  maximumAdvanceDays: z.number().int().min(1).max(120).nullable().default(null),
  dailyBookingLimit: z.number().int().min(1).max(30).nullable().default(null),
  weeklyBookingLimit: z.number().int().min(1).max(100).nullable().default(null),
  guestReminders: z.array(z.number().int().min(5).max(20160)).max(4).default([1440]),
  followUpMessage: z.string().trim().max(1000).default(""),
  waitingRoom: z.boolean().default(true),
  guestCanReschedule: z.boolean().default(true),
  guestCanCancel: z.boolean().default(true),
  organizationId: z.string().max(60).nullable().default(null),
});

export async function saveMeetingTypeAction(
  typeId: string | null,
  input: unknown,
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const parsed = meetingTypeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid meeting type." };
  }
  const data = parsed.data;
  // Short codes could be guessed even within the limit on attempts.
  if (data.visibility === "restricted" && data.accessCode.length < 6) return { ok: false, message: "Use an access code of at least 6 characters." };

  if (data.availabilityProfileId) {
    const profile = await prisma.availabilityProfile.findFirst({
      where: { id: data.availabilityProfileId, userId },
    });
    if (!profile) return { ok: false, message: "Availability profile not found." };
  }

  const slugTaken = await prisma.meetingType.findFirst({
    where: { userId, slug: data.slug, id: typeId ? { not: typeId } : undefined },
  });
  if (slugTaken) return { ok: false, message: "Another meeting type already uses that address." };

  const existing = typeId
    ? await prisma.meetingType.findFirst({ where: { id: typeId, userId } })
    : null;
  if (typeId && !existing) return { ok: false, message: "Meeting type not found." };
  // Keeping a link where it is needs no permission; publishing one there does.
  const publishes = data.organizationId !== (existing?.organizationId ?? null) || (data.isActive && !existing?.isActive);
  if (data.organizationId && publishes && !(await mayPublishFor(userId, data.organizationId))) {
    return { ok: false, message: "Only owners and admins can publish links for this organization." };
  }

  const { questions, accessCode, guestReminders, expiresAt, ...plain } = data;
  const values = {
    ...plain,
    description: data.description ?? "",
    location: data.location ?? "",
    availabilityProfileId: data.availabilityProfileId ?? null,
    questionsJson: JSON.stringify(questions),
    confirmationMessage: data.confirmationMessage ?? "",
    accessCodeCipher: data.visibility === "restricted" ? encryptSecret(accessCode) : null,
    guestReminders: [...new Set(guestReminders)].sort((a, b) => b - a).join(","),
    expiresAt: expiresAt ? new Date(expiresAt) : null,
  };
  const saved = existing
    ? await prisma.meetingType.update({ where: { id: existing.id }, data: values })
    : await prisma.meetingType.create({ data: { ...values, userId } });

  await writeAudit({ userId, action: "calendar.settings.meeting-type", targetId: saved.id, metadata: { slug: data.slug } });
  refresh();
  return { ok: true, id: saved.id };
}

export async function deleteMeetingTypeAction(typeId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const existing = await prisma.meetingType.findFirst({ where: { id: typeId, userId } });
  if (!existing) return { ok: false, message: "Meeting type not found." };

  const futureBookings = await prisma.booking.count({
    where: { meetingTypeId: typeId, status: { in: ["pending", "confirmed"] }, eventStartUtc: { gte: new Date() } },
  });
  if (futureBookings > 0) {
    return { ok: false, message: `${futureBookings} upcoming ${futureBookings === 1 ? "booking uses" : "bookings use"} this link. Archive it instead, or cancel them first.` };
  }
  // Past bookings are part of the meeting history and belong to their link.
  if ((await prisma.booking.count({ where: { meetingTypeId: typeId } })) > 0) {
    return { ok: false, message: "People have booked with this link, and deleting it would erase that history. Archive it instead." };
  }
  await prisma.meetingType.delete({ where: { id: typeId } });
  await writeAudit({ userId, action: "calendar.settings.meeting-type-delete", targetId: typeId, metadata: {} });
  refresh();
  return { ok: true };
}
