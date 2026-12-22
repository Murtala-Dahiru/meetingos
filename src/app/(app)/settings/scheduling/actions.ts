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
import { MEETING_KINDS, VIDEO_PROVIDERS } from "@/lib/calendar/model";

async function requireUserId(): Promise<string | null> {
  const user = await getSessionUser();
  return user?.id ?? null;
}

function refresh() {
  revalidatePath("/settings/scheduling");
  revalidatePath("/calendar");
}

/* ─── Booking page (public identity) ─────────────────────────────────────── */

const bookingPageSchema = z.object({
  bookingTitle: z.string().trim().max(120).optional(),
  bookingHeading: z.string().trim().min(1).max(120).optional(),
  bookingBio: z.string().max(600).optional(),
  bookingSlug: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, "Lowercase letters, numbers, and hyphens only")
    .optional(),
  timeZone: z.string().refine(isTimeZone, "Unknown time zone").optional(),
  showOrganization: z.boolean().optional(),
});

export async function saveBookingPageAction(input: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const parsed = bookingPageSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid settings." };
  }

  const preference = await ensureSchedulingPreference(userId);
  if (parsed.data.bookingSlug && parsed.data.bookingSlug !== preference.bookingSlug) {
    const taken = await prisma.schedulingPreference.findUnique({ where: { bookingSlug: parsed.data.bookingSlug } });
    if (taken) return { ok: false, message: "That booking link is taken — try another." };
  }

  await prisma.schedulingPreference.update({
    where: { userId },
    data: {
      bookingTitle: parsed.data.bookingTitle ?? preference.bookingTitle,
      bookingHeading: parsed.data.bookingHeading ?? preference.bookingHeading,
      bookingBio: parsed.data.bookingBio ?? preference.bookingBio,
      bookingSlug: parsed.data.bookingSlug ?? preference.bookingSlug,
      timeZone: parsed.data.timeZone ?? preference.timeZone,
      showOrganization: parsed.data.showOrganization ?? preference.showOrganization,
    },
  });
  await writeAudit({ userId, action: "calendar.settings.booking-page", metadata: {} });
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
  timeZone: z.string().refine(isTimeZone, "Unknown time zone").optional(),
  bufferBeforeMinutes: z.number().int().min(0).max(120).default(0),
  bufferAfterMinutes: z.number().int().min(0).max(120).default(0),
  minimumNoticeHours: z.number().int().min(0).max(168).default(2),
  maximumAdvanceDays: z.number().int().min(1).max(120).default(30),
  dailyBookingLimit: z.number().int().min(1).max(30).nullable().default(null),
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

  if (data.isDefault) {
    await prisma.availabilityProfile.updateMany({ where: { userId }, data: { isDefault: false } });
  }

  const existingCount = await prisma.availabilityProfile.count({ where: { userId } });
  if (!profileId && existingCount >= 10) {
    return { ok: false, message: "Availability profile limit reached (10)." };
  }

  const profile = profileId
    ? await prisma.availabilityProfile.findFirst({ where: { id: profileId, userId } })
    : null;
  if (profileId && !profile) return { ok: false, message: "Profile not found." };

  const saved = await prisma.availabilityProfile.upsert({
    where: { id: profile?.id ?? "new" },
    create: {
      userId,
      name: data.name,
      description: data.description ?? "",
      timeZone: data.timeZone,
      bufferBeforeMinutes: data.bufferBeforeMinutes,
      bufferAfterMinutes: data.bufferAfterMinutes,
      minimumNoticeHours: data.minimumNoticeHours,
      maximumAdvanceDays: data.maximumAdvanceDays,
      dailyBookingLimit: data.dailyBookingLimit,
      isDefault: data.isDefault,
    },
    update: {
      name: data.name,
      description: data.description ?? "",
      timeZone: data.timeZone,
      bufferBeforeMinutes: data.bufferBeforeMinutes,
      bufferAfterMinutes: data.bufferAfterMinutes,
      minimumNoticeHours: data.minimumNoticeHours,
      maximumAdvanceDays: data.maximumAdvanceDays,
      dailyBookingLimit: data.dailyBookingLimit,
      isDefault: data.isDefault,
    },
  });

  await prisma.availabilityRule.deleteMany({ where: { profileId: saved.id } });
  if (data.rules.length) {
    await prisma.availabilityRule.createMany({
      data: data.rules.map((rule) => ({
        profileId: saved.id,
        weekday: rule.weekday,
        startMinute: rule.startMinute,
        endMinute: rule.endMinute,
      })),
    });
  }

  await writeAudit({ userId, action: "calendar.settings.profile", targetId: saved.id, metadata: { rules: data.rules.length } });
  refresh();
  return { ok: true, id: saved.id };
}

export async function deleteAvailabilityProfileAction(
  profileId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const profile = await prisma.availabilityProfile.findFirst({ where: { id: profileId, userId } });
  if (!profile) return { ok: false, message: "Profile not found." };

  const inUse = await prisma.meetingType.count({ where: { availabilityProfileId: profileId } });
  if (inUse > 0) {
    return { ok: false, message: "A meeting type still uses this profile — reassign it first." };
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
    .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, "Lowercase letters, numbers, and hyphens only"),
  description: z.string().max(600).optional(),
  durationMinutes: z.number().int().min(5).max(480),
  location: z.string().max(300).optional(),
  videoProvider: z.enum(VIDEO_PROVIDERS).default("none"),
  colorToken: z.string().max(30).default("brand"),
  availabilityProfileId: z.string().nullable().optional(),
  meetingKind: z.enum(MEETING_KINDS).default("custom"),
  questions: z.array(questionSchema).max(10).default([]),
  confirmationMessage: z.string().max(600).optional(),
  cancelNoticeMinutes: z.number().int().min(0).max(10080).default(60),
  rescheduleNoticeMinutes: z.number().int().min(0).max(10080).default(120),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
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

  if (data.availabilityProfileId) {
    const profile = await prisma.availabilityProfile.findFirst({
      where: { id: data.availabilityProfileId, userId },
    });
    if (!profile) return { ok: false, message: "Availability profile not found." };
  }

  const slugTaken = await prisma.meetingType.findFirst({
    where: { userId, slug: data.slug, id: typeId ? { not: typeId } : undefined },
  });
  if (slugTaken) return { ok: false, message: "That meeting type link is already used." };

  const existing = typeId
    ? await prisma.meetingType.findFirst({ where: { id: typeId, userId } })
    : null;
  if (typeId && !existing) return { ok: false, message: "Meeting type not found." };

  const saved = await prisma.meetingType.upsert({
    where: { id: existing?.id ?? "new" },
    create: {
      userId,
      slug: data.slug,
      name: data.name,
      description: data.description ?? "",
      durationMinutes: data.durationMinutes,
      location: data.location ?? "",
      videoProvider: data.videoProvider,
      colorToken: data.colorToken,
      availabilityProfileId: data.availabilityProfileId ?? null,
      questionsJson: JSON.stringify(data.questions),
      confirmationMessage: data.confirmationMessage ?? "",
      cancelNoticeMinutes: data.cancelNoticeMinutes,
      rescheduleNoticeMinutes: data.rescheduleNoticeMinutes,
      isActive: data.isActive,
      sortOrder: data.sortOrder,
    },
    update: {
      slug: data.slug,
      name: data.name,
      description: data.description ?? "",
      durationMinutes: data.durationMinutes,
      location: data.location ?? "",
      videoProvider: data.videoProvider,
      colorToken: data.colorToken,
      availabilityProfileId: data.availabilityProfileId ?? null,
      questionsJson: JSON.stringify(data.questions),
      confirmationMessage: data.confirmationMessage ?? "",
      cancelNoticeMinutes: data.cancelNoticeMinutes,
      rescheduleNoticeMinutes: data.rescheduleNoticeMinutes,
      isActive: data.isActive,
      sortOrder: data.sortOrder,
    },
  });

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
    where: { meetingTypeId: typeId, status: "confirmed", eventStartUtc: { gte: new Date() } },
  });
  if (futureBookings > 0) {
    return { ok: false, message: `${futureBookings} future booking(s) still use this type — cancel them first.` };
  }
  await prisma.meetingType.delete({ where: { id: typeId } });
  await writeAudit({ userId, action: "calendar.settings.meeting-type-delete", targetId: typeId, metadata: {} });
  refresh();
  return { ok: true };
}
